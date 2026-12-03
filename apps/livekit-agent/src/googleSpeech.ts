import * as NodeCrypto from "node:crypto";
import { TextToSpeechClient } from "@google-cloud/text-to-speech";
import { GoogleGenAI, Modality, type LiveServerMessage } from "@google/genai";
import {
  APIConnectionError,
  stt,
  tts,
  type AudioBuffer,
  type APIConnectOptions,
} from "@livekit/agents";
import { AudioFrame } from "@livekit/rtc-node";
import { isValidGeminiLiveApiKey } from "@t3tools/contracts";
import { registerRedactedSecret } from "./diagnostics.ts";

export const TRANSCRIBE_MODEL = "gemini-3.5-transcribe-live";
export const CHIRP_VOICE = "en-US-Chirp3-HD-Charon";
const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;
const NO_RETRY = { maxRetry: 0, retryIntervalMs: 0, timeoutMs: 15_000 };
const STT_STREAM_RETRY = { maxRetry: 5, retryIntervalMs: 250, timeoutMs: 15_000 };

export function validateGeminiSpeechKey(raw: string | undefined): string {
  const geminiKey = raw?.trim() ?? "";
  if (!isValidGeminiLiveApiKey(geminiKey)) {
    throw new Error("Google speech requires the approved Gemini key.");
  }
  registerRedactedSecret(geminiKey);
  return geminiKey;
}

export function geminiSpeechKey(env: NodeJS.ProcessEnv) {
  return validateGeminiSpeechKey(env.T3_GOOGLE_SPEECH_API_KEY);
}

export function googleSpeechCredentials(env: NodeJS.ProcessEnv) {
  const geminiKey = geminiSpeechKey(env);
  const adcPath = env.T3_GOOGLE_SPEECH_ADC_PATH?.trim() ?? "";
  if (!adcPath.startsWith("/"))
    throw new Error("Split Google speech requires an explicit Cloud TTS ADC path.");
  return { geminiKey, adcPath };
}

export type TranscriptionSocket = {
  sendRealtimeInput(input: {
    audio?: { data: string; mimeType: string };
    audioStreamEnd?: boolean;
  }): void;
  close(): void;
};
export type OpenTranscription = (handlers: {
  onmessage(message: Pick<LiveServerMessage, "toolCall" | "serverContent">): void;
  onerror(): void;
  onclose(): void;
}) => Promise<TranscriptionSocket>;

export async function streamTranscription(
  open: OpenTranscription,
  frames: AsyncIterable<Int16Array | null>,
  signal: AbortSignal,
  output: (event: stt.SpeechEvent) => void,
) {
  signal.throwIfAborted();
  const disconnected = Promise.withResolvers<void>();
  let closing = false;
  let speaking = false;
  let invalidOutput = false;
  const socket = await open({
    onmessage(message) {
      if (closing || signal.aborted) return;
      if (
        message.toolCall ||
        message.serverContent?.modelTurn ||
        message.serverContent?.outputTranscription
      ) {
        invalidOutput = true;
        closing = true;
        disconnected.resolve();
        return;
      }
      const final = message.serverContent?.inputTranscription?.text?.trim();
      const interim = message.serverContent?.interimInputTranscription?.text?.trim();
      if (!interim && !final) return;
      if (!speaking) {
        output({ type: stt.SpeechEventType.START_OF_SPEECH });
        speaking = true;
      }
      output({
        type: final ? stt.SpeechEventType.FINAL_TRANSCRIPT : stt.SpeechEventType.INTERIM_TRANSCRIPT,
        alternatives: [
          {
            text: final ?? interim ?? "",
            language: "en" as stt.SpeechData["language"],
            startTime: 0,
            endTime: 0,
            confidence: 0,
          },
        ],
      });
      if (final) {
        output({ type: stt.SpeechEventType.END_OF_SPEECH });
        speaking = false;
      }
    },
    onerror: () => disconnected.resolve(),
    onclose: () => disconnected.resolve(),
  });
  const close = () => disconnected.resolve();
  signal.addEventListener("abort", close, { once: true });
  try {
    if (signal.aborted) return;
    const send = async () => {
      let buffered: Buffer[] = [];
      let size = 0;
      const flush = () => {
        if (!size) return;
        socket.sendRealtimeInput({
          audio: {
            data: Buffer.concat(buffered, size).toString("base64"),
            mimeType: "audio/pcm;rate=16000",
          },
        });
        buffered = [];
        size = 0;
      };
      for await (const frame of frames) {
        if (signal.aborted || closing) return;
        if (frame === null) {
          flush();
          socket.sendRealtimeInput({ audioStreamEnd: true });
          continue;
        }
        const pcm = Buffer.from(new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength));
        buffered.push(pcm);
        size += pcm.byteLength;
        if (size >= 3200) flush();
      }
      if (!closing && !signal.aborted) {
        flush();
        socket.sendRealtimeInput({ audioStreamEnd: true });
      }
    };
    await Promise.race([
      send(),
      disconnected.promise.then(() => {
        if (!signal.aborted) throw new Error("Gemini transcription stream closed.");
      }),
    ]);
    if (invalidOutput) {
      throw new APIConnectionError({
        message: "Gemini transcription stream failed.",
        options: { retryable: false },
      });
    }
  } catch (error) {
    if (!signal.aborted) {
      if (error instanceof APIConnectionError) throw error;
      throw new APIConnectionError({
        message: "Gemini transcription stream failed.",
        options: { retryable: !invalidOutput },
      });
    }
  } finally {
    if (speaking && !signal.aborted) {
      output({ type: stt.SpeechEventType.END_OF_SPEECH });
      speaking = false;
    }
    closing = true;
    signal.removeEventListener("abort", close);
    socket.close();
  }
}

