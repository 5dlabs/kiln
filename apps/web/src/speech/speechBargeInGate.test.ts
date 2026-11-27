import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { openElevenRealtimeConversation } from "./elevenRealtimeConversation";
import { openRealtimeConversationRecord } from "./realtimeConversationRecord";
import { createSpeechBargeInGate } from "./speechBargeInGate";

const SAMPLE_RATE = 24_000;
const FRAME_SAMPLES = 480; // 20ms at 24kHz

function seededNoise(seed: number, length: number, amplitude: number): Float32Array {
  let state = seed >>> 0;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    state = (1664525 * state + 1013904223) >>> 0;
    const u = state / 0xffffffff;
    out[i] = (u * 2 - 1) * amplitude;
  }
  return out;
}

/**
 * Generates deterministic synthetic voiced human speech (fundamental F0 + 3 vowel formants)
 * representing short intentional interruptions like "wait" or "no" (~200-260ms).
 */
function makeVoicedSpeechFrame(
  frameIndex: number,
  options: { readonly amplitude?: number; readonly f0?: number } = {},
): Float32Array {
  const amp = options.amplitude ?? 0.14;
  const f0 = options.f0 ?? 165;
  const out = new Float32Array(FRAME_SAMPLES);
  const startSample = frameIndex * FRAME_SAMPLES;
  for (let i = 0; i < FRAME_SAMPLES; i++) {
    const t = (startSample + i) / SAMPLE_RATE;
    // Fundamental + strong speech formant harmonics (F1 ~480Hz, F2 ~1450Hz, F3 ~2100Hz)
    const signal =
      0.5 * Math.sin(2 * Math.PI * f0 * t) +
      0.75 * Math.sin(2 * Math.PI * 480 * t) +
      0.45 * Math.sin(2 * Math.PI * 1450 * t) +
      0.2 * Math.sin(2 * Math.PI * 2100 * t);
    out[i] = signal * amp;
  }
  return out;
}

/** Generates a sharp desk tap / keyboard click impulse inside one 20ms frame. */
function makeImpulseTapFrame(amplitude = 0.65): Float32Array {
  const out = new Float32Array(FRAME_SAMPLES);
  for (let i = 0; i < 36; i++) {
    const decay = Math.exp(-i / 6);
    out[40 + i] = amplitude * decay * Math.sin((2 * Math.PI * 900 * i) / SAMPLE_RATE);
  }
  return out;
}

interface FixtureMetrics {
  readonly label: string;
  readonly expectedCut: boolean;
  readonly falseCuts: number;
  readonly missedInterruptions: number;
  readonly speechOnsetToCutMs: number | null;
}

