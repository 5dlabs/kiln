import type { DiagnosticTrace } from "./diagnostics.ts";
import {
  ACK_MARKER,
  RESULT_MARKER,
  encodeFollowUpSegment,
  encodePlanSegment,
  encodeProgressSegment,
  phraseForProgressMilestone,
} from "./geminiAcknowledgment.ts";
import {
  DEFAULT_MAX_PROGRESS_UPDATES_PER_TURN,
  DEFAULT_MAX_TURN_WAIT_MS,
  DEFAULT_PROGRESS_INITIAL_DELAY_MS,
  DEFAULT_PROGRESS_MIN_INTERVAL_MS,
} from "./t3Llm.ts";
import type { T3ThreadClient, T3TurnProgressMilestone } from "./t3ThreadClientTypes.ts";

const BACKCHANNEL_FILLERS = new Set([
  "mm",
  "mhm",
  "mm hmm",
  "mmhmm",
  "uh huh",
  "hmm",
  "hm",
  "uh",
  "um",
  "ah",
  "oh",
]);

const OVER_SPEECH_AFFIRMATIONS = new Set([
  "yeah",
  "yep",
  "yes",
  "ok",
  "okay",
  "right",
  "sure",
  "i see",
  "got it",
  "cool",
]);

const ACOUSTIC_STOP_COMMANDS = new Set([
  "stop",
  "stop talking",
  "stop it",
  "shut up",
  "enough",
  "quiet",
  "be quiet",
  "mute",
  "hold that thought",
]);

function normalizeSpokenText(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim();
}

export type ClassifiedVoiceInput =
  | { readonly kind: "ignored" }
  | { readonly kind: "acoustic_stop"; readonly command: string }
  | { readonly kind: "utterance"; readonly text: string };

/**
 * Classifies finalized live speech before queueing or acknowledging:
 * - Short noise and backchannels are ignored so they never queue or trigger fake receipts.
 * - Explicit acoustic stop/quiet phrases silence speech playback ONLY without cancelling T3 work.
 * - Normal finalized utterances enter the FIFO turn coordinator.
 */
export function classifyCoordinatorVoiceInput(
  text: string,
  overSpeech: boolean,
): ClassifiedVoiceInput {
  const normalized = normalizeSpokenText(text);
  if (normalized.length < 2) {
    return { kind: "ignored" };
  }
  if (
    BACKCHANNEL_FILLERS.has(normalized) ||
    (overSpeech && OVER_SPEECH_AFFIRMATIONS.has(normalized))
  ) {
    return { kind: "ignored" };
  }
  const stripped = normalized.replace(/^(?:please|hey)\s+|\s+please$/g, "");
  if (ACOUSTIC_STOP_COMMANDS.has(stripped)) {
    return { kind: "acoustic_stop", command: stripped };
  }
  return { kind: "utterance", text: text.trim() };
}

export type CoordinatorProjectionEventType =
  | "turn_heard"
  | "followup_queued"
  | "followup_receipt_scheduled"
  | "turn_dispatched"
  | "turn_accepted"
  | "early_plan_scheduled"
  | "milestone_scheduled"
  | "final_scheduled"
  | "turn_completed"
  | "turn_timed_out"
  | "acoustic_interrupted"
  | "explicit_cancel";

export interface CoordinatorProjectionEvent {
  readonly type: CoordinatorProjectionEventType;
  readonly timestampMs: number;
  readonly turnId?: string | undefined;
  readonly runId?: string | undefined;
  readonly milestone?: T3TurnProgressMilestone | undefined;
  readonly reason?: string | undefined;
}

export interface CoordinatorProjection {
  readonly threadId: string;
  readonly activeTurnId: string | null;
  readonly activeRunId: string | null;
  readonly queuedTurnIds: ReadonlyArray<string>;
  readonly dispatchedTurnIds: ReadonlyArray<string>;
  readonly completedTurnIds: ReadonlyArray<string>;
  readonly cancelledTurnIds: ReadonlyArray<string>;
  readonly events: ReadonlyArray<CoordinatorProjectionEvent>;
}

