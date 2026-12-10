import type {
  ComputerSpaceConfigState,
  ComputerSpaceConnectionPhase,
  ComputerSpaceDecodedFrame,
  ComputerSpaceMetadata,
  ComputerSpaceResolution,
  ComputerSpaceWireFrame,
} from "./computerSpaceTypes";
import { decodeComputerSpaceVideoFrame } from "@t3tools/contracts";

/** Tagged binary framing magic bytes ("CS"). */
export const CS_ENVELOPE_MAGIC_0 = 0x43;
export const CS_ENVELOPE_MAGIC_1 = 0x53;
export const CS_ENVELOPE_VERSION = 1;
export const CS_ENVELOPE_HEADER_BYTES_64 = 16;
export const CS_ENVELOPE_HEADER_BYTES_32 = 12;

export const CS_FRAME_KIND = {
  H264_KEY: 1,
  H264_DELTA: 2,
  VP8_KEY: 3,
  VP8_DELTA: 4,
  JPEG: 5,
  PNG: 6,
  RAW_RGBA: 7,
} as const;

export type ComputerSpaceWireMessage =
  | { readonly type: "frame"; readonly frame: ComputerSpaceWireFrame }
  | { readonly type: "metadata"; readonly metadata: ComputerSpaceMetadata }
  | {
      readonly type: "status";
      readonly state?: ComputerSpaceConfigState;
      readonly phase?: ComputerSpaceConnectionPhase;
      readonly message?: string;
      readonly metadata?: ComputerSpaceMetadata;
    }
  | { readonly type: "pong"; readonly ts: number; readonly serverTs?: number }
  | { readonly type: "error"; readonly message: string; readonly code?: string }
  | { readonly type: "unknown"; readonly rawType?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asPositiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function parseResolution(obj: Record<string, unknown>): ComputerSpaceResolution | undefined {
  if (isRecord(obj.resolution)) {
    const width = asPositiveNumber(obj.resolution.width);
    const height = asPositiveNumber(obj.resolution.height);
    if (width !== undefined && height !== undefined) {
      return { width: Math.round(width), height: Math.round(height) };
    }
  }
  const width = asPositiveNumber(obj.width);
  const height = asPositiveNumber(obj.height);
  if (width !== undefined && height !== undefined) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  return undefined;
}

function extractMetadata(obj: Record<string, unknown>): ComputerSpaceMetadata {
  const spaceId = asNonEmptyString(obj.spaceId);
  const name = asNonEmptyString(obj.name);
  const codec = asNonEmptyString(obj.codec);
  const resolution = parseResolution(obj);
  return {
    ...(spaceId !== undefined ? { spaceId } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(codec !== undefined ? { codec } : {}),
    ...(resolution !== undefined ? { resolution } : {}),
  };
}

function hasMetadataFields(metadata: ComputerSpaceMetadata): boolean {
  return (
    metadata.spaceId !== undefined ||
    metadata.name !== undefined ||
    metadata.codec !== undefined ||
    metadata.resolution !== undefined
  );
}

function decodeBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const cleaned = base64.includes(",") ? (base64.split(",").pop() ?? "") : base64;
    const binary = globalThis.atob(cleaned);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function parseJsonFrameMessage(obj: Record<string, unknown>): ComputerSpaceWireFrame | null {
  const encoded = asNonEmptyString(obj.data) ?? asNonEmptyString(obj.payload);
  if (encoded === undefined) return null;
  const bytes = decodeBase64ToBytes(encoded);
  if (bytes === null) return null;

  const width = asPositiveNumber(obj.width);
  const height = asPositiveNumber(obj.height);
  const sentAtMs = asPositiveNumber(obj.sentAtMs);
  const format = (
    asNonEmptyString(obj.mimeType) ??
    asNonEmptyString(obj.codec) ??
    asNonEmptyString(obj.format) ??
    "image/jpeg"
  ).toLowerCase();

  if (format === "h264" || format === "vp8") {
    const timestampUs =
      typeof obj.timestampUs === "number" && Number.isFinite(obj.timestampUs)
        ? obj.timestampUs
        : Math.round(performance.now() * 1000);
    return {
      kind: "video-chunk",
      codec: format,
      keyframe: Boolean(obj.keyframe ?? obj.isKeyframe),
      timestampUs,
      data: bytes,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(sentAtMs !== undefined ? { sentAtMs } : {}),
    };
  }

  if (format === "raw-rgba" || format === "rgba") {
    if (width === undefined || height === undefined) return null;
    const expected = Math.round(width) * Math.round(height) * 4;
    if (bytes.byteLength < expected) return null;
    return {
      kind: "raw-rgba",
      width: Math.round(width),
      height: Math.round(height),
      data: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, expected),
      ...(sentAtMs !== undefined ? { sentAtMs } : {}),
    };
  }

  const mimeType: "image/jpeg" | "image/png" | "image/webp" =
    format === "image/png" || format === "png"
      ? "image/png"
      : format === "image/webp" || format === "webp"
        ? "image/webp"
        : "image/jpeg";

  return {
    kind: "image",
    mimeType,
    data: bytes,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(sentAtMs !== undefined ? { sentAtMs } : {}),
  };
}

function parseJsonWireMessage(text: string): ComputerSpaceWireMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  const type = asNonEmptyString(parsed.type)?.toLowerCase();
  if (type === "pong") {
    const ts = typeof parsed.ts === "number" && Number.isFinite(parsed.ts) ? parsed.ts : Date.now();
    const serverTs =
      typeof parsed.serverTs === "number" && Number.isFinite(parsed.serverTs)
        ? parsed.serverTs
        : undefined;
    return {
      type: "pong",
      ts,
      ...(serverTs !== undefined ? { serverTs } : {}),
    };
  }

  if (type === "error") {
    const message = asNonEmptyString(parsed.message) ?? "Stream error from Computer Space.";
    const code = asNonEmptyString(parsed.code);
    return {
      type: "error",
      message,
      ...(code !== undefined ? { code } : {}),
    };
  }

  if (type === "meta" || type === "metadata" || type === "hello" || type === "ready") {
    return {
      type: "metadata",
      metadata: extractMetadata(parsed),
    };
  }

  if (type === "status") {
    const state =
      parsed.state === "configured" ||
      parsed.state === "unconfigured" ||
      parsed.state === "unavailable"
        ? parsed.state
        : undefined;
    const phase =
      parsed.phase === "unconfigured" ||
      parsed.phase === "connecting" ||
      parsed.phase === "live" ||
      parsed.phase === "reconnecting" ||
      parsed.phase === "error"
        ? parsed.phase
        : undefined;
    const message = asNonEmptyString(parsed.message);
    const metadata = extractMetadata(parsed);
    return {
      type: "status",
      ...(state !== undefined ? { state } : {}),
      ...(phase !== undefined ? { phase } : {}),
      ...(message !== undefined ? { message } : {}),
      ...(hasMetadataFields(metadata) ? { metadata } : {}),
    };
  }

  if (type === "frame") {
    const frame = parseJsonFrameMessage(parsed);
    if (frame !== null) {
      return { type: "frame", frame };
    }
  }

  return {
    type: "unknown",
    ...(type !== undefined ? { rawType: type } : {}),
  };
}

