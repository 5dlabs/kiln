import type { VoiceRealtimeProviderEvent } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { openElevenRoomUpstream, type ElevenRoomUpstreamEndCause } from "./ElevenRoomUpstream.ts";

class FakeSocket {
  readyState = 1;
  bufferedAmount = 0;
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  onclose?: () => void;
  readonly sent: unknown[] = [];
  closed = false;

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  receive(payload: unknown) {
    this.onmessage?.({
      data: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
  }
}

describe("ElevenRoomUpstream", () => {
  it("gates events until session.created, decodes PCM16 audio, and sanitizes forwarded events", () => {
    const socket = new FakeSocket();
    const events: VoiceRealtimeProviderEvent[] = [];
    const audio: Array<{ samples: Int16Array; event: VoiceRealtimeProviderEvent }> = [];
    const ended: ElevenRoomUpstreamEndCause[] = [];
    const controller = new AbortController();

    const upstream = openElevenRoomUpstream({
      clientSecret: "ek_fixture",
      signal: controller.signal,
      onEvent: (event) => events.push(event),
      onAudio: (samples, event) => audio.push({ samples, event }),
      onEnd: (cause) => ended.push(cause),
      createSocket: (_url, protocols) => {
        expect(protocols).toEqual(["realtime", "openai-insecure-api-key.ek_fixture"]);
        return socket as unknown as WebSocket;
      },
    });

    // Ignored before session.created.
    expect(upstream.feed(new Int16Array([100, -100]))).toBe(false);
    socket.receive({ type: "input_audio_buffer.speech_started", item_id: "early" });
    expect(events).toEqual([]);

    socket.receive({ type: "session.created", secret_leak: "must-strip" });
    expect(events).toEqual([{ type: "session.created" }]);

    // Feeding PCM16 encodes base64 little-endian samples.
    expect(upstream.feed(new Int16Array([32767, -32768]))).toBe(true);
    expect(socket.sent).toEqual([
      {
        type: "input_audio_buffer.append",
        audio: Buffer.from([0xff, 0x7f, 0x00, 0x80]).toString("base64"),
      },
    ]);

    // Audio delta is decoded into an unshared Int16Array and delta is stripped from metadata.
    const pcmBytes = Buffer.alloc(4);
    pcmBytes.writeInt16LE(1234, 0);
    pcmBytes.writeInt16LE(-5678, 2);
    socket.receive({
      type: "response.output_audio.delta",
      response_id: "resp-1",
      item_id: "item-1",
      content_index: 0,
      delta: pcmBytes.toString("base64"),
    });
    expect(audio).toHaveLength(1);
    expect(Array.from(audio[0]!.samples)).toEqual([1234, -5678]);
    expect(audio[0]!.samples.byteOffset).toBe(0);
    expect(audio[0]!.samples.byteLength).toBe(audio[0]!.samples.buffer.byteLength);
    expect(audio[0]!.event).toEqual({
      type: "response.output_audio.delta",
      response_id: "resp-1",
      item_id: "item-1",
      content_index: 0,
    });

    // Transcript delta preserves text delta while stripping unknown fields.
    socket.receive({
      type: "response.output_audio_transcript.delta",
      response_id: "resp-1",
      item_id: "item-1",
      delta: "Hello",
      extra: "dropped",
    });
    expect(events.at(-1)).toEqual({
      type: "response.output_audio_transcript.delta",
      response_id: "resp-1",
      item_id: "item-1",
      delta: "Hello",
    });

    upstream.stop();
    expect(socket.closed).toBe(true);
    expect(ended).toEqual([]);
  });

  it("classifies session_idle_timeout separately from generic provider errors", () => {
    const socket = new FakeSocket();
    const onEnd = vi.fn();
    openElevenRoomUpstream({
      clientSecret: "ek_fixture",
      signal: new AbortController().signal,
      onEvent: () => undefined,
      onAudio: () => undefined,
      onEnd,
      createSocket: () => socket as unknown as WebSocket,
    });

    socket.receive({ type: "session.created" });
    socket.receive({ type: "error", error: { code: "session_idle_timeout" } });
    expect(onEnd).toHaveBeenCalledWith(
      "provider-idle-timeout",
      "session-idle-timeout",
      "session_idle_timeout",
    );
    expect(socket.closed).toBe(true);
  });

  it("fails closed on backpressure and malformed audio frames", () => {
    const socket = new FakeSocket();
    const onEnd = vi.fn();
    const upstream = openElevenRoomUpstream({
      clientSecret: "ek_fixture",
      signal: new AbortController().signal,
      onEvent: () => undefined,
      onAudio: () => undefined,
      onEnd,
      createSocket: () => socket as unknown as WebSocket,
    });

    socket.receive({ type: "session.created" });
    socket.bufferedAmount = 100_000;
    expect(upstream.feed(new Int16Array([1, 2]))).toBe(false);
    expect(onEnd).toHaveBeenCalledWith("input-backpressure", undefined);

    const socket2 = new FakeSocket();
    const onEnd2 = vi.fn();
    openElevenRoomUpstream({
      clientSecret: "ek_fixture",
      signal: new AbortController().signal,
      onEvent: () => undefined,
      onAudio: () => undefined,
      onEnd: onEnd2,
      createSocket: () => socket2 as unknown as WebSocket,
    });
    socket2.receive({ type: "session.created" });
    socket2.receive({ type: "response.output_audio.delta", delta: "not-valid!" });
    expect(onEnd2).toHaveBeenCalledWith("invalid-event", undefined);
  });

  it("does not misclassify mid-session invalid_request_error as invalid-session-config and keeps live sessions open on benign cancel/truncate races", () => {
    // Pre-session.created invalid_request_error IS invalid-session-config.
    const preSocket = new FakeSocket();
    const preEnd = vi.fn();
    openElevenRoomUpstream({
      clientSecret: "ek_fixture",
      signal: new AbortController().signal,
      onEvent: () => undefined,
      onAudio: () => undefined,
      onEnd: preEnd,
      createSocket: () => preSocket as unknown as WebSocket,
    });
    preSocket.receive({
      type: "error",
      error: {
        type: "invalid_request_error",
        code: "invalid_session_config",
        message: "Sensitive config detail must never leak",
      },
    });
    expect(preEnd).toHaveBeenCalledWith(
      "provider-error",
      "invalid-session-config",
      "invalid_session_config",
    );

    // Post-session.created benign cancel/truncate races are non-fatal and keep the session open.
    const liveSocket = new FakeSocket();
    const liveEnd = vi.fn();
    const recoverable = vi.fn();
    const upstream = openElevenRoomUpstream({
      clientSecret: "ek_fixture",
      signal: new AbortController().signal,
      onEvent: () => undefined,
      onAudio: () => undefined,
      onRecoverableError: recoverable,
      onEnd: liveEnd,
      createSocket: () => liveSocket as unknown as WebSocket,
    });
    liveSocket.receive({ type: "session.created" });
    liveSocket.receive({
      type: "error",
      error: {
        type: "invalid_request_error",
        code: "response_cancel_not_active",
        message: "Cancellation failed: no active response found",
      },
    });
    liveSocket.receive({
      type: "error",
      error: {
        type: "invalid_request_error",
        code: "item_truncate_failed",
        message: "Audio end ms exceeds audio length",
      },
    });
    expect(liveEnd).not.toHaveBeenCalled();
    expect(liveSocket.closed).toBe(false);
    expect(recoverable).toEqual(expect.any(Function));
    expect(recoverable).toHaveBeenCalledTimes(2);
    expect(recoverable).toHaveBeenNthCalledWith(1, {
      category: "provider-rejected",
      providerCode: "response_cancel_not_active",
    });
    expect(recoverable).toHaveBeenNthCalledWith(2, {
      category: "provider-rejected",
      providerCode: "item_truncate_failed",
    });
    expect(upstream.feed(new Int16Array([10, 20]))).toBe(true);

    // Post-session.created non-recoverable invalid_request_error classifies as provider-rejected, NOT invalid-session-config.
    liveSocket.receive({
      type: "error",
      error: {
        type: "invalid_request_error",
        code: "bad_turn_payload",
        message: "raw user text or secret must never appear",
      },
    });
    expect(liveEnd).toHaveBeenCalledWith("provider-error", "provider-rejected", "bad_turn_payload");
    expect(liveSocket.closed).toBe(true);
  });
});
