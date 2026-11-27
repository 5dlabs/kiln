import {
  VOICE_REALTIME_SAMPLE_RATE,
  type VoiceRealtimeErrorCategory,
  type VoiceRealtimeProviderEvent,
} from "@t3tools/contracts";

// The room worker uses the same client secret as direct Realtime. The grant is minted by T3.
const ENDPOINT = "wss://api.elevenlabs.io/v1/convai/realtime";
export const elevenRoomSampleRate = VOICE_REALTIME_SAMPLE_RATE;
const MAX_BUFFERED_BYTES = 96_000;
const MAX_EVENT_BYTES = 512_000;

const AUDIO_EVENTS = new Set(["response.audio.delta", "response.output_audio.delta"]);
const TRANSCRIPT_DELTA_EVENTS = new Set([
  "response.audio_transcript.delta",
  "response.output_audio_transcript.delta",
]);
const LIFECYCLE_EVENTS = new Set([
  "session.created",
  "input_audio_buffer.speech_started",
  "input_audio_buffer.speech_stopped",
  "input_audio_buffer.committed",
  "conversation.item.input_audio_transcription.failed",
  "conversation.item.input_audio_transcription.completed",
  "response.created",
  "response.output_item.added",
  "response.audio_transcript.delta",
  "response.output_audio_transcript.delta",
  "response.audio_transcript.done",
  "response.output_audio_transcript.done",
  "response.done",
]);
const BASE64_PATTERN = /^[a-zA-Z0-9+/]+={0,2}$/;

export type ElevenRoomUpstreamEndCause =
  | "provider-idle-timeout"
  | "provider-error"
  | "provider-close"
  | "invalid-event"
  | "input-backpressure";

const PROVIDER_ERROR_CODE_PATTERN = /^[a-z0-9_.-]{1,64}$/;

const RECOVERABLE_MID_SESSION_CODES = new Set([
  "response_cancel_not_active",
  "conversation_already_has_active_response",
  "item_truncate_failed",
  "invalid_audio_end_ms",
  "audio_end_ms_out_of_bounds",
]);

function sanitizeProviderErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const rawCode =
    "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.trim().toLowerCase()
      : "";
  if (PROVIDER_ERROR_CODE_PATTERN.test(rawCode)) return rawCode;
  const rawType =
    "type" in error && typeof (error as { type?: unknown }).type === "string"
      ? (error as { type: string }).type.trim().toLowerCase()
      : "";
  if (PROVIDER_ERROR_CODE_PATTERN.test(rawType)) return rawType;
  return undefined;
}

function classifyElevenRealtimeError(
  error: unknown,
  options?: { readonly sessionCreated?: boolean },
): {
  readonly cause: ElevenRoomUpstreamEndCause;
  readonly category: VoiceRealtimeErrorCategory;
  readonly providerCode?: string;
  readonly recoverable: boolean;
} {
  const sessionCreated = options?.sessionCreated === true;
  const providerCode = sanitizeProviderErrorCode(error);
  if (typeof error !== "object" || error === null) {
    return {
      cause: "provider-error",
      category: "provider-rejected",
      recoverable: false,
    };
  }
  const code =
    "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.trim().toLowerCase()
      : "";
  const type =
    "type" in error && typeof (error as { type?: unknown }).type === "string"
      ? (error as { type: string }).type.trim().toLowerCase()
      : "";
  if (code === "session_idle_timeout") {
    return {
      cause: "provider-idle-timeout",
      category: "session-idle-timeout",
      ...(providerCode ? { providerCode } : {}),
      recoverable: false,
    };
  }
  if (
    sessionCreated &&
    (RECOVERABLE_MID_SESSION_CODES.has(code) ||
      code.includes("cancel_not_active") ||
      code.includes("already_has_active_response") ||
      code.includes("truncate"))
  ) {
    return {
      cause: "provider-error",
      category: "provider-rejected",
      ...(providerCode ? { providerCode } : {}),
      recoverable: true,
    };
  }
  if (code.includes("quota") || code.includes("insufficient_quota")) {
    return {
      cause: "provider-error",
      category: "quota-exceeded",
      ...(providerCode ? { providerCode } : {}),
      recoverable: false,
    };
  }
  if (code.includes("rate_limit") || type.includes("rate_limit")) {
    return {
      cause: "provider-error",
      category: "rate-limit",
      ...(providerCode ? { providerCode } : {}),
      recoverable: false,
    };
  }
  if (code.includes("auth") || code.includes("unauthorized") || code.includes("invalid_api_key")) {
    return {
      cause: "provider-error",
      category: "rejected-key",
      ...(providerCode ? { providerCode } : {}),
      recoverable: false,
    };
  }
  if (code.includes("audio") || code.includes("pcm") || code.includes("sample_rate")) {
    return {
      cause: "provider-error",
      category: "invalid-audio-format",
      ...(providerCode ? { providerCode } : {}),
      recoverable: false,
    };
  }
  if (
    code.includes("config") ||
    code.includes("voice") ||
    code.includes("model") ||
    (!sessionCreated && (code.includes("session") || type === "invalid_request_error"))
  ) {
    return {
      cause: "provider-error",
      category: "invalid-session-config",
      ...(providerCode ? { providerCode } : {}),
      recoverable: false,
    };
  }
  return {
    cause: "provider-error",
    category: "provider-rejected",
    ...(providerCode ? { providerCode } : {}),
    recoverable: false,
  };
}