describe("SpeechBargeInGate labelled fixture suite", () => {
  it("evaluates noise, echo, impulse taps, short speech, and speech-over-noise with zero false cuts and zero missed interruptions", () => {
    const metrics: Array<FixtureMetrics> = [];

    // 1. Noise-only fixture: 1.5s of sustained broadband background noise (75 frames).
    {
      const gate = createSpeechBargeInGate({ sampleRate: SAMPLE_RATE });
      let falseCuts = 0;
      for (let f = 0; f < 75; f++) {
        const decision = gate.process(seededNoise(100 + f, FRAME_SAMPLES, 0.06));
        if (decision.triggered) falseCuts++;
      }
      metrics.push({
        label: "noise-only-broadband",
        expectedCut: false,
        falseCuts,
        missedInterruptions: 0,
        speechOnsetToCutMs: null,
      });
    }

    // 2. Echo-only fixture: assistant playback audio bleeding back into mic with 6-sample lag.
    {
      const gate = createSpeechBargeInGate({ sampleRate: SAMPLE_RATE });
      let falseCuts = 0;
      for (let f = 0; f < 40; f++) {
        const playbackRef = makeVoicedSpeechFrame(f, { amplitude: 0.16, f0: 210 });
        const echoMic = new Float32Array(FRAME_SAMPLES);
        for (let i = 6; i < FRAME_SAMPLES; i++) {
          echoMic[i] = playbackRef[i - 6]! * 0.65;
        }
        const decision = gate.process(echoMic, playbackRef);
        if (decision.triggered) falseCuts++;
      }
      metrics.push({
        label: "echo-only-playback-bleed",
        expectedCut: false,
        falseCuts,
        missedInterruptions: 0,
        speechOnsetToCutMs: null,
      });
    }

    // 3. Impulse tap & keyboard click fixture: repeated isolated taps/clicks separated by silence.
    {
      const gate = createSpeechBargeInGate({ sampleRate: SAMPLE_RATE });
      let falseCuts = 0;
      for (let f = 0; f < 60; f++) {
        const frame =
          f % 10 === 2 ? makeImpulseTapFrame(0.75) : seededNoise(300 + f, FRAME_SAMPLES, 0.004);
        const decision = gate.process(frame);
        if (decision.triggered) falseCuts++;
      }
      metrics.push({
        label: "impulse-desk-tap-and-clicks",
        expectedCut: false,
        falseCuts,
        missedInterruptions: 0,
        speechOnsetToCutMs: null,
      });
    }

    // 4. Short intentional speech fixture ("wait" / "no", ~220ms voiced utterance after 200ms room idle).
    {
      const gate = createSpeechBargeInGate({ sampleRate: SAMPLE_RATE });
      let cutLatencyMs: number | null = null;
      for (let f = 0; f < 10; f++) {
        const decision = gate.process(seededNoise(500 + f, FRAME_SAMPLES, 0.004));
        expect(decision.triggered).toBe(false);
      }
      for (let f = 0; f < 11; f++) {
        const decision = gate.process(makeVoicedSpeechFrame(f, { amplitude: 0.14, f0: 160 }));
        if (decision.triggered && cutLatencyMs === null) {
          cutLatencyMs = decision.onsetToTriggerMs;
        }
      }
      metrics.push({
        label: "short-intentional-speech-wait-no",
        expectedCut: true,
        falseCuts: 0,
        missedInterruptions: cutLatencyMs === null ? 1 : 0,
        speechOnsetToCutMs: cutLatencyMs,
      });
    }

    // 5. Intentional speech over stationary background noise fixture.
    {
      const gate = createSpeechBargeInGate({ sampleRate: SAMPLE_RATE });
      let cutLatencyMs: number | null = null;
      // Establish 400ms stationary noise floor first.
      for (let f = 0; f < 20; f++) {
        const decision = gate.process(seededNoise(700 + f, FRAME_SAMPLES, 0.02));
        expect(decision.triggered).toBe(false);
      }
      // Overlay intentional speech on top of the same noise floor.
      for (let f = 0; f < 12; f++) {
        const noise = seededNoise(900 + f, FRAME_SAMPLES, 0.02);
        const speech = makeVoicedSpeechFrame(f, { amplitude: 0.16, f0: 175 });
        const mixed = new Float32Array(FRAME_SAMPLES);
        for (let i = 0; i < FRAME_SAMPLES; i++) mixed[i] = noise[i]! + speech[i]!;
        const decision = gate.process(mixed);
        if (decision.triggered && cutLatencyMs === null) {
          cutLatencyMs = decision.onsetToTriggerMs;
        }
      }
      metrics.push({
        label: "intentional-speech-over-background-noise",
        expectedCut: true,
        falseCuts: 0,
        missedInterruptions: cutLatencyMs === null ? 1 : 0,
        speechOnsetToCutMs: cutLatencyMs,
      });
    }

    for (const row of metrics) {
      expect(row.falseCuts, `${row.label} falseCuts`).toBe(0);
      expect(row.missedInterruptions, `${row.label} missedInterruptions`).toBe(0);
      if (row.expectedCut) {
        expect(row.speechOnsetToCutMs).not.toBeNull();
        expect(row.speechOnsetToCutMs!).toBeGreaterThanOrEqual(120);
        expect(row.speechOnsetToCutMs!).toBeLessThanOrEqual(220);
      }
    }
  });

  it("integrates with realtime conversation: ignores taps during playback, cuts on short speech, and keeps manual Stop immediate", () => {
    class FakeSocket {
      readyState = 1;
      bufferedAmount = 0;
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      sent: unknown[] = [];
      receive(event: object) {
        this.onmessage?.({ data: JSON.stringify(event) });
      }
      send(data: string) {
        this.sent.push(JSON.parse(data));
      }
      close() {
        this.readyState = 3;
      }
    }

    const control = new FakeSocket();
    const fenceOutput = vi.fn();
    const unfenceOutput = vi.fn();
    const bargeInEvents: Array<{ reason: string; latencyMs: number }> = [];
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
    const threadId = ThreadId.make("thread:bargein-integration");
    const conversation = openElevenRealtimeConversation({
      url: "wss://t3.invalid",
      threadId,
      playback: {
        enqueue: vi.fn(),
        clear: vi.fn(() => 0),
        reset: vi.fn(),
        isDrained: vi.fn(() => false),
        adjustVolume: vi.fn(() => 1),
      },
      canSend: () => true,
      onState: vi.fn(),
      onAcknowledged: vi.fn(),
      onBargeIn: (ev) => bargeInEvents.push(ev),
      newOperationId: () => "turn-1",
      record: openRealtimeConversationRecord(storage, "bargein-test", () => 0),
      createSocket: () => control as unknown as WebSocket,
      connectRoom: (input) => {
        input.onConnected();
        return { disconnect: vi.fn(), fenceOutput, unfenceOutput };
      },
    });

    control.onopen?.();
    control.receive({
      type: "room-ready",
      url: "wss://fixture.livekit.cloud",
      token: "lk-token",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "t3-voice-output",
    });
    control.receive({ type: "provider-event", event: { type: "session.created" } });

    // Start assistant playback in LiveKit mode.
    control.receive({
      type: "provider-event",
      event: { type: "input_audio_buffer.committed", item_id: "u1" },
    });
    control.receive({
      type: "provider-event",
      event: {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "u1",
        transcript: "Tell me more",
      },
    });
    control.receive({
      type: "receipt",
      operationId: "turn-1",
      runId: "run:1",
      status: "running",
      threadId,
    });
    control.receive({
      type: "result",
      operationId: "turn-1",
      resultId: "voice-result:run:1",
      sourceRunId: "run:1",
      threadId,
      threadTitle: "Voice",
      status: "completed",
      text: "Here is the detailed status update.",
    });
    control.receive({
      type: "provider-event",
      event: {
        type: "response.created",
        response: { id: "resp-1", metadata: { t3: "say", t3ResultId: "voice-result:run:1" } },
      },
    });
    control.receive({
      type: "provider-event",
      event: { type: "t3.audio.accepted", response_id: "resp-1", item_id: "item-1" },
    });

    // Desk tap + noise + noisy server VAD speech_started must NOT cut playback.
    conversation.feed(makeImpulseTapFrame(0.7));
    conversation.feed(seededNoise(42, FRAME_SAMPLES, 0.05));
    control.receive({
      type: "provider-event",
      event: { type: "input_audio_buffer.speech_started", item_id: "noise-item" },
    });
    expect(fenceOutput).not.toHaveBeenCalled();
    expect(bargeInEvents).toHaveLength(0);

    // Short intentional human speech ("wait") cuts playback promptly without waiting for ASR transcript.
    for (let f = 0; f < 10; f++) {
      conversation.feed(makeVoicedSpeechFrame(f, { amplitude: 0.14, f0: 165 }));
    }
    expect(fenceOutput).toHaveBeenCalledTimes(1);
    expect(bargeInEvents).toHaveLength(1);
    expect(bargeInEvents[0]?.reason).toBe("speech-barge-in");
    expect(bargeInEvents[0]?.latencyMs).toBeLessThanOrEqual(200);
    expect(control.sent).toContainEqual({
      type: "interrupt",
      reason: "speech-barge-in",
      responseId: "resp-1",
    });

    // Manual Stop cuts synchronously (0ms gate latency) even with no speech frames.
    conversation.interrupt("manual-stop");
    expect(fenceOutput).toHaveBeenCalledTimes(2);
    expect(bargeInEvents).toHaveLength(2);
    expect(bargeInEvents[1]?.reason).toBe("manual-stop");
    expect(bargeInEvents[1]?.latencyMs).toBe(0);
    conversation.stop();
  });
});
