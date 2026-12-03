import {
  openRealtimeVoiceConversation,
  type RealtimeConversationRecord,
  type RealtimeVoiceConversation,
  type RealtimeVoiceDiagnostic,
  type RealtimeVoiceSocket,
} from "@t3tools/client-runtime/voice-conversation";
import type { EnvironmentId, ModelSelection, ThreadId } from "@t3tools/contracts";

import type { MobileLiveKitRoomConnection, MobileLiveKitRoomInput } from "./liveKitTalkRoom";

import {
  SUPERBOT_TALK_CONNECTING,
  superbotTalkState,
  type SuperbotTalkState,
} from "./superbotTalk.logic";

export interface SuperbotTalkTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly modelSelection: ModelSelection;
}

export interface SuperbotTalkPorts {
  /** The environment these ports authenticate to. */
  readonly environmentId: EnvironmentId;
  readonly requestMicrophone: () => Promise<boolean>;
  /** A one-use authenticated `wss:` URL for the environment's `/ws/voice-realtime` route. */
  readonly mediaSocketUrl: () => Promise<string>;
  /** Omitted in the app, where the engine opens React Native's global WebSocket. */
  readonly createSocket?: (url: string) => RealtimeVoiceSocket;
  readonly requireNamedAgent?: true;
  readonly connectRoom: (
    input: MobileLiveKitRoomInput,
    signal: AbortSignal,
  ) => Promise<MobileLiveKitRoomConnection>;
  readonly record: RealtimeConversationRecord;
  readonly newId: () => string;
}

export interface SuperbotTalkSession {
  /** Ends the session. Safe to call any number of times, from any state. */
  readonly stop: () => void;
  readonly interrupt: () => void;
  /** Spoken turns from now on run with this model. */
  readonly setModelSelection: (modelSelection: ModelSelection) => void;
  /** Independently mutes or unmutes the local microphone track. */
  readonly setMicMuted: (muted: boolean) => void;
  /** Independently mutes or unmutes playback of Superbot's spoken audio track. */
  readonly setSpeakerMuted: (muted: boolean) => void;
}

/**
 * Mobile's whole share of a Talk session: environment check, microphone permission and the
 * authenticated ticket. Turn routing, replies, interrupts and recovery belong to the shared engine,
 * held to hosted LiveKit and strict control frames so it never falls back to direct ElevenLabs.
 */
