import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  CS_ENVELOPE_HEADER_BYTES_32,
  CS_ENVELOPE_HEADER_BYTES_64,
  CS_ENVELOPE_MAGIC_0,
  CS_ENVELOPE_MAGIC_1,
  CS_ENVELOPE_VERSION,
  CS_FRAME_KIND,
  createComputerSpaceFrameDecoder,
  decodeFrame,
  parseWireMessage,
  serializeInputEvent,
} from "./computerSpaceCodec";
import type { ComputerSpaceDecodedFrame, ComputerSpaceInputEvent } from "./computerSpaceTypes";

function buildCsEnvelope64(params: {
  kind: number;
  width: number;
  height: number;
  timestamp: bigint;
  payload: Uint8Array;
}): Uint8Array {
  const bytes = new Uint8Array(CS_ENVELOPE_HEADER_BYTES_64 + params.payload.byteLength);
  const view = new DataView(bytes.buffer);
  bytes[0] = CS_ENVELOPE_MAGIC_0;
  bytes[1] = CS_ENVELOPE_MAGIC_1;
  bytes[2] = CS_ENVELOPE_VERSION;
  view.setUint8(3, params.kind);
  view.setUint16(4, params.width, false);
  view.setUint16(6, params.height, false);
  view.setBigUint64(8, params.timestamp, false);
  bytes.set(params.payload, CS_ENVELOPE_HEADER_BYTES_64);
  return bytes;
}

function buildCsEnvelope32(params: {
  kind: number;
  width: number;
  height: number;
  timestamp: number;
  payload: Uint8Array;
}): Uint8Array {
  const bytes = new Uint8Array(CS_ENVELOPE_HEADER_BYTES_32 + params.payload.byteLength);
  const view = new DataView(bytes.buffer);
  bytes[0] = CS_ENVELOPE_MAGIC_0;
  bytes[1] = CS_ENVELOPE_MAGIC_1;
  bytes[2] = CS_ENVELOPE_VERSION;
  view.setUint8(3, params.kind);
  view.setUint16(4, params.width, false);
  view.setUint16(6, params.height, false);
  view.setUint32(8, params.timestamp, false);
  bytes.set(params.payload, CS_ENVELOPE_HEADER_BYTES_32);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return globalThis.btoa(binary);
}