export interface SuperbotTurnCoordinatorOptions {
  readonly client: T3ThreadClient;
  readonly threadId: string;
  readonly diagnostics?: DiagnosticTrace | undefined;
  readonly earlyPlan?: boolean;
  readonly progressInitialDelayMs?: number;
  readonly progressMinIntervalMs?: number;
  readonly maxProgressUpdatesPerTurn?: number;
  readonly maxTurnWaitMs?: number;
  readonly speak: (segmentText: string) => unknown;
  readonly interruptSpeech?: (() => Promise<unknown> | unknown) | undefined;
  readonly onPreemptNarration?: ((turnId?: string) => void) | undefined;
  readonly onObservedModel?: ((provider: string, model: string) => void) | undefined;
  readonly onActiveRunChanged?: ((runId: string | null) => void) | undefined;
  readonly now?: (() => number) | undefined;
}

interface QueuedTurn {
  readonly turnId: string;
  readonly text: string;
  readonly acknowledgedAsFollowUp: boolean;
}

export type HandleUtteranceResult =
  | { readonly action: "ignored" }
  | { readonly action: "duplicate" }
  | { readonly action: "acoustic_stop"; readonly command: string }
  | { readonly action: "dispatched"; readonly turnId: string }
  | { readonly action: "queued_followup"; readonly turnId: string; readonly queueDepth: number };

/**
 * Decouples live voice hearing/acknowledgment from slow durable Superbot T3 turn execution:
 * - The voice layer stays attentive and promptly acknowledges finalized follow-ups while a slow
 *   T3 turn is active, without stopping that active T3 turn or declaring it done.
 * - Distinct finalized utterances are forwarded to the durable Superbot T3 client in strict FIFO
 *   order without dropping, reordering, or double-dispatching.
 * - Acoustic barge-in and spoken "stop"/"quiet" silence playback ONLY without cancelling T3 runs;
 *   explicit Stop/disconnect (`cancelAll`) cancels both playback and active T3 execution.
 */
export class SuperbotTurnCoordinator {
  private readonly client: T3ThreadClient;
  private readonly threadId: string;
  private readonly diagnostics: DiagnosticTrace | undefined;
  private readonly earlyPlan: boolean;
  private readonly progressInitialDelayMs: number;
  private readonly progressMinIntervalMs: number;
  private readonly maxProgressUpdatesPerTurn: number;
  private readonly maxTurnWaitMs: number;
  private readonly speak: (segmentText: string) => unknown;
  private readonly interruptSpeech: (() => Promise<unknown> | unknown) | undefined;
  private readonly onPreemptNarration: ((turnId?: string) => void) | undefined;
  private readonly onObservedModel: ((provider: string, model: string) => void) | undefined;
  private readonly onActiveRunChanged: ((runId: string | null) => void) | undefined;
  private readonly now: () => number;

  private readonly heard = new Set<string>();
  private readonly fifoQueue: QueuedTurn[] = [];
  private readonly dispatchedTurnIds: string[] = [];
  private readonly completedTurnIds: string[] = [];
  private readonly cancelledTurnIds: string[] = [];
  private readonly events: CoordinatorProjectionEvent[] = [];

  private activeTurn: {
    readonly turnId: string;
    runId: string | null;
    readonly controller: AbortController;
  } | null = null;
  /** Latest observed milestone for the active turn; used for follow-up receipts. */
  private lastProgressMilestone: T3TurnProgressMilestone | null = null;
  private draining = false;
  private drainPromise: Promise<void> = Promise.resolve();
  private generation = 0;
  private closed = false;