export class GeminiTranscribeSTT extends stt.STT {
  override label = "google.transcribe-live";
  override get model() {
    return TRANSCRIBE_MODEL;
  }
  override get provider() {
    return "google";
  }
  private readonly open: OpenTranscription;
  constructor(open: OpenTranscription) {
    super({ streaming: true, interimResults: true, manualFlush: false });
    this.open = open;
  }
  protected override async _recognize(_frame: AudioBuffer): Promise<stt.SpeechEvent> {
    throw new Error("Gemini Transcribe Live requires streaming audio.");
  }
  override stream() {
    return new GeminiSpeechStream(this, this.open);
  }
}

class GeminiSpeechStream extends stt.SpeechStream {
  override label = "google.transcribe-live.stream";
  private readonly open: OpenTranscription;
  constructor(owner: GeminiTranscribeSTT, open: OpenTranscription) {
    super(owner, INPUT_RATE, STT_STREAM_RETRY);
    this.open = open;
  }
  protected override async run() {
    const input = this.input;
    const frames = async function* () {
      for await (const frame of input)
        yield frame === GeminiSpeechStream.FLUSH_SENTINEL ? null : frame.data;
    };
    await streamTranscription(this.open, frames(), this.abortSignal, (event) =>
      this.queue.put(event),
    );
  }
}

type ChirpRequest =
  | {
      streamingConfig: {
        voice: { name: string; languageCode: string };
        streamingAudioConfig: { audioEncoding: "PCM"; sampleRateHertz: number };
      };
    }
  | { input: { text: string } };

export type ChirpSocket = AsyncIterable<{ audioContent?: Uint8Array | string | null }> & {
  write(request: ChirpRequest, callback: (error?: Error | null) => void): unknown;
  end(): unknown;
  cancel(): void;
};
export type OpenChirp = () => { socket: ChirpSocket; close(): Promise<void> };

export async function streamChirp(
  open: OpenChirp,
  text: AsyncIterable<string>,
  signal: AbortSignal,
  output: (frame: AudioFrame) => void,
) {
  signal.throwIfAborted();
  const chunks = text[Symbol.asyncIterator]();
  const first = await chunks.next();
  if (first.done || signal.aborted) {
    await chunks.return?.();
    return;
  }
  const { socket, close } = open();
  const cancelled = Promise.withResolvers<void>();
  const stop = () => {
    cancelled.resolve();
    socket.cancel();
  };
  signal.addEventListener("abort", stop, { once: true });
  const write = (request: ChirpRequest) =>
    new Promise<void>((resolve, reject) =>
      socket.write(request, (error) => (error ? reject(error) : resolve())),
    );
  try {
    const send = async () => {
      await write({
        streamingConfig: {
          voice: { name: CHIRP_VOICE, languageCode: "en-US" },
          streamingAudioConfig: { audioEncoding: "PCM", sampleRateHertz: OUTPUT_RATE },
        },
      });
      for (
        let chunk: IteratorResult<string> = first;
        !chunk.done && !signal.aborted;
        chunk = await chunks.next()
      ) {
        if (chunk.value) await write({ input: { text: chunk.value } });
      }
      if (!signal.aborted) socket.end();
    };
    const receive = async () => {
      let tail = Buffer.alloc(0);
      for await (const response of socket) {
        if (signal.aborted) return;
        if (!response.audioContent) continue;
        const pcm = Buffer.concat([
          tail,
          typeof response.audioContent === "string"
            ? Buffer.from(response.audioContent, "base64")
            : Buffer.from(response.audioContent),
        ]);
        const even = pcm.length - (pcm.length % 2);
        tail = pcm.subarray(even);
        for (let offset = 0; offset < even && !signal.aborted; offset += 960) {
          const bytes = pcm.subarray(offset, Math.min(offset + 960, even));
          const samples = new Int16Array(bytes.length / 2);
          for (let index = 0; index < samples.length; index++)
            samples[index] = bytes.readInt16LE(index * 2);
          output(new AudioFrame(samples, OUTPUT_RATE, 1, samples.length));
        }
      }
      if (tail.length && !signal.aborted) throw new Error("Incomplete PCM sample.");
    };
    await Promise.race([Promise.all([send(), receive()]), cancelled.promise]);
  } catch {
    if (!signal.aborted) throw new Error("Cloud TTS stream failed.");
  } finally {
    signal.removeEventListener("abort", stop);
    if (!signal.aborted) socket.cancel();
    await close().catch(() => undefined);
  }
}

