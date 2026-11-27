import type { VoiceRealtimeProviderEndCause, VoiceRealtimeProviderEvent } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ElevenRoomUpstream, ElevenRoomUpstreamEndCause } from "./ElevenRoomUpstream.ts";
import type { LiveKitAudioPeer } from "./LiveKitAudioPeer.ts";
import { openLiveKitVoiceBridge } from "./LiveKitVoiceBridge.ts";

function makeFixture() {
  const peerEvents: { onInput?: (samples: Int16Array) => void; onEnd?: () => void } = {};
  const upstreamEvents: {
    onEvent?: (event: VoiceRealtimeProviderEvent) => void;
    onAudio?: (samples: Int16Array, event: VoiceRealtimeProviderEvent) => void;
    onEnd?: (cause: ElevenRoomUpstreamEndCause) => void;
  } = {};

  let generation = 0;
  let playoutResolver: ((drained: boolean) => void) | undefined;
  const published: Int16Array[] = [];
  const upstreamSent: object[] = [];
  const upstreamFed: Int16Array[] = [];
  const peerStopped = vi.fn(async () => undefined);
  const upstreamStopped = vi.fn();
  const clearCalls = vi.fn(() => {
    generation++;
    playoutResolver?.(false);
    playoutResolver = undefined;
    return 410;
  });

  const peer: LiveKitAudioPeer = {
    publish: (samples) => {
      published.push(samples);
      return generation;
    },
    clear: clearCalls,
    waitForPlayout: (gen) =>
      new Promise<boolean>((resolve) => {
        if (gen !== generation) {
          resolve(false);
          return;
        }
        playoutResolver = resolve;
      }),
    stop: peerStopped,
  };

  const upstream: ElevenRoomUpstream = {
    feed: (samples) => {
      upstreamFed.push(samples);
      return true;
    },
    send: (command) => {
      upstreamSent.push(command);
      return true;
    },
    stop: upstreamStopped,
  };

  const events: VoiceRealtimeProviderEvent[] = [];
  const ended: VoiceRealtimeProviderEndCause[] = [];
  let clock = 1_000;

  return {
    events,
    ended,
    published,
    upstreamSent,
    upstreamFed,
    clearCalls,
    peerStopped,
    upstreamStopped,
    advanceClock: (ms: number) => {
      clock += ms;
    },
    resolvePlayout: (drained: boolean) => {
      playoutResolver?.(drained);
      playoutResolver = undefined;
    },
    emitPeerInput: (samples: Int16Array) => peerEvents.onInput?.(samples),
    emitPeerEnd: () => peerEvents.onEnd?.(),
    emitUpstreamEvent: (event: VoiceRealtimeProviderEvent) => upstreamEvents.onEvent?.(event),
    emitUpstreamAudio: (samples: Int16Array, event: VoiceRealtimeProviderEvent) =>
      upstreamEvents.onAudio?.(samples, event),
    emitUpstreamEnd: (cause: ElevenRoomUpstreamEndCause) => upstreamEvents.onEnd?.(cause),
    open: () =>
      openLiveKitVoiceBridge({
        url: "wss://fixture.livekit.cloud",
        peerToken: "peer-token",
        participant: "t3-browser-1",
        inputTrack: "t3-voice-input",
        outputTrack: "t3-voice-output",
        elevenClientSecret: "ek_fixture",
        signal: new AbortController().signal,
        onEvent: (event) => events.push(event),
        onEnd: (cause) => ended.push(cause),
        now: () => clock,
        openPeer: async (input) => {
          peerEvents.onInput = input.onInput;
          peerEvents.onEnd = input.onEnd;
          return peer;
        },
        openUpstream: (input) => {
          upstreamEvents.onEvent = input.onEvent;
          upstreamEvents.onAudio = input.onAudio;
          upstreamEvents.onEnd = input.onEnd;
          return upstream;
        },
      }),
  };
}