export function startSuperbotTalk(input: {
  readonly target: SuperbotTalkTarget;
  readonly ports: SuperbotTalkPorts;
  readonly prepareVoice?: () => Promise<void>;
  readonly onState: (state: SuperbotTalkState, caption?: string | null) => void;
  readonly onDiagnostic?: (diagnostic: RealtimeVoiceDiagnostic) => void;
}): SuperbotTalkSession {
  const { ports, target } = input;
  const roomLifecycle = new AbortController();
  let conversation: RealtimeVoiceConversation | null = null;
  let activeRoom: MobileLiveKitRoomConnection | null = null;
  let done = false;
  // Stays false through the engine's own stop, which still has to tell the server.
  let released = false;
  let modelSelection = target.modelSelection;
  let micMuted = false;
  let speakerMuted = false;
  let providerState = SUPERBOT_TALK_CONNECTING;
  let replySpeaking = false;
  // Set when this wrapper ends the session, so the engine's plain "ended" reads as the failure.
  let failure: string | null = null;

  const end = () => {
    done = true;
    activeRoom = null;
    conversation?.stop();
    roomLifecycle.abort();
    released = true;
  };
  const fail = (message: string) => {
    if (done) return;
    failure = message;
    if (conversation) return end();
    end();
    input.onState({ phase: "error", error: message });
  };

  input.onState(SUPERBOT_TALK_CONNECTING);
  void (async () => {
    if (ports.environmentId !== target.environmentId)
      return fail("Voice was authorized for a different environment than this chat.");
    let allowed = false;
    try {
      allowed = await ports.requestMicrophone();
    } catch {
      allowed = false;
    }
    if (done) return;
    if (!allowed) return fail("Microphone access is off for T3 Code.");
    try {
      if (input.prepareVoice) await input.prepareVoice();
    } catch {
      return fail(
        "Could not apply the selected Gemini voice. Start Talk again to use the configured voice.",
      );
    }
    if (done) return;
    let url: string;
    try {
      url = await ports.mediaSocketUrl();
    } catch (error) {
      const tagged =
        typeof error === "object" && error !== null && "_tag" in error ? error._tag : null;
      if (
        error instanceof Error &&
        (tagged === "NamedTalkOwnerApprovalRequiredError" ||
          tagged === "NamedTalkProofKeyUnavailableError" ||
          error.name === "NamedTalkOwnerApprovalRequiredError" ||
          error.name === "NamedTalkProofKeyUnavailableError") &&
        error.message.trim().length > 0
      ) {
        return fail(error.message);
      }
      return fail("Couldn't authorize a voice connection to this environment.");
    }
    if (done) return;
    conversation = openRealtimeVoiceConversation({
      url,
      threadId: target.threadId,
      modelSelection,
      attemptId: `mt-${ports.newId()}`,
      requireLiveKit: true,
      requireNamedAgent: ports.requireNamedAgent === true,
      strictControlFrames: true,
      canSend: () => !released,
      onState: (state) => {
        providerState = superbotTalkState(state);
        const next =
          providerState.phase === "listening" && replySpeaking
            ? { phase: "speaking" as const, error: null }
            : providerState;
        input.onState(
          failure !== null && next.phase !== "error" && next.phase !== "connecting"
            ? { phase: "error", error: failure }
            : next,
          next.phase === "speaking" ? state.speaking?.text || null : null,
        );
        if (state.phase === "ended" || state.phase === "failed") {
          done = true;
          activeRoom = null;
          released = true;
          roomLifecycle.abort();
        }
      },
      ...(input.onDiagnostic ? { onDiagnostic: input.onDiagnostic } : {}),
      onAcknowledged: () => undefined,
      onTarget: (threadId) => {
        if (threadId !== target.threadId) fail("The voice session moved to a different chat.");
      },
      newOperationId: () => `mo-${ports.newId()}`,
      record: ports.record,
      ...(ports.createSocket ? { createSocket: ports.createSocket } : {}),
      connectRoom: (roomInput) => {
        const pending = ports.connectRoom(
          ports.requireNamedAgent
            ? {
                ...roomInput,
                onReplySpeaking: (speaking) => {
                  if (done || replySpeaking === speaking) return;
                  replySpeaking = speaking;
                  if (providerState.phase === "listening") {
                    input.onState(speaking ? { phase: "speaking", error: null } : providerState);
                  }
                },
              }
            : roomInput,
          roomLifecycle.signal,
        );
        void Promise.resolve(pending).then(
          (room) => {
            if (done) return;
            activeRoom = room;
            if (speakerMuted) {
              room.setSpeakerMuted?.(true);
            }
          },
          () => undefined,
        );
        return pending;
      },
    });
    if (micMuted) {
      conversation.setMicMuted(true);
    }
  })();

  return {
    stop() {
      if (done) return;
      const opened = conversation !== null;
      end();
      if (!opened) input.onState({ phase: "stopped", error: null });
    },
    interrupt() {
      if (!done) conversation?.interrupt();
    },
    setModelSelection(next) {
      modelSelection = next;
      conversation?.setThreadModelSelection(target.threadId, { modelSelection: next });
    },
    setMicMuted(muted) {
      micMuted = muted;
      if (!done) {
        conversation?.setMicMuted(muted);
      }
    },
    setSpeakerMuted(muted) {
      speakerMuted = muted;
      if (!done) {
        activeRoom?.setSpeakerMuted?.(muted);
      }
    },
  };
}