describe("parseWireMessage", () => {
  it("parses JSON meta, status, pong, error, and base64 frame messages", () => {
    expect(
      parseWireMessage(
        JSON.stringify({
          type: "meta",
          spaceId: "space-1",
          name: "Omarchy Space",
          codec: "h264",
          resolution: { width: 1280, height: 800 },
        }),
      ),
    ).toEqual({
      type: "metadata",
      metadata: {
        spaceId: "space-1",
        name: "Omarchy Space",
        codec: "h264",
        resolution: { width: 1280, height: 800 },
      },
    });

    expect(
      parseWireMessage(
        JSON.stringify({
          type: "status",
          state: "configured",
          phase: "live",
          message: "Streaming active",
          name: "Omarchy Space",
          width: 1280,
          height: 800,
        }),
      ),
    ).toEqual({
      type: "status",
      state: "configured",
      phase: "live",
      message: "Streaming active",
      metadata: {
        name: "Omarchy Space",
        resolution: { width: 1280, height: 800 },
      },
    });

    expect(
      parseWireMessage(
        JSON.stringify({ type: "pong", ts: 1_700_000_000_000, serverTs: 1_700_000_000_012 }),
      ),
    ).toEqual({
      type: "pong",
      ts: 1_700_000_000_000,
      serverTs: 1_700_000_000_012,
    });

    expect(
      parseWireMessage(
        JSON.stringify({ type: "error", message: "Encoder stopped", code: "E_ENC" }),
      ),
    ).toEqual({
      type: "error",
      message: "Encoder stopped",
      code: "E_ENC",
    });

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const jpegMsg = parseWireMessage(
      JSON.stringify({
        type: "frame",
        mimeType: "image/jpeg",
        width: 640,
        height: 400,
        sentAtMs: 1_700_000_000_123,
        data: `data:image/jpeg;base64,${toBase64(jpegBytes)}`,
      }),
    );
    expect(jpegMsg).toEqual({
      type: "frame",
      frame: {
        kind: "image",
        mimeType: "image/jpeg",
        width: 640,
        height: 400,
        sentAtMs: 1_700_000_000_123,
        data: jpegBytes,
      },
    });

    const rgbaBytes = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
    const rgbaMsg = parseWireMessage(
      JSON.stringify({
        type: "frame",
        codec: "raw-rgba",
        width: 2,
        height: 1,
        data: toBase64(rgbaBytes),
      }),
    );
    expect(rgbaMsg).toEqual({
      type: "frame",
      frame: {
        kind: "raw-rgba",
        width: 2,
        height: 1,
        data: new Uint8ClampedArray(rgbaBytes),
      },
    });

    const h264Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65, 0x88]);
    expect(
      parseWireMessage(
        JSON.stringify({
          type: "frame",
          codec: "h264",
          keyframe: true,
          timestampUs: 99_000,
          width: 1280,
          height: 800,
          data: toBase64(h264Bytes),
        }),
      ),
    ).toEqual({
      type: "frame",
      frame: {
        kind: "video-chunk",
        codec: "h264",
        keyframe: true,
        timestampUs: 99_000,
        width: 1280,
        height: 800,
        data: h264Bytes,
      },
    });

    expect(parseWireMessage("{not-valid-json")).toBeNull();
    expect(parseWireMessage(JSON.stringify({ type: "custom_notice" }))).toEqual({
      type: "unknown",
      rawType: "custom_notice",
    });
  });

  it("parses CS v1 binary envelopes for H.264, VP8, JPEG, PNG, and raw-rgba", () => {
    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    const epochMs = 1_700_000_000_500n;

    expect(
      parseWireMessage(
        buildCsEnvelope64({
          kind: CS_FRAME_KIND.H264_KEY,
          width: 1280,
          height: 800,
          timestamp: epochMs,
          payload,
        }),
      ),
    ).toEqual({
      type: "frame",
      frame: {
        kind: "video-chunk",
        codec: "h264",
        keyframe: true,
        width: 1280,
        height: 800,
        sentAtMs: Number(epochMs),
        timestampUs: Number(epochMs) * 1000,
        data: payload,
      },
    });

    expect(
      parseWireMessage(
        buildCsEnvelope64({
          kind: CS_FRAME_KIND.H264_DELTA,
          width: 1280,
          height: 800,
          timestamp: 33_333n,
          payload,
        }),
      ),
    ).toEqual({
      type: "frame",
      frame: {
        kind: "video-chunk",
        codec: "h264",
        keyframe: false,
        width: 1280,
        height: 800,
        timestampUs: 33_333,
        data: payload,
      },
    });

    expect(
      parseWireMessage(
        buildCsEnvelope64({
          kind: CS_FRAME_KIND.VP8_KEY,
          width: 1280,
          height: 800,
          timestamp: 1000n,
          payload,
        }),
      ),
    ).toEqual({
      type: "frame",
      frame: {
        kind: "video-chunk",
        codec: "vp8",
        keyframe: true,
        width: 1280,
        height: 800,
        timestampUs: 1000,
        data: payload,
      },
    });

    expect(
      parseWireMessage(
        buildCsEnvelope64({
          kind: CS_FRAME_KIND.JPEG,
          width: 800,
          height: 600,
          timestamp: 2000n,
          payload,
        }),
      ),
    ).toEqual({
      type: "frame",
      frame: {
        kind: "image",
        mimeType: "image/jpeg",
        width: 800,
        height: 600,
        data: payload,
      },
    });

    expect(
      parseWireMessage(
        buildCsEnvelope64({
          kind: CS_FRAME_KIND.PNG,
          width: 800,
          height: 600,
          timestamp: 3000n,
          payload,
        }),
      ),
    ).toEqual({
      type: "frame",
      frame: {
        kind: "image",
        mimeType: "image/png",
        width: 800,
        height: 600,
        data: payload,
      },
    });

    const rgbaPayload = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]);
    expect(
      parseWireMessage(
        buildCsEnvelope64({
          kind: CS_FRAME_KIND.RAW_RGBA,
          width: 2,
          height: 1,
          timestamp: epochMs,
          payload: rgbaPayload,
        }),
      ),
    ).toEqual({
      type: "frame",
      frame: {
        kind: "raw-rgba",
        width: 2,
        height: 1,
        sentAtMs: Number(epochMs),
        data: new Uint8ClampedArray(rgbaPayload),
      },
    });

    // Exact 12-byte (32-bit timestamp) raw-rgba envelope
    expect(
      parseWireMessage(
        buildCsEnvelope32({
          kind: CS_FRAME_KIND.RAW_RGBA,
          width: 2,
          height: 1,
          timestamp: 500,
          payload: rgbaPayload,
        }),
      ),
    ).toEqual({
      type: "frame",
      frame: {
        kind: "raw-rgba",
        width: 2,
        height: 1,
        data: new Uint8ClampedArray(rgbaPayload),
      },
    });
  });

  it("auto-detects raw JPEG and PNG magic bytes", () => {
    const rawJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x11, 0x22]);
    expect(parseWireMessage(rawJpeg.buffer)).toEqual({
      type: "frame",
      frame: {
        kind: "image",
        mimeType: "image/jpeg",
        data: rawJpeg,
      },
    });

    const rawPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(parseWireMessage(rawPng)).toEqual({
      type: "frame",
      frame: {
        kind: "image",
        mimeType: "image/png",
        data: rawPng,
      },
    });
  });

  it("auto-detects raw Annex-B H.264 NALUs and classifies IDR/SPS vs non-IDR", () => {
    // 4-byte start code + IDR slice (NAL type 5 -> 0x65 & 0x1f === 5)
    const idrBytes = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84]);
    const idrParsed = parseWireMessage(idrBytes);
    expect(idrParsed?.type).toBe("frame");
    if (idrParsed?.type === "frame" && idrParsed.frame.kind === "video-chunk") {
      expect(idrParsed.frame.codec).toBe("h264");
      expect(idrParsed.frame.keyframe).toBe(true);
      expect(idrParsed.frame.data).toEqual(idrBytes);
    }

    // 3-byte start code + SPS (NAL type 7 -> 0x67 & 0x1f === 7)
    const spsBytes = new Uint8Array([0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1e]);
    const spsParsed = parseWireMessage(spsBytes);
    expect(spsParsed?.type).toBe("frame");
    if (spsParsed?.type === "frame" && spsParsed.frame.kind === "video-chunk") {
      expect(spsParsed.frame.codec).toBe("h264");
      expect(spsParsed.frame.keyframe).toBe(true);
    }

    // 4-byte start code + non-IDR slice (NAL type 1 -> 0x41 & 0x1f === 1)
    const nonIdrBytes = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x41, 0x9a, 0x22]);
    const nonIdrParsed = parseWireMessage(nonIdrBytes);
    expect(nonIdrParsed?.type).toBe("frame");
    if (nonIdrParsed?.type === "frame" && nonIdrParsed.frame.kind === "video-chunk") {
      expect(nonIdrParsed.frame.codec).toBe("h264");
      expect(nonIdrParsed.frame.keyframe).toBe(false);
    }
  });
});