describe("LiveKitVoiceBridge", () => {
  it("bridges mic audio, speaks requested replies, throttles progress, and confirms playout drain", async () => {
    const fx = makeFixture();
    const bridge = await fx.open();

    // Mic audio forwards directly to ElevenLabs upstream.
    fx.emitPeerInput(new Int16Array([10, 20, 30]));
    expect(fx.upstreamFed).toHaveLength(1);

    // Unsolicited responses are cancelled immediately on the server.
    fx.emitUpstreamEvent({
      type: "response.created",
      response: { id: "resp-unsolicited", metadata: null },
    });
    expect(fx.upstreamSent).toEqual([{ type: "response.cancel", response_id: "resp-unsolicited" }]);

    // Speaking a reply sends conversation.item.create + response.create with resultId metadata.
    expect(bridge.speak("voice-result:run-1", "Build passed.")).toBe(true);
    expect(fx.upstreamSent.slice(1)).toEqual([
      {
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [
            {
              type: "input_text",
              text: 'Read this aloud exactly, and nothing else: "Build passed."',
            },
          ],
        },
      },
      {
        type: "response.create",
        response: { metadata: { t3: "say", t3ResultId: "voice-result:run-1" } },
      },
    ]);

    fx.emitUpstreamEvent({
      type: "response.created",
      response: {
        id: "resp-1",
        metadata: { t3: "say", t3ResultId: "voice-result:run-1" },
      },
    });
    fx.emitUpstreamEvent({
      type: "response.output_item.added",
      response_id: "resp-1",
      item: { id: "item-1" },
    });

    // First audio chunk emits t3.audio.accepted; immediate second chunk does not spam progress.
    fx.emitUpstreamAudio(new Int16Array([1, 2]), {
      type: "response.output_audio.delta",
      response_id: "resp-1",
      item_id: "item-1",
      content_index: 0,
    });
    fx.emitUpstreamAudio(new Int16Array([3, 4]), {
      type: "response.output_audio.delta",
      response_id: "resp-1",
      item_id: "item-1",
    });
    fx.advanceClock(2_500);
    fx.emitUpstreamAudio(new Int16Array([5, 6]), {
      type: "response.output_audio.delta",
      response_id: "resp-1",
      item_id: "item-1",
    });
    expect(fx.published).toHaveLength(3);
    expect(fx.events.filter((e) => e.type.startsWith("t3."))).toEqual([
      {
        type: "t3.audio.accepted",
        response_id: "resp-1",
        item_id: "item-1",
        content_index: 0,
      },
      {
        type: "t3.audio.progress",
        response_id: "resp-1",
      },
    ]);

    // response.done waits for real AudioSource playout before emitting t3.playback.drained.
    fx.emitUpstreamEvent({
      type: "response.done",
      response: { id: "resp-1", status: "completed" },
    });
    expect(fx.events.some((e) => e.type === "t3.playback.drained")).toBe(false);

    fx.resolvePlayout(true);
    await Promise.resolve();
    expect(fx.events.at(-1)).toEqual({
      type: "t3.playback.drained",
      response_id: "resp-1",
      confirmed: true,
    });

    await bridge.stop();
    expect(fx.upstreamStopped).toHaveBeenCalledTimes(1);
    expect(fx.peerStopped).toHaveBeenCalledTimes(1);
    expect(fx.ended).toEqual([]);
  });

  it("clears draining audio on barge-in, truncates on ElevenLabs, and never emits playback.drained", async () => {
    const fx = makeFixture();
    const bridge = await fx.open();

    expect(bridge.speak("voice-result:run-2", "Long answer")).toBe(true);
    fx.emitUpstreamEvent({
      type: "response.created",
      response: { id: "resp-2", metadata: { t3: "say", t3ResultId: "voice-result:run-2" } },
    });
    fx.emitUpstreamAudio(new Int16Array([10, 20]), {
      type: "response.output_audio.delta",
      response_id: "resp-2",
      item_id: "item-2",
      content_index: 0,
    });
    fx.emitUpstreamEvent({
      type: "response.done",
      response: { id: "resp-2", status: "completed" },
    });

    // User barges in before playout drains.
    fx.emitUpstreamEvent({ type: "input_audio_buffer.speech_started", item_id: "user-2" });
    await Promise.resolve();

    expect(fx.clearCalls).toHaveBeenCalledTimes(1);
    expect(fx.upstreamSent.at(-1)).toEqual({
      type: "conversation.item.truncate",
      item_id: "item-2",
      content_index: 0,
      audio_end_ms: 410,
    });
    expect(fx.events.some((e) => e.type === "t3.playback.drained")).toBe(false);
    await bridge.stop();
  });

  it("propagates upstream idle timeout and room close cleanly", async () => {
    const fx1 = makeFixture();
    await fx1.open();
    fx1.emitUpstreamEnd("provider-idle-timeout");
    expect(fx1.ended).toEqual(["provider-idle-timeout"]);
    expect(fx1.peerStopped).toHaveBeenCalledTimes(1);

    const fx2 = makeFixture();
    await fx2.open();
    fx2.emitPeerEnd();
    expect(fx2.ended).toEqual(["room-closed"]);
    expect(fx2.upstreamStopped).toHaveBeenCalledTimes(1);
  });

  it("gates LiveKit playback input with SpeechBargeInGate: desk taps and noise do not cut replies, while intentional speech cuts promptly and preserves pre-roll", async () => {
    const SAMPLE_RATE = 24_000;
    const FRAME_SAMPLES = 480; // 20ms at 24kHz
    const floatToInt16 = (samples: Float32Array) => {
      const out = new Int16Array(samples.length);
      for (let i = 0; i < samples.length; i++) {
        const clamped = Math.max(-1, Math.min(1, samples[i]!));
        out[i] = Math.round(clamped * (clamped < 0 ? 32768 : 32767));
      }
      return out;
    };
    const makeTapPcm = (amplitude = 0.75) => {
      const f = new Float32Array(FRAME_SAMPLES);
      for (let i = 0; i < 36; i++) {
        f[40 + i] = amplitude * Math.exp(-i / 6) * Math.sin((2 * Math.PI * 900 * i) / SAMPLE_RATE);
      }
      return floatToInt16(f);
    };
    const makeNoisePcm = (seed: number, amplitude = 0.05) => {
      let state = seed >>> 0;
      const f = new Float32Array(FRAME_SAMPLES);
      for (let i = 0; i < FRAME_SAMPLES; i++) {
        state = (1664525 * state + 1013904223) >>> 0;
        f[i] = ((state / 0xffffffff) * 2 - 1) * amplitude;
      }
      return floatToInt16(f);
    };
    const makeSpeechPcm = (frameIndex: number, amplitude = 0.14, f0 = 165) => {
      const f = new Float32Array(FRAME_SAMPLES);
      const startSample = frameIndex * FRAME_SAMPLES;
      for (let i = 0; i < FRAME_SAMPLES; i++) {
        const t = (startSample + i) / SAMPLE_RATE;
        f[i] =
          (0.5 * Math.sin(2 * Math.PI * f0 * t) +
            0.75 * Math.sin(2 * Math.PI * 480 * t) +
            0.45 * Math.sin(2 * Math.PI * 1450 * t) +
            0.2 * Math.sin(2 * Math.PI * 2100 * t)) *
          amplitude;
      }
      return floatToInt16(f);
    };

    const fx = makeFixture();
    const bridge = await fx.open();

    expect(bridge.speak("voice-result:bargein-1", "Long LiveKit reply.")).toBe(true);
    fx.emitUpstreamEvent({
      type: "response.created",
      response: { id: "resp-lk-1", metadata: { t3: "say", t3ResultId: "voice-result:bargein-1" } },
    });
    fx.emitUpstreamAudio(new Int16Array([10, 20, 30, 40]), {
      type: "response.output_audio.delta",
      response_id: "resp-lk-1",
      item_id: "item-lk-1",
      content_index: 0,
    });

    // Feed 10ms chunks of desk taps and broadband noise during active playback (matching @livekit/rtc-node AudioStream 10ms framing).
    for (let f = 0; f < 30; f++) {
      const frame = f % 6 === 2 ? makeTapPcm(0.75) : makeNoisePcm(100 + f, 0.04);
      fx.emitPeerInput(frame.slice(0, 240));
      fx.emitPeerInput(frame.slice(240, 480));
    }
    // Even if ElevenLabs emits an unconfirmed VAD speech_started during playback, it is suppressed.
    fx.emitUpstreamEvent({ type: "input_audio_buffer.speech_started", item_id: "noise-vad" });

    expect(fx.clearCalls).toHaveBeenCalledTimes(0);
    expect(fx.upstreamFed).toHaveLength(0);
    expect(fx.events.some((e) => e.type === "input_audio_buffer.speech_started")).toBe(false);

    // Intentional voiced speech ("wait", ~200ms) confirms barge-in, cuts LiveKit output, truncates upstream, and flushes pre-roll + speech.
    for (let f = 0; f < 10; f++) {
      const frame = makeSpeechPcm(f);
      fx.emitPeerInput(frame.slice(0, 240));
      fx.emitPeerInput(frame.slice(240, 480));
    }
    expect(fx.clearCalls).toHaveBeenCalledTimes(1);
    expect(fx.upstreamSent.at(-1)).toEqual({
      type: "conversation.item.truncate",
      item_id: "item-lk-1",
      content_index: 0,
      audio_end_ms: 410,
    });
    expect(fx.upstreamFed.length).toBeGreaterThanOrEqual(8);

    // Manual Stop remains immediate with zero speech frames required.
    expect(bridge.speak("voice-result:bargein-2", "Second reply.")).toBe(true);
    fx.emitUpstreamEvent({
      type: "response.created",
      response: { id: "resp-lk-2", metadata: { t3: "say", t3ResultId: "voice-result:bargein-2" } },
    });
    fx.emitUpstreamAudio(new Int16Array([50, 60]), {
      type: "response.output_audio.delta",
      response_id: "resp-lk-2",
      item_id: "item-lk-2",
      content_index: 0,
    });
    bridge.interrupt("manual-stop");
    expect(fx.clearCalls).toHaveBeenCalledTimes(2);
    await bridge.stop();
  });
});