/**
 * Inspects Annex-B H.264 NAL units to determine whether the chunk contains an IDR (type 5)
 * or SPS (type 7) unit so WebCodecs VideoDecoder can synchronize on keyframes.
 */
function hasAnnexBKeyframeNalu(bytes: Uint8Array): boolean {
  const len = bytes.byteLength;
  let i = 0;
  while (i + 3 < len) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    let naluStart = -1;
    if (b0 === 0x00 && b1 === 0x00 && b2 === 0x01) {
      naluStart = i + 3;
      i += 3;
    } else if (i + 4 < len && b0 === 0x00 && b1 === 0x00 && b2 === 0x00 && bytes[i + 3] === 0x01) {
      naluStart = i + 4;
      i += 4;
    } else {
      i += 1;
      continue;
    }
    if (naluStart < len) {
      const header = bytes[naluStart];
      if (header !== undefined) {
        const nalType = header & 0x1f;
        if (nalType === 5 || nalType === 7) {
          return true;
        }
      }
    }
  }
  return false;
}

function startsWithAnnexBStartCode(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01) {
    return true;
  }
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x00 &&
    bytes[3] === 0x01
  );
}

function parseCsEnvelope(bytes: Uint8Array): ComputerSpaceWireFrame | null {
  if (bytes.byteLength < CS_ENVELOPE_HEADER_BYTES_32) return null;
  if (
    bytes[0] !== CS_ENVELOPE_MAGIC_0 ||
    bytes[1] !== CS_ENVELOPE_MAGIC_1 ||
    bytes[2] !== CS_ENVELOPE_VERSION
  ) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = view.getUint8(3);
  const width = view.getUint16(4, false);
  const height = view.getUint16(6, false);

  const isExact32RawRgba =
    kind === CS_FRAME_KIND.RAW_RGBA &&
    width > 0 &&
    height > 0 &&
    bytes.byteLength === CS_ENVELOPE_HEADER_BYTES_32 + width * height * 4;

  const use64Header = bytes.byteLength >= CS_ENVELOPE_HEADER_BYTES_64 && !isExact32RawRgba;
  const headerLen = use64Header ? CS_ENVELOPE_HEADER_BYTES_64 : CS_ENVELOPE_HEADER_BYTES_32;
  const rawTimestamp = use64Header ? Number(view.getBigUint64(8, false)) : view.getUint32(8, false);
  const payload = bytes.subarray(headerLen);
  if (payload.byteLength === 0) return null;

  // Heuristic: values in epoch-ms range (1e12..1e14) also carry wall-clock sentAtMs.
  const sentAtMs =
    rawTimestamp >= 1_000_000_000_000 && rawTimestamp < 100_000_000_000_000
      ? rawTimestamp
      : undefined;
  const timestampUs = sentAtMs !== undefined ? rawTimestamp * 1000 : rawTimestamp;

  const dims = {
    ...(width > 0 ? { width } : {}),
    ...(height > 0 ? { height } : {}),
    ...(sentAtMs !== undefined ? { sentAtMs } : {}),
  };

  switch (kind) {
    case CS_FRAME_KIND.H264_KEY:
      return {
        kind: "video-chunk",
        codec: "h264",
        keyframe: true,
        timestampUs,
        data: payload,
        ...dims,
      };
    case CS_FRAME_KIND.H264_DELTA:
      return {
        kind: "video-chunk",
        codec: "h264",
        keyframe: false,
        timestampUs,
        data: payload,
        ...dims,
      };
    case CS_FRAME_KIND.VP8_KEY:
      return {
        kind: "video-chunk",
        codec: "vp8",
        keyframe: true,
        timestampUs,
        data: payload,
        ...dims,
      };
    case CS_FRAME_KIND.VP8_DELTA:
      return {
        kind: "video-chunk",
        codec: "vp8",
        keyframe: false,
        timestampUs,
        data: payload,
        ...dims,
      };
    case CS_FRAME_KIND.JPEG:
      return {
        kind: "image",
        mimeType: "image/jpeg",
        data: payload,
        ...dims,
      };
    case CS_FRAME_KIND.PNG:
      return {
        kind: "image",
        mimeType: "image/png",
        data: payload,
        ...dims,
      };
    case CS_FRAME_KIND.RAW_RGBA: {
      if (width <= 0 || height <= 0) return null;
      const expected = width * height * 4;
      if (payload.byteLength < expected) return null;
      const rgba = new Uint8ClampedArray(expected);
      rgba.set(payload.subarray(0, expected));
      return {
        kind: "raw-rgba",
        width,
        height,
        data: rgba,
        ...(sentAtMs !== undefined ? { sentAtMs } : {}),
      };
    }
    default:
      return null;
  }
}

