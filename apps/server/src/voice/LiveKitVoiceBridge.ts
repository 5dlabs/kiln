import {
  VOICE_REALTIME_SAMPLE_RATE,
  type VoiceRealtimeErrorCategory,
  type VoiceRealtimeProviderEndCause,
  type VoiceRealtimeProviderEvent,
} from "@t3tools/contracts";
import {
  createSpeechBargeInGate,
  type SpeechBargeInGateOptions,
} from "@t3tools/shared/speechBargeInGate";
import { openElevenRoomUpstream, type ElevenRoomUpstream } from "./ElevenRoomUpstream.ts";
import { openLiveKitAudioPeer, type LiveKitAudioPeer } from "./LiveKitAudioPeer.ts";
import { bindLiveKitReplyAudio } from "./LiveKitReplyAudio.ts";

const AUDIO_PROGRESS_INTERVAL_MS = 2_000;
const BARGE_IN_FRAME_SAMPLES = 480; // 20ms at 24 kHz, matching web SpeechBargeInGate framing
const PRE_ROLL_MAX_FRAMES = 8;

function pcm16ToFloat32(samples: Int16Array): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = samples[i]! / 32768;
  }
  return out;
}

export interface LiveKitVoiceBridge {
  readonly speak: (resultId: string, text: string) => boolean;
  readonly interrupt: (reason: "manual-stop" | "speech-barge-in") => void;
  readonly stop: () => Promise<void>;
}

export interface OpenLiveKitVoiceBridgeInput {
  readonly url: string;
  readonly peerToken: string;
  readonly participant: string;
  readonly inputTrack: string;
  readonly outputTrack: string;
  readonly elevenClientSecret: string;
  readonly signal?: AbortSignal;
  readonly onEvent: (event: VoiceRealtimeProviderEvent) => void;
  readonly onRecoverableError?: (details: {
    readonly category: VoiceRealtimeErrorCategory;
    readonly providerCode?: string;
  }) => void;
  readonly onEnd: (
    cause: VoiceRealtimeProviderEndCause,
    category?: VoiceRealtimeErrorCategory,
    providerCode?: string,
  ) => void;
  readonly bargeInOptions?: SpeechBargeInGateOptions;
  readonly openPeer?: typeof openLiveKitAudioPeer;
  readonly openUpstream?: typeof openElevenRoomUpstream;
  readonly now?: () => number;
}

/**
 * Connects one ephemeral LiveKit room audio peer to one ElevenLabs Realtime Mini WebSocket.
 * Audio stays on WebRTC between the browser and the LiveKit SFU; sanitized lifecycle events and
 * server-verified playback checkpoints travel back over `/ws/voice-realtime`.
 */