  constructor(options: SuperbotTurnCoordinatorOptions) {
    this.client = options.client;
    this.threadId = options.threadId;
    this.diagnostics = options.diagnostics;
    this.earlyPlan = options.earlyPlan ?? true;
    this.progressInitialDelayMs =
      options.progressInitialDelayMs ?? DEFAULT_PROGRESS_INITIAL_DELAY_MS;
    this.progressMinIntervalMs = options.progressMinIntervalMs ?? DEFAULT_PROGRESS_MIN_INTERVAL_MS;
    this.maxProgressUpdatesPerTurn =
      options.maxProgressUpdatesPerTurn ?? DEFAULT_MAX_PROGRESS_UPDATES_PER_TURN;
    this.maxTurnWaitMs = Math.max(1, options.maxTurnWaitMs ?? DEFAULT_MAX_TURN_WAIT_MS);
    this.speak = options.speak;
    this.interruptSpeech = options.interruptSpeech;
    this.onPreemptNarration = options.onPreemptNarration;
    this.onObservedModel = options.onObservedModel;
    this.onActiveRunChanged = options.onActiveRunChanged;
    this.now = options.now ?? (() => Date.now());
  }

  private record(
    type: CoordinatorProjectionEventType,
    extra?: {
      readonly turnId?: string | undefined;
      readonly runId?: string | undefined;
      readonly milestone?: T3TurnProgressMilestone | undefined;
      readonly reason?: string | undefined;
    },
  ): void {
    this.events.push({
      type,
      timestampMs: this.now(),
      ...(extra?.turnId !== undefined ? { turnId: extra.turnId } : {}),
      ...(extra?.runId !== undefined ? { runId: extra.runId } : {}),
      ...(extra?.milestone !== undefined ? { milestone: extra.milestone } : {}),
      ...(extra?.reason !== undefined ? { reason: extra.reason } : {}),
    });
  }

  private scheduleSpeech(segmentText: string): void {
    if (this.closed) return;
    try {
      this.speak(segmentText);
    } catch {
      // Session may be closing or scheduling paused; never crash turn coordination.
    }
  }

  handleFinalizedUtterance(input: {
    readonly turnId: string;
    readonly text: string;
    readonly overSpeech?: boolean;
  }): HandleUtteranceResult {
    if (this.closed) {
      return { action: "ignored" };
    }
    const turnId = input.turnId.trim();
    if (!turnId) {
      return { action: "ignored" };
    }
    const classified = classifyCoordinatorVoiceInput(input.text, input.overSpeech ?? false);
    if (classified.kind === "ignored") {
      return { action: "ignored" };
    }
    if (classified.kind === "acoustic_stop") {
      this.interruptAcousticOnly(`spoken_${classified.command.replace(/\s+/g, "_")}`);
      return { action: "acoustic_stop", command: classified.command };
    }
    if (this.heard.has(turnId) || this.heard.size >= 4096) {
      return { action: "duplicate" };
    }
    this.heard.add(turnId);
    this.record("turn_heard", { turnId });

    const isFollowUpWhileBusy =
      this.activeTurn !== null && !this.activeTurn.controller.signal.aborted;
    this.fifoQueue.push({
      turnId,
      text: classified.text,
      acknowledgedAsFollowUp: isFollowUpWhileBusy,
    });

    if (isFollowUpWhileBusy) {
      this.record("followup_queued", { turnId });
      this.record("followup_receipt_scheduled", { turnId });
      // Promptly acknowledge receipt without stopping the active T3 turn or declaring it done.
      this.scheduleSpeech(
        encodeFollowUpSegment(
          turnId,
          classified.text,
          phraseForProgressMilestone(this.lastProgressMilestone),
        ),
      );
      return {
        action: "queued_followup",
        turnId,
        queueDepth: this.fifoQueue.length,
      };
    }

    this.startDrainLoop();
    return { action: "dispatched", turnId };
  }