function sanitizeProviderEvent(
  event: Record<string, unknown>,
  includeDelta: boolean,
): VoiceRealtimeProviderEvent {
  const sanitized: {
    type: string;
    event_id?: string;
    response_id?: string;
    response?: {
      id?: string;
      status?: string;
      metadata?: { t3?: string; t3ResultId?: string } | null;
    };
    item_id?: string;
    item?: { id?: string };
    content_index?: number;
    delta?: string;
    transcript?: string;
  } = {
    type: event.type as string,
  };
  if (typeof event.event_id === "string") sanitized.event_id = event.event_id;
  if (typeof event.response_id === "string") sanitized.response_id = event.response_id;
  if (typeof event.item_id === "string") sanitized.item_id = event.item_id;
  if (typeof event.content_index === "number" && Number.isFinite(event.content_index)) {
    sanitized.content_index = event.content_index;
  }
  if (includeDelta && typeof event.delta === "string") sanitized.delta = event.delta;
  if (typeof event.transcript === "string") sanitized.transcript = event.transcript;

  if (typeof event.item === "object" && event.item !== null) {
    const item = event.item as { id?: unknown };
    if (typeof item.id === "string") sanitized.item = { id: item.id };
  }

  if (typeof event.response === "object" && event.response !== null) {
    const raw = event.response as { id?: unknown; status?: unknown; metadata?: unknown };
    const response: {
      id?: string;
      status?: string;
      metadata?: { t3?: string; t3ResultId?: string } | null;
    } = {};
    if (typeof raw.id === "string") response.id = raw.id;
    if (typeof raw.status === "string") response.status = raw.status;
    if (raw.metadata === null) {
      response.metadata = null;
    } else if (typeof raw.metadata === "object" && raw.metadata !== null) {
      const rawMeta = raw.metadata as { t3?: unknown; t3ResultId?: unknown };
      const metadata: { t3?: string; t3ResultId?: string } = {};
      if (typeof rawMeta.t3 === "string") metadata.t3 = rawMeta.t3;
      if (typeof rawMeta.t3ResultId === "string") metadata.t3ResultId = rawMeta.t3ResultId;
      response.metadata = metadata;
    }
    sanitized.response = response;
  }

  return sanitized;
}

export interface ElevenRoomUpstream {
  readonly feed: (samples: Int16Array) => boolean;
  readonly send: (command: object) => boolean;
  readonly stop: () => void;
}