export class ChirpTTS extends tts.TTS {
  override label = "google.chirp3-hd";
  override get model() {
    return CHIRP_VOICE;
  }
  override get provider() {
    return "google-cloud";
  }
  readonly open: OpenChirp;
  constructor(open: OpenChirp) {
    super(OUTPUT_RATE, 1, { streaming: true, alignedTranscript: false });
    this.open = open;
  }
  override synthesize(text: string, _options?: APIConnectOptions, signal?: AbortSignal) {
    return new ChirpChunkedStream(this, text, signal);
  }
  override stream() {
    return new ChirpSynthesizeStream(this);
  }
}

class ChirpChunkedStream extends tts.ChunkedStream {
  override label = "google.chirp3-hd.chunked";
  private readonly owner: ChirpTTS;
  constructor(owner: ChirpTTS, text: string, signal?: AbortSignal) {
    super(text, owner, NO_RETRY, signal);
    this.owner = owner;
  }
  protected override async run() {
    const requestId = NodeCrypto.randomUUID();
    const text = this.inputText;
    await streamChirp(
      this.owner.open,
      (async function* () {
        yield text;
      })(),
      this.abortSignal,
      (frame) => this.queue.put({ frame, requestId, segmentId: requestId, final: false }),
    );
  }
}

class ChirpSynthesizeStream extends tts.SynthesizeStream {
  override label = "google.chirp3-hd.stream";
  private readonly owner: ChirpTTS;
  constructor(owner: ChirpTTS) {
    super(owner, NO_RETRY);
    this.owner = owner;
  }
  protected override async run() {
    const requestId = NodeCrypto.randomUUID();
    const input = this.input;
    const text = async function* () {
      for await (const item of input) if (item !== ChirpSynthesizeStream.FLUSH_SENTINEL) yield item;
    };
    this.markStarted();
    await streamChirp(this.owner.open, text(), this.abortSignal, (frame) =>
      this.queue.put({ frame, requestId, segmentId: requestId, final: false }),
    );
    if (!this.abortSignal.aborted) this.queue.put(tts.SynthesizeStream.END_OF_STREAM);
  }
}

export function createGeminiTranscription(geminiKey: string) {
  return new GeminiTranscribeSTT((callbacks) =>
    new GoogleGenAI({
      apiKey: geminiKey,
      vertexai: false,
      httpOptions: { apiVersion: "v1beta" },
    }).live
      .connect({
        model: TRANSCRIBE_MODEL,
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: { languageCodes: ["en-US"] },
        },
        callbacks,
      })
      .catch(() => {
        throw new APIConnectionError({
          message: "Gemini transcription connection failed.",
          options: { retryable: true },
        });
      }),
  );
}

export function createGoogleSpeech(env: NodeJS.ProcessEnv = process.env) {
  const { geminiKey, adcPath } = googleSpeechCredentials(env);
  return {
    stt: createGeminiTranscription(geminiKey),
    tts: new ChirpTTS(() => {
      const client = new TextToSpeechClient({
        keyFilename: adcPath,
        apiEndpoint: "texttospeech.googleapis.com",
        fallback: false,
      });
      return {
        socket: client.streamingSynthesize({ timeout: 120_000 }),
        close: () => client.close(),
      };
    }),
  };
}
