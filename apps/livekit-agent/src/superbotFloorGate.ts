import {
  realEndOfTurnScheduler,
  UtteranceAssembler,
  type AssembledUtterance,
  type EndOfTurnScheduler,
} from "@t3tools/shared/voiceEndOfTurn";
import {
  INITIAL_FLOOR_STATE,
  mayAgentSpeak,
  parseFloorSignal,
  reduceFloor,
  type FloorEvent,
  type FloorState,
  VOICE_AGENT_NAMES,
} from "@t3tools/shared/voiceFloorControl";
import type { DiagnosticTrace } from "./diagnostics.ts";
import { PROGRESS_MARKER } from "./geminiAcknowledgment.ts";

const SUPERBOT_VOICE_NAME = VOICE_AGENT_NAMES[0];

/**
 * Sits between LiveKit's finalized STT turns and SuperbotTurnCoordinator: merges fragments into
 * semantic turns, tracks the shared floor, and defers Superbot speech while it may not talk.
 */
export function createSuperbotFloorGate(options: {
  readonly dispatch: (utterance: AssembledUtterance) => unknown;
  readonly speak: (segmentText: string) => unknown;
  readonly diagnostics?: Pick<DiagnosticTrace, "record"> | undefined;
  readonly scheduler?: EndOfTurnScheduler | undefined;
  readonly now?: (() => number) | undefined;
}) {
  const now = options.now ?? Date.now;
  const scheduler = options.scheduler ?? realEndOfTurnScheduler;
  let floor: FloorState = INITIAL_FLOOR_STATE;
  let agentSpeechCount = 0;
  const deferred: string[] = [];
  let retryTimer: unknown = undefined;
  let closed = false;

  const assembler = new UtteranceAssembler({
    scheduler,
    now,
    onPendingChange: (pending) => apply({ type: pending ? "user_paused" : "user_turn_committed" }),
    dispatch: (utterance) => {
      options.diagnostics?.record("user_turn_assembled", {
        messageId: utterance.turnId,
        details: {
          fragmentCount: utterance.fragmentCount,
          reason: utterance.reason,
          textChars: utterance.text.length,
        },
      });
      options.dispatch(utterance);
    },
  });

  const clearRetry = () => {
    if (retryTimer === undefined) return;
    scheduler.clearTimeout(retryTimer);
    retryTimer = undefined;
  };

  const drain = () => {
    clearRetry();
    while (deferred.length > 0) {
      const segmentText = deferred[0] ?? "";
      const decision = mayAgentSpeak(
        floor,
        segmentText.startsWith(PROGRESS_MARKER) ? "milestone" : "reply",
        now(),
      );
      if (!decision.allowed) {
        if (decision.retryAtMs !== undefined) {
          retryTimer = scheduler.setTimeout(drain, Math.max(0, decision.retryAtMs - now()));
        }
        return;
      }
      deferred.shift();
      try {
        options.speak(segmentText);
      } catch {
        // Session may be closing; never break floor bookkeeping.
      }
    }
  };

  function apply(event: FloorEvent) {
    if (closed) return;
    floor = reduceFloor(floor, event, now()).state;
    drain();
  }

  const cancelAll = () => {
    deferred.length = 0;
    clearRetry();
    assembler.discard();
  };

  return {
    get floor(): FloorState {
      return floor;
    },
    handleFinalizedUtterance(input: {
      readonly turnId: string;
      readonly text: string;
      readonly overSpeech?: boolean;
    }): void {
      if (closed) return;
      const parsed = parseFloorSignal(input.text);
      const otherSignals = parsed.signals.filter((signal) => signal.name !== SUPERBOT_VOICE_NAME);
      if (floor.otherAgent && otherSignals.length === 0) apply({ type: "other_agent_heard" });
      // Buffer the words first so an "ending" signal never opens the floor mid-thought.
      assembler.pushFinal({
        turnId: input.turnId,
        text: parsed.text,
        overSpeech: input.overSpeech ?? false,
      });
      for (const { name, signal } of otherSignals) {
        apply({ type: signal === "starting" ? "other_agent_started" : "other_agent_ended", name });
      }
    },
    noteUserSpeaking(speaking: boolean): void {
      if (speaking) {
        assembler.noteSpeechActivity();
        apply({ type: "user_speech_started" });
      } else {
        assembler.noteSpeechEnded();
        apply({ type: assembler.hasPending ? "user_paused" : "user_speech_ended" });
      }
    },
    noteInterimTranscript(): void {
      assembler.noteSpeechActivity();
    },
    noteAgentSpeech(started: boolean): void {
      agentSpeechCount = Math.max(0, agentSpeechCount + (started ? 1 : -1));
      apply({ type: agentSpeechCount > 0 ? "agent_speech_started" : "agent_speech_ended" });
    },
    setBackgroundWork(active: boolean): void {
      apply({ type: active ? "background_work_started" : "background_work_ended" });
    },
    speak(segmentText: string): void {
      if (closed) return;
      deferred.push(segmentText);
      const before = deferred.length;
      drain();
      if (deferred.length === before) {
        options.diagnostics?.record("agent_speech_deferred", {
          details: {
            user: floor.user,
            otherAgent: floor.otherAgent?.name ?? null,
            deferredCount: deferred.length,
          },
        });
      }
    },
    /** Explicit stop: drop held user fragments and any speech still waiting for the floor. */
    cancelAll,
    close(): void {
      cancelAll();
      closed = true;
    },
  };
}

export type SuperbotFloorGate = ReturnType<typeof createSuperbotFloorGate>;