export function openElevenRoomUpstream(input: {
  readonly clientSecret: string;
  readonly signal: AbortSignal;
  readonly onEvent: (event: VoiceRealtimeProviderEvent) => void;
  readonly onAudio: (samples: Int16Array, event: VoiceRealtimeProviderEvent) => void;
  readonly onRecoverableError?: (details: {
    readonly category: VoiceRealtimeErrorCategory;
    readonly providerCode?: string;
  }) => void;
  readonly onEnd: (
    cause: ElevenRoomUpstreamEndCause,
    category?: VoiceRealtimeErrorCategory,
    providerCode?: string,
  ) => void;
  readonly createSocket?: (url: string, protocols: string[]) => WebSocket;
}): ElevenRoomUpstream {
  input.signal.throwIfAborted();
  const createSocket = input.createSocket ?? ((url, protocols) => new WebSocket(url, protocols));
  const socket = createSocket(ENDPOINT, [
    "realtime",
    `openai-insecure-api-key.${input.clientSecret}`,
  ]);
  let ended = false;
  let accepted = false;

  const stop = () => {
    if (ended) return;
    ended = true;
    input.signal.removeEventListener("abort", stop);
    socket.close();
  };

  const fail = (
    cause: ElevenRoomUpstreamEndCause,
    category?: VoiceRealtimeErrorCategory,
    providerCode?: string,
  ) => {
    if (ended) return;
    stop();
    if (providerCode !== undefined) {
      input.onEnd(cause, category, providerCode);
    } else {
      input.onEnd(cause, category);
    }
  };

  input.signal.addEventListener("abort", stop, { once: true });
  socket.onclose = () => fail("provider-close", "provider-unavailable");
  socket.onerror = () => fail("provider-error", "provider-unavailable");
  socket.onmessage = ({ data }) => {
    if (ended) return;
    if (typeof data !== "string" || data.length > MAX_EVENT_BYTES)
      return fail("invalid-event", "invalid-event");
    try {
      const value: unknown = JSON.parse(data);
      if (typeof value !== "object" || value === null || !("type" in value))
        return fail("invalid-event", "invalid-event");
      const event = value as Record<string, unknown>;
      const { type } = event;
      if (typeof type !== "string") return fail("invalid-event", "invalid-event");
      if (type === "error") {
        const classified = classifyElevenRealtimeError(event.error, { sessionCreated: accepted });
        if (classified.recoverable) {
          input.onRecoverableError?.({
            category: classified.category,
            ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
          });
          return;
        }
        return fail(classified.cause, classified.category, classified.providerCode);
      }
      if (type === "session.created") {
        if (accepted) return;
        accepted = true;
      }
      if (!accepted) return;
      if (AUDIO_EVENTS.has(type)) {
        const { delta } = event;
        if (typeof delta !== "string" || delta.length % 4 !== 0 || !BASE64_PATTERN.test(delta))
          return fail("invalid-event");
        const bytes = Buffer.from(delta, "base64");
        if (bytes.length === 0 || bytes.length % 2 !== 0) return fail("invalid-event");
        // Fresh Int16Array guarantees byteOffset === 0 && byteLength === buffer.byteLength for AudioFrame.
        const samples = new Int16Array(bytes.length / 2);
        for (let i = 0; i < samples.length; i++) samples[i] = bytes.readInt16LE(i * 2);
        input.onAudio(samples, sanitizeProviderEvent(event, false));
      } else if (LIFECYCLE_EVENTS.has(type)) {
        input.onEvent(sanitizeProviderEvent(event, TRANSCRIPT_DELTA_EVENTS.has(type)));
      }
    } catch {
      fail("invalid-event");
    }
  };

  const send = (command: object) => {
    if (ended || !accepted || socket.readyState !== 1) return false;
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      fail("input-backpressure");
      return false;
    }
    try {
      socket.send(JSON.stringify(command));
      return true;
    } catch {
      fail("provider-error");
      return false;
    }
  };

  return {
    feed(samples: Int16Array) {
      if (!samples.length || samples.length > elevenRoomSampleRate) return false;
      const bytes = Buffer.alloc(samples.length * 2);
      for (let i = 0; i < samples.length; i++) bytes.writeInt16LE(samples[i]!, i * 2);
      return send({ type: "input_audio_buffer.append", audio: bytes.toString("base64") });
    },
    send,
    stop,
  };
}