function parseBinaryWireFrame(bytes: Uint8Array): ComputerSpaceWireFrame | null {
  if (bytes.byteLength < 4) return null;

  const rcdp = decodeComputerSpaceVideoFrame(bytes);
  if (rcdp !== undefined && isRecord(rcdp.header)) {
    const message = isRecord(rcdp.header.message) ? rcdp.header.message : undefined;
    if (rcdp.header.direction === "video" && message !== undefined) {
      const width = asPositiveNumber(message.width_px);
      const height = asPositiveNumber(message.height_px);
      const timestampUs =
        typeof message.capture_timestamp_us === "number"
          ? message.capture_timestamp_us
          : Math.round(performance.now() * 1000);
      const codec = asNonEmptyString(message.codec)?.toLowerCase();
      if (codec === "h264") {
        const sequence = typeof message.sequence === "number" ? message.sequence : undefined;
        return {
          kind: "video-chunk",
          codec: "h264",
          keyframe: message.keyframe === true || hasAnnexBKeyframeNalu(rcdp.payload),
          timestampUs,
          data: rcdp.payload,
          ...(sequence !== undefined ? { sequence } : {}),
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
        };
      }
      if (codec === "png" || codec === "image/png") {
        return {
          kind: "image",
          mimeType: "image/png",
          data: rcdp.payload,
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
        };
      }
      if (codec === "bgra" || codec === "bgra8") {
        if (
          width === undefined ||
          height === undefined ||
          rcdp.payload.byteLength !== width * height * 4
        )
          return null;
        const rgba = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < rgba.length; i += 4) {
          rgba[i] = rcdp.payload[i + 2] ?? 0;
          rgba[i + 1] = rcdp.payload[i + 1] ?? 0;
          rgba[i + 2] = rcdp.payload[i] ?? 0;
          rgba[i + 3] = rcdp.payload[i + 3] ?? 255;
        }
        return { kind: "raw-rgba", width, height, data: rgba };
      }
    }
  }

  // 1. Tagged CS envelope
  const csFrame = parseCsEnvelope(bytes);
  if (csFrame !== null) return csFrame;

  // 2. Raw JPEG (0xFF 0xD8 0xFF)
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { kind: "image", mimeType: "image/jpeg", data: bytes };
  }

  // 3. Raw PNG (0x89 0x50 0x4E 0x47)
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { kind: "image", mimeType: "image/png", data: bytes };
  }

  // 4. Raw WebP ("RIFF" .... "WEBP")
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { kind: "image", mimeType: "image/webp", data: bytes };
  }

  // 5. Raw Annex-B H.264 NALUs
  if (startsWithAnnexBStartCode(bytes)) {
    return {
      kind: "video-chunk",
      codec: "h264",
      keyframe: hasAnnexBKeyframeNalu(bytes),
      timestampUs: Math.round(performance.now() * 1000),
      data: bytes,
    };
  }

  return null;
}