describe("decodeFrame & createComputerSpaceFrameDecoder", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("decodes raw-rgba frames into ImageData with exact dimensions", async () => {
    class FakeImageData {
      readonly data: Uint8ClampedArray;
      readonly width: number;
      readonly height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    }
    vi.stubGlobal("ImageData", FakeImageData);

    const pixels = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
    ]);

    const decoded = await decodeFrame({
      kind: "raw-rgba",
      width: 2,
      height: 2,
      data: pixels,
      sentAtMs: 123456,
    });

    expect(decoded).not.toBeNull();
    if (!decoded) throw new Error("Expected decoded raw-rgba frame");
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(decoded.codec).toBe("raw-rgba");
    expect(decoded.sentAtMs).toBe(123456);
    expect(decoded.source).toBeInstanceOf(FakeImageData);
    expect((decoded.source as unknown as FakeImageData).data).toEqual(pixels);

    const delivered: ComputerSpaceDecodedFrame[] = [];
    const decoder = createComputerSpaceFrameDecoder({
      onFrame: (frame) => delivered.push(frame),
    });
    decoder.decode({ kind: "raw-rgba", width: 2, height: 2, data: pixels });
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.width).toBe(2);
    expect(delivered[0]?.height).toBe(2);
    decoder.close();
  });

  it("decodes JPEG and PNG frames via createImageBitmap and supports close()", async () => {
    const closeBitmap = vi.fn();
    const fakeBitmap = { width: 640, height: 400, close: closeBitmap };
    const createImageBitmapSpy = vi.fn(async (_blob: Blob) => fakeBitmap);
    vi.stubGlobal("createImageBitmap", createImageBitmapSpy);

    const jpegData = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const decodedJpeg = await decodeFrame({
      kind: "image",
      mimeType: "image/jpeg",
      data: jpegData,
      sentAtMs: 555_000,
    });

    expect(createImageBitmapSpy).toHaveBeenCalledTimes(1);
    const firstArg = createImageBitmapSpy.mock.calls[0]?.[0];
    expect(firstArg).toBeInstanceOf(Blob);
    expect(firstArg?.type).toBe("image/jpeg");
    expect(decodedJpeg).toMatchObject({
      source: fakeBitmap,
      width: 640,
      height: 400,
      codec: "image/jpeg",
      sentAtMs: 555_000,
    });
    decodedJpeg?.close?.();
    expect(closeBitmap).toHaveBeenCalledTimes(1);

    // Also verify delivery through createComputerSpaceFrameDecoder with PNG
    const delivered: ComputerSpaceDecodedFrame[] = [];
    const decoder = createComputerSpaceFrameDecoder({
      onFrame: (frame) => delivered.push(frame),
    });
    decoder.decode({
      kind: "image",
      mimeType: "image/png",
      data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      width: 1280,
      height: 800,
    });

    await vi.waitFor(() => expect(delivered).toHaveLength(1));
    expect(delivered[0]).toMatchObject({
      source: fakeBitmap,
      width: 1280,
      height: 800,
      codec: "image/png",
    });
    decoder.close();
  });

  it("skips delta H.264 chunks until first keyframe, configures VideoDecoder, and emits VideoFrame", async () => {
    const configuredConfigs: VideoDecoderConfig[] = [];
    const decodedChunks: Array<{ type: string; timestamp: number; data: Uint8Array }> = [];
    const closedFrames: number[] = [];

    class FakeEncodedVideoChunk {
      readonly type: "key" | "delta";
      readonly timestamp: number;
      readonly data: Uint8Array;
      constructor(init: { type: "key" | "delta"; timestamp: number; data: Uint8Array }) {
        this.type = init.type;
        this.timestamp = init.timestamp;
        this.data = init.data;
      }
    }

    class FakeVideoDecoder {
      state: "unconfigured" | "configured" | "closed" = "unconfigured";
      private readonly output: (frame: VideoFrame) => void;

      constructor(init: { output: (frame: VideoFrame) => void; error: (err: Error) => void }) {
        this.output = init.output;
      }

      configure(config: VideoDecoderConfig) {
        this.state = "configured";
        configuredConfigs.push(config);
      }

      decode(chunk: FakeEncodedVideoChunk) {
        decodedChunks.push({ type: chunk.type, timestamp: chunk.timestamp, data: chunk.data });
        const fakeVideoFrame = {
          displayWidth: 1280,
          displayHeight: 800,
          codedWidth: 1280,
          codedHeight: 800,
          timestamp: chunk.timestamp,
          close: () => {
            closedFrames.push(chunk.timestamp);
          },
        } as unknown as VideoFrame;
        this.output(fakeVideoFrame);
      }

      close() {
        this.state = "closed";
      }
    }

    vi.stubGlobal("EncodedVideoChunk", FakeEncodedVideoChunk);
    vi.stubGlobal("VideoDecoder", FakeVideoDecoder);

    const delivered: ComputerSpaceDecodedFrame[] = [];
    const onError = vi.fn();
    const decoder = createComputerSpaceFrameDecoder({
      onFrame: (frame) => delivered.push(frame),
      onError,
    });

    // 1. Delta before first keyframe must be skipped
    decoder.decode({
      kind: "video-chunk",
      codec: "h264",
      keyframe: false,
      timestampUs: 1000,
      width: 1280,
      height: 800,
      data: new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x41]),
    });

    expect(configuredConfigs).toHaveLength(1);
    expect(configuredConfigs[0]).toEqual({
      codec: "avc1.42E01E",
      optimizeForLatency: true,
      codedWidth: 1280,
      codedHeight: 800,
    });
    expect(decodedChunks).toHaveLength(0);
    expect(delivered).toHaveLength(0);

    // 2. Keyframe unlocks decoding and emits VideoFrame
    decoder.decode({
      kind: "video-chunk",
      codec: "h264",
      keyframe: true,
      timestampUs: 2000,
      sentAtMs: 1_700_000_000_222,
      width: 1280,
      height: 800,
      data: new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65]),
    });

    expect(decodedChunks).toHaveLength(1);
    expect(decodedChunks[0]?.type).toBe("key");
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      width: 1280,
      height: 800,
      codec: "h264",
      sentAtMs: 1_700_000_000_222,
    });

    delivered[0]?.close?.();
    expect(closedFrames).toEqual([2000]);

    // 3. Subsequent delta frame is decoded
    decoder.decode({
      kind: "video-chunk",
      codec: "h264",
      keyframe: false,
      timestampUs: 3000,
      data: new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x41]),
    });

    expect(decodedChunks).toHaveLength(2);
    expect(decodedChunks[1]?.type).toBe("delta");
    expect(delivered).toHaveLength(2);
    expect(onError).not.toHaveBeenCalled();

    decoder.close();

    // Direct decodeFrame on a delta without persistent decoder returns null
    const skippedDelta = await decodeFrame({
      kind: "video-chunk",
      codec: "h264",
      keyframe: false,
      timestampUs: 4000,
      data: new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x41]),
    });
    expect(skippedDelta).toBeNull();
  });
});

describe("serializeInputEvent", () => {
  it("serializes pointer, wheel, keyboard, and control events cleanly to JSON", () => {
    const events: ComputerSpaceInputEvent[] = [
      { type: "pointer_move", x: 640, y: 400, buttons: 1 },
      {
        type: "pointer_down",
        x: 100,
        y: 200,
        button: "left",
        clickCount: 2,
        modifiers: { ctrl: false, alt: false, shift: true, meta: false },
      },
      { type: "pointer_up", x: 100, y: 200, button: "left" },
      { type: "wheel", x: 300, y: 400, deltaX: 0, deltaY: -120, deltaMode: "pixel" },
      {
        type: "key_down",
        key: "A",
        code: "KeyA",
        modifiers: { ctrl: false, alt: false, shift: true, meta: false },
        repeat: false,
        text: "A",
      },
      {
        type: "key_up",
        key: "A",
        code: "KeyA",
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      },
      { type: "text", text: "hello" },
      { type: "request_keyframe" },
      { type: "resize_hint", width: 1280, height: 800, dpr: 2 },
      { type: "ping", ts: 1_700_000_000_000 },
    ];

    for (const event of events) {
      expect(JSON.parse(serializeInputEvent(event))).toEqual(event);
    }
  });
});