  /**
   * Interrupts live acoustic playback and non-final narration ONLY.
   * Never cancels the active durable Superbot T3 run or drops FIFO follow-ups.
   */
  interruptAcousticOnly(reason = "acoustic_barge_in"): void {
    this.onPreemptNarration?.();
    this.record("acoustic_interrupted", {
      turnId: this.activeTurn?.turnId,
      runId: this.activeTurn?.runId ?? undefined,
      reason,
    });
    try {
      const pending = this.interruptSpeech?.();
      if (pending && typeof (pending as Promise<unknown>).catch === "function") {
        void (pending as Promise<unknown>).catch(() => undefined);
      }
    } catch {
      // Session may already be idle or closed.
    }
  }

  /**
   * Explicit Stop / Disconnect / Server Interrupt: silences acoustic playback, clears any
   * pending FIFO follow-ups, and aborts the active T3 turn cleanly.
   */
  cancelAll(reason = "explicit_stop"): void {
    this.generation += 1;
    this.fifoQueue.length = 0;
    this.onPreemptNarration?.();
    const current = this.activeTurn;
    this.record("explicit_cancel", {
      turnId: current?.turnId,
      runId: current?.runId ?? undefined,
      reason,
    });
    if (current) {
      if (!this.cancelledTurnIds.includes(current.turnId)) {
        this.cancelledTurnIds.push(current.turnId);
      }
      if (!current.controller.signal.aborted) {
        current.controller.abort(new Error(reason));
      }
    }
    this.lastProgressMilestone = null;
    try {
      const pending = this.interruptSpeech?.();
      if (pending && typeof (pending as Promise<unknown>).catch === "function") {
        void (pending as Promise<unknown>).catch(() => undefined);
      }
    } catch {
      // Session may already be idle or closed.
    }
  }