/**
 * Parses an incoming WebSocket text or binary payload into a normalized wire message.
 * Isolated as the single framing entry point so Lane 3 can adapt exact server framing cleanly.
 */
export function parseWireMessage(
  raw: string | ArrayBuffer | Uint8Array,
): ComputerSpaceWireMessage | null {
  if (typeof raw === "string") {
    return parseJsonWireMessage(raw);
  }
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  const frame = parseBinaryWireFrame(bytes);
  return frame !== null ? { type: "frame", frame } : null;
}

function copyToArrayBufferBytes(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
  copy.set(data);
  return copy;
}

async function decodeImageBlobFallback(
  blob: Blob,
  mimeType: string,
  sentAtMs?: number,
): Promise<ComputerSpaceDecodedFrame> {
  const doc = globalThis.document;
  if (
    !doc ||
    typeof globalThis.Image === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    throw new Error("Image decoding is not supported in this environment.");
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new globalThis.Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error(`Failed to decode ${mimeType} frame.`));
      element.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const canvas = doc.createElement("canvas");
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }
    return {
      source: canvas,
      width: canvas.width,
      height: canvas.height,
      codec: mimeType,
      ...(sentAtMs !== undefined ? { sentAtMs } : {}),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function decodeImageFrame(
  frame: Extract<ComputerSpaceWireFrame, { kind: "image" }>,
): Promise<ComputerSpaceDecodedFrame> {
  const bytes = copyToArrayBufferBytes(frame.data);
  const blob = new Blob([bytes], { type: frame.mimeType });
  if (typeof globalThis.createImageBitmap === "function") {
    const bitmap = await globalThis.createImageBitmap(blob);
    return {
      source: bitmap,
      width: frame.width ?? bitmap.width,
      height: frame.height ?? bitmap.height,
      codec: frame.mimeType,
      ...(frame.sentAtMs !== undefined ? { sentAtMs: frame.sentAtMs } : {}),
      close: () => {
        try {
          bitmap.close();
        } catch {
          // Ignore double-close.
        }
      },
    };
  }
  return decodeImageBlobFallback(blob, frame.mimeType, frame.sentAtMs);
}

function decodeRawRgbaFrame(
  frame: Extract<ComputerSpaceWireFrame, { kind: "raw-rgba" }>,
): ComputerSpaceDecodedFrame {
  const copy = new Uint8ClampedArray(new ArrayBuffer(frame.data.byteLength));
  copy.set(frame.data);
  const imageData = new ImageData(copy, frame.width, frame.height);
  return {
    source: imageData,
    width: frame.width,
    height: frame.height,
    codec: "raw-rgba",
    ...(frame.sentAtMs !== undefined ? { sentAtMs: frame.sentAtMs } : {}),
  };
}

export interface ComputerSpaceFrameDecoderOptions {
  readonly onFrame: (frame: ComputerSpaceDecodedFrame) => void;
  readonly onError?: (error: Error) => void;
}

/**
 * Stateful media decoder supporting WebCodecs `VideoDecoder` (H.264 / VP8),
 * `createImageBitmap` (JPEG / PNG / WebP with `Image` + canvas fallback), and raw RGBA.
 */
export class ComputerSpaceFrameDecoder {
  private readonly onFrame: (frame: ComputerSpaceDecodedFrame) => void;
  private readonly onError: ((error: Error) => void) | undefined;
  private videoDecoder: VideoDecoder | null = null;
  private activeVideoCodec: "h264" | "vp8" | null = null;
  private awaitingKeyframe = true;
  private closed = false;
  private imageSeq = 0;
  private latestDeliveredImageSeq = 0;
  private pendingSentAtMs = new Map<number, number>();
  private pendingSequences = new Map<number, number>();
  private reportedMissingWebCodecs = false;

  constructor(options: ComputerSpaceFrameDecoderOptions) {
    this.onFrame = options.onFrame;
    this.onError = options.onError;
  }

  public decode(wireFrame: ComputerSpaceWireFrame): void {
    if (this.closed) return;

    if (wireFrame.kind === "raw-rgba") {
      try {
        this.onFrame(decodeRawRgbaFrame(wireFrame));
      } catch (err) {
        this.reportError(err);
      }
      return;
    }

    if (wireFrame.kind === "image") {
      const seq = ++this.imageSeq;
      void decodeImageFrame(wireFrame).then(
        (decoded) => {
          if (this.closed || seq < this.latestDeliveredImageSeq) {
            decoded.close?.();
            return;
          }
          this.latestDeliveredImageSeq = seq;
          this.onFrame(decoded);
        },
        (err) => {
          if (!this.closed) {
            this.reportError(err);
          }
        },
      );
      return;
    }

    this.decodeVideoChunk(wireFrame);
  }

  public reset(): void {
    this.awaitingKeyframe = true;
    this.pendingSentAtMs.clear();
    this.pendingSequences.clear();
    this.closeVideoDecoder();
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.pendingSentAtMs.clear();
    this.pendingSequences.clear();
    this.closeVideoDecoder();
  }

  private decodeVideoChunk(chunk: Extract<ComputerSpaceWireFrame, { kind: "video-chunk" }>): void {
    if (
      typeof globalThis.VideoDecoder === "undefined" ||
      typeof globalThis.EncodedVideoChunk === "undefined"
    ) {
      if (!this.reportedMissingWebCodecs) {
        this.reportedMissingWebCodecs = true;
        this.reportError(
          new Error(
            `WebCodecs VideoDecoder is unavailable for ${chunk.codec.toUpperCase()} stream.`,
          ),
        );
      }
      return;
    }

    if (this.videoDecoder === null || this.activeVideoCodec !== chunk.codec) {
      this.configureVideoDecoder(chunk.codec, chunk.width, chunk.height);
    }

    if (this.videoDecoder === null || this.videoDecoder.state === "closed") {
      return;
    }

    if (this.awaitingKeyframe) {
      if (!chunk.keyframe) {
        return;
      }
      this.awaitingKeyframe = false;
    }

    if (chunk.sentAtMs !== undefined) {
      this.pendingSentAtMs.set(chunk.timestampUs, chunk.sentAtMs);
      if (this.pendingSentAtMs.size > 64) {
        const oldestKey = this.pendingSentAtMs.keys().next().value;
        if (oldestKey !== undefined) {
          this.pendingSentAtMs.delete(oldestKey);
        }
      }
    }
    if (chunk.sequence !== undefined) {
      this.pendingSequences.set(chunk.timestampUs, chunk.sequence);
      if (this.pendingSequences.size > 64) {
        const oldestKey = this.pendingSequences.keys().next().value;
        if (oldestKey !== undefined) this.pendingSequences.delete(oldestKey);
      }
    }

    try {
      const encoded = new globalThis.EncodedVideoChunk({
        type: chunk.keyframe ? "key" : "delta",
        timestamp: chunk.timestampUs,
        data: copyToArrayBufferBytes(chunk.data),
      });
      this.videoDecoder.decode(encoded);
    } catch (err) {
      this.awaitingKeyframe = true;
      this.reportError(err);
    }
  }

  private configureVideoDecoder(
    codec: "h264" | "vp8",
    codedWidth?: number,
    codedHeight?: number,
  ): void {
    this.closeVideoDecoder();
    this.activeVideoCodec = codec;
    this.awaitingKeyframe = true;

    const codecString = codec === "h264" ? "avc1.42E01E" : "vp8";

    try {
      const decoder = new globalThis.VideoDecoder({
        output: (videoFrame) => {
          if (this.closed) {
            try {
              videoFrame.close();
            } catch {
              // Ignore close errors.
            }
            return;
          }
          const sentAtMs = this.pendingSentAtMs.get(videoFrame.timestamp);
          const sequence = this.pendingSequences.get(videoFrame.timestamp);
          if (sentAtMs !== undefined) {
            this.pendingSentAtMs.delete(videoFrame.timestamp);
          }
          if (sequence !== undefined) this.pendingSequences.delete(videoFrame.timestamp);
          const width = videoFrame.displayWidth || videoFrame.codedWidth || codedWidth || 1280;
          const height = videoFrame.displayHeight || videoFrame.codedHeight || codedHeight || 800;
          this.onFrame({
            source: videoFrame,
            width,
            height,
            codec,
            ...(sequence !== undefined ? { sequence } : {}),
            ...(sentAtMs !== undefined ? { sentAtMs } : {}),
            close: () => {
              try {
                videoFrame.close();
              } catch {
                // Ignore double-close.
              }
            },
          });
        },
        error: (err) => {
          this.awaitingKeyframe = true;
          this.reportError(err);
        },
      });

      const config: VideoDecoderConfig = {
        codec: codecString,
        optimizeForLatency: true,
        ...(codedWidth !== undefined && codedWidth > 0 ? { codedWidth } : {}),
        ...(codedHeight !== undefined && codedHeight > 0 ? { codedHeight } : {}),
      };
      decoder.configure(config);
      this.videoDecoder = decoder;
    } catch (err) {
      this.videoDecoder = null;
      this.reportError(err);
    }
  }

  private closeVideoDecoder(): void {
    const decoder = this.videoDecoder;
    this.videoDecoder = null;
    this.activeVideoCodec = null;
    if (decoder !== null && decoder.state !== "closed") {
      try {
        decoder.close();
      } catch {
        // Ignore close errors during teardown.
      }
    }
  }

  private reportError(err: unknown): void {
    if (!this.onError) return;
    this.onError(err instanceof Error ? err : new Error(String(err)));
  }
}

export function createComputerSpaceFrameDecoder(
  options: ComputerSpaceFrameDecoderOptions,
): ComputerSpaceFrameDecoder {
  return new ComputerSpaceFrameDecoder(options);
}

/**
 * Decodes a single wire frame. Image and raw-RGBA frames resolve directly to a decoded frame;
 * video-chunk frames delegate to a persistent `ComputerSpaceFrameDecoder` when provided.
 */
export async function decodeFrame(
  wireFrame: ComputerSpaceWireFrame,
  decoder?: ComputerSpaceFrameDecoder,
): Promise<ComputerSpaceDecodedFrame | null> {
  if (wireFrame.kind === "raw-rgba") {
    return decodeRawRgbaFrame(wireFrame);
  }
  if (wireFrame.kind === "image") {
    return decodeImageFrame(wireFrame);
  }
  if (decoder) {
    decoder.decode(wireFrame);
    return null;
  }
  if (!wireFrame.keyframe) {
    return null;
  }
  return new Promise<ComputerSpaceDecodedFrame | null>((resolve, reject) => {
    let settled = false;
    const oneshot = new ComputerSpaceFrameDecoder({
      onFrame: (decoded) => {
        if (settled) {
          decoded.close?.();
          return;
        }
        settled = true;
        oneshot.close();
        resolve(decoded);
      },
      onError: (err) => {
        if (settled) return;
        settled = true;
        oneshot.close();
        reject(err);
      },
    });
    oneshot.decode(wireFrame);
  });
}

/**
 * Serializes a normalized input event for transmission over the Computer Space WebSocket.
 * Kept as a single isolated hook so Lane 3 can adapt wire input encoding in one place.
 */
export function serializeInputEvent(event: unknown): string {
  return JSON.stringify(event);
}