export async function openLiveKitVoiceBridge(
  input: OpenLiveKitVoiceBridgeInput,
): Promise<LiveKitVoiceBridge> {
  input.signal?.throwIfAborted();
  const openPeer = input.openPeer ?? openLiveKitAudioPeer;
  const openUpstream = input.openUpstream ?? openElevenRoomUpstream;
  const now = input.now ?? Date.now;
  const controller = new AbortController();
  const bargeInGate = createSpeechBargeInGate({
    sampleRate: VOICE_REALTIME_SAMPLE_RATE,
    ...input.bargeInOptions,
  });

  let ended = false;
  let upstream: ElevenRoomUpstream | undefined;
  let peer: LiveKitAudioPeer | undefined;
  let stopPromise: Promise<void> | undefined;
  let lastProgressAt = 0;
  let observedAnyPeerInput = false;
  const preRollFrames: Array<Int16Array> = [];
  let pendingPcm = new Int16Array(0);

  const resetBargeInState = () => {
    if (bargeInGate.hasObservedFrames()) bargeInGate.reset();
    preRollFrames.length = 0;
    pendingPcm = new Int16Array(0);
  };

  const stop = () => {
    if (stopPromise) return stopPromise;
    ended = true;
    input.signal?.removeEventListener("abort", onAbort);
    controller.abort();
    stopPromise = (async () => {
      upstream?.stop();
      await peer?.stop().catch(() => undefined);
    })();
    return stopPromise;
  };

  const finish = (
    cause: VoiceRealtimeProviderEndCause,
    category?: VoiceRealtimeErrorCategory,
    providerCode?: string,
  ) => {
    if (ended) return;
    void stop();
    if (providerCode !== undefined) {
      input.onEnd(cause, category, providerCode);
    } else {
      input.onEnd(cause, category);
    }
  };

  const onAbort = () => void stop();
  input.signal?.addEventListener("abort", onAbort, { once: true });

  let replyAudio: ReturnType<typeof bindLiveKitReplyAudio> | undefined;

  const sendInterruptUpstream = (
    outcome: ReturnType<ReturnType<typeof bindLiveKitReplyAudio>["interrupt"]>,
  ) => {
    if (outcome.kind !== "interrupted") return;
    if (outcome.itemId) {
      upstream?.send({
        type: "conversation.item.truncate",
        item_id: outcome.itemId,
        content_index: outcome.contentIndex,
        audio_end_ms: outcome.playedMs,
      });
    } else if (outcome.responseId) {
      upstream?.send({ type: "response.cancel", response_id: outcome.responseId });
    }
  };

  const feedPlaybackInput = (samples: Int16Array) => {
    if (!replyAudio) return;
    const merged =
      pendingPcm.length > 0 ? new Int16Array(pendingPcm.length + samples.length) : samples;
    if (pendingPcm.length > 0) {
      merged.set(pendingPcm, 0);
      merged.set(samples, pendingPcm.length);
    }
    let offset = 0;
    while (offset + BARGE_IN_FRAME_SAMPLES <= merged.length) {
      const frame = merged.slice(offset, offset + BARGE_IN_FRAME_SAMPLES);
      offset += BARGE_IN_FRAME_SAMPLES;
      const decision = bargeInGate.process(pcm16ToFloat32(frame));
      if (decision.triggered) {
        const outcome = replyAudio.interrupt();
        sendInterruptUpstream(outcome);
        for (const buffered of preRollFrames) upstream?.feed(buffered);
        preRollFrames.length = 0;
        upstream?.feed(frame);
        if (offset < merged.length) {
          upstream?.feed(merged.slice(offset));
        }
        pendingPcm = new Int16Array(0);
        return;
      }
      preRollFrames.push(frame);
      if (preRollFrames.length > PRE_ROLL_MAX_FRAMES) preRollFrames.shift();
    }
    pendingPcm = offset < merged.length ? merged.slice(offset) : new Int16Array(0);
  };

  peer = await openPeer({
    url: input.url,
    token: input.peerToken,
    participant: input.participant,
    inputTrack: input.inputTrack,
    outputTrack: input.outputTrack,
    signal: controller.signal,
    onInput: (samples) => {
      if (ended) return;
      observedAnyPeerInput = true;
      if (replyAudio?.isSpeaking()) {
        feedPlaybackInput(samples);
        return;
      }
      if (bargeInGate.hasObservedFrames() || pendingPcm.length > 0 || preRollFrames.length > 0) {
        resetBargeInState();
      }
      upstream?.feed(samples);
    },
    onEnd: () => finish("room-closed", "room-closed"),
  });

  const activePeer = peer;
  replyAudio = bindLiveKitReplyAudio({
    publish: (samples) => activePeer.publish(samples),
    clear: () => activePeer.clear(),
    // When mic frames are flowing through the shared SpeechBargeInGate during playback, ignore
    // unconfirmed provider VAD noise triggers so taps/clicks never cut LiveKit replies.
    shouldInterruptOnSpeechStarted: () =>
      !replyAudio?.isSpeaking() ||
      (!observedAnyPeerInput && !bargeInGate.hasObservedFrames()) ||
      bargeInGate.isConfirmed(),
  });
  const activeReplyAudio = replyAudio;

  try {
    upstream = openUpstream({
      clientSecret: input.elevenClientSecret,
      signal: controller.signal,
      ...(input.onRecoverableError ? { onRecoverableError: input.onRecoverableError } : {}),
      onEvent: (event) => {
        if (ended) return;
        const speakingBefore = activeReplyAudio.isSpeaking();
        const outcome = activeReplyAudio.event(event);
        if (
          event.type === "input_audio_buffer.speech_started" &&
          speakingBefore &&
          outcome.kind === "none"
        ) {
          // Suppressed unconfirmed noise/tap trigger during playback.
          return;
        }
        if (outcome.kind === "unsolicited") {
          upstream?.send({ type: "response.cancel", response_id: outcome.responseId });
        } else if (outcome.kind === "interrupted") {
          sendInterruptUpstream(outcome);
        }
        input.onEvent(event);
        if (outcome.kind === "drain") {
          void activePeer.waitForPlayout(outcome.generation).then((drained) => {
            activeReplyAudio.finishDraining(outcome.generation);
            if (!activeReplyAudio.isSpeaking()) resetBargeInState();
            if (ended || !drained) return;
            input.onEvent({
              type: "t3.playback.drained",
              response_id: outcome.responseId,
              confirmed: outcome.confirmed,
            });
          });
        } else if (outcome.kind === "cleared") {
          resetBargeInState();
        }
      },
      onAudio: (samples, event) => {
        if (ended) return;
        const outcome = activeReplyAudio.audio(samples, event);
        if (!outcome.accepted) return;
        const currentTime = now();
        if (outcome.first) {
          lastProgressAt = currentTime;
          input.onEvent({
            type: "t3.audio.accepted",
            response_id: outcome.responseId,
            ...(outcome.itemId === undefined ? {} : { item_id: outcome.itemId }),
            content_index: outcome.contentIndex,
          });
        } else if (currentTime - lastProgressAt >= AUDIO_PROGRESS_INTERVAL_MS) {
          lastProgressAt = currentTime;
          input.onEvent({
            type: "t3.audio.progress",
            response_id: outcome.responseId,
          });
        }
      },
      onEnd: (cause, category, providerCode) => finish(cause, category, providerCode),
    });
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    speak(resultId: string, text: string) {
      if (ended || !upstream) return false;
      if (!activeReplyAudio.begin(resultId)) return false;
      resetBargeInState();
      const itemSent = upstream.send({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Read this aloud exactly, and nothing else: ${JSON.stringify(text)}`,
            },
          ],
        },
      });
      const responseSent =
        itemSent &&
        upstream.send({
          type: "response.create",
          response: { metadata: { t3: "say", t3ResultId: resultId } },
        });
      if (!responseSent) {
        activeReplyAudio.interrupt();
        return false;
      }
      return true;
    },
    interrupt(_reason) {
      if (ended) return;
      const outcome = activeReplyAudio.interrupt();
      sendInterruptUpstream(outcome);
      if (preRollFrames.length > 0) {
        for (const buffered of preRollFrames) upstream?.feed(buffered);
        preRollFrames.length = 0;
      }
      if (pendingPcm.length > 0) {
        upstream?.feed(pendingPcm);
        pendingPcm = new Int16Array(0);
      }
      if (bargeInGate.hasObservedFrames()) bargeInGate.reset();
    },
    stop: async () => {
      activeReplyAudio.interrupt();
      resetBargeInState();
      await stop();
    },
  };
}