  close(reason = "coordinator_closed"): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelAll(reason);
  }

  async waitForIdle(): Promise<void> {
    await this.drainPromise;
  }

  getProjection(): CoordinatorProjection {
    return {
      threadId: this.threadId,
      activeTurnId: this.activeTurn?.turnId ?? null,
      activeRunId: this.activeTurn?.runId ?? null,
      queuedTurnIds: this.fifoQueue.map((entry) => entry.turnId),
      dispatchedTurnIds: [...this.dispatchedTurnIds],
      completedTurnIds: [...this.completedTurnIds],
      cancelledTurnIds: [...this.cancelledTurnIds],
      events: [...this.events],
    };
  }

  private startDrainLoop(): void {
    if (this.draining || this.closed) return;
    this.draining = true;
    this.drainPromise = (async () => {
      try {
        while (!this.closed && this.fifoQueue.length > 0) {
          const next = this.fifoQueue.shift();
          if (!next) break;
          await this.executeTurn(next);
        }
      } finally {
        this.draining = false;
      }
    })();
  }

  private async executeTurn(entry: QueuedTurn): Promise<void> {
    const runGeneration = this.generation;
    const cancelController = new AbortController();
    const active = {
      turnId: entry.turnId,
      runId: null as string | null,
      controller: cancelController,
    };
    this.activeTurn = active;
    this.lastProgressMilestone = null;
    this.dispatchedTurnIds.push(entry.turnId);
    this.record("turn_dispatched", { turnId: entry.turnId });

    const timeoutController = new AbortController();
    const timedOut = Promise.withResolvers<null>();
    const timer = setTimeout(() => {
      if (!timeoutController.signal.aborted) {
        this.onPreemptNarration?.(entry.turnId);
        timeoutController.abort(new Error("T3 turn wait timed out."));
      }
      timedOut.resolve(null);
    }, this.maxTurnWaitMs);
    const turnSignal = AbortSignal.any([cancelController.signal, timeoutController.signal]);

    let accepted = false;
    let acceptedAt = 0;
    let finalArrived = false;
    let lastProgressAt = 0;
    let lastSpokenMilestone: T3TurnProgressMilestone | null = null;
    let progressCount = 0;

    const isStillValid = () =>
      !this.closed &&
      this.generation === runGeneration &&
      this.activeTurn === active &&
      !turnSignal.aborted;

    try {
      const submitPromise = this.client.submitTurn({
        threadId: this.threadId,
        text: entry.text,
        turnId: entry.turnId,
        correlationId: this.diagnostics?.correlationId,
        signal: turnSignal,
        onAccepted: () => {
          if (accepted || finalArrived || !isStillValid()) return;
          accepted = true;
          acceptedAt = this.now();
          this.record("turn_accepted", { turnId: entry.turnId });
          if (!entry.acknowledgedAsFollowUp) {
            this.record("early_plan_scheduled", { turnId: entry.turnId });
            this.scheduleSpeech(
              this.earlyPlan ? encodePlanSegment(entry.turnId, entry.text) : ACK_MARKER,
            );
          }
        },
        onRunCreated: (info) => {
          if (!isStillValid()) return;
          active.runId = info.runId;
          this.onActiveRunChanged?.(info.runId);
          this.onObservedModel?.(info.modelSelection.instanceId, info.modelSelection.model);
        },
        onProgress: (event) => {
          if (
            !accepted ||
            finalArrived ||
            !active.runId ||
            event.runId !== active.runId ||
            event.turnId !== entry.turnId ||
            !isStillValid()
          ) {
            return;
          }
          // Record the latest step immediately so a follow-up receipt can name it,
          // even if spoken progress is still delayed or rate-limited.
          this.lastProgressMilestone = event.milestone;
          if (event.milestone === lastSpokenMilestone) {
            return;
          }
          if (progressCount >= this.maxProgressUpdatesPerTurn) {
            return;
          }
          const nowMs = this.now();
          if (progressCount === 0) {
            if (nowMs - acceptedAt < this.progressInitialDelayMs) {
              return;
            }
          } else if (nowMs - lastProgressAt < this.progressMinIntervalMs) {
            return;
          }
          lastSpokenMilestone = event.milestone;
          lastProgressAt = nowMs;
          progressCount += 1;
          this.record("milestone_scheduled", {
            turnId: entry.turnId,
            runId: active.runId,
            milestone: event.milestone,
          });
          this.scheduleSpeech(
            encodeProgressSegment({
              turnId: entry.turnId,
              runId: active.runId,
              milestone: event.milestone,
            }),
          );
        },
      });
      void submitPromise.catch(() => undefined);
      const result = await Promise.race([submitPromise, timedOut.promise]);
      if (result === null || timeoutController.signal.aborted) {
        this.record("turn_timed_out", {
          turnId: entry.turnId,
          runId: active.runId ?? undefined,
        });
        return;
      }

      finalArrived = true;
      this.onObservedModel?.(result.modelSelection.instanceId, result.modelSelection.model);
      if (result.runId) {
        active.runId = result.runId;
      }

      if (
        isStillValid() &&
        accepted &&
        active.runId &&
        result.runId === active.runId &&
        result.status === "completed" &&
        result.text
      ) {
        // Preempt only this turn's stale non-final narration; preserve any later follow-up receipt.
        this.onPreemptNarration?.(entry.turnId);
        this.completedTurnIds.push(entry.turnId);
        this.record("final_scheduled", { turnId: entry.turnId, runId: active.runId });
        this.scheduleSpeech(`${RESULT_MARKER}${result.text}`);
        this.record("turn_completed", { turnId: entry.turnId, runId: active.runId });
      }
    } catch {
      if (cancelController.signal.aborted && !this.cancelledTurnIds.includes(entry.turnId)) {
        this.cancelledTurnIds.push(entry.turnId);
      }
    } finally {
      clearTimeout(timer);
      if (this.activeTurn === active) {
        this.activeTurn = null;
        this.lastProgressMilestone = null;
        this.onActiveRunChanged?.(null);
      }
    }
  }
}
