import { initializeLogger, llm, stt, tts } from "@livekit/agents";
import { AudioFrame } from "@livekit/rtc-node";
import { ProviderInstanceId } from "@t3tools/contracts";
import { FixtureT3ThreadClient } from "./t3Client.ts";
import { T3ThreadLLM } from "./t3Llm.ts";
import { expect, it, vi } from "vite-plus/test";
import {
  CHIRP_VOICE,
  ChirpTTS,
  GeminiTranscribeSTT,
  geminiSpeechKey,
  googleSpeechCredentials,
  streamChirp,
  streamTranscription,
  type ChirpSocket,
  type OpenTranscription,
} from "./googleSpeech.ts";

it("accepts only the explicit Gemini and Cloud bindings", () => {
  expect(() =>
    googleSpeechCredentials({
      GOOGLE_API_KEY: "AIza" + "a".repeat(35),
      GOOGLE_APPLICATION_CREDENTIALS: "/fixture/path",
    }),
  ).toThrow();
  expect(() =>
    googleSpeechCredentials({
      T3_GOOGLE_SPEECH_API_KEY: "placeholder",
      T3_GOOGLE_SPEECH_ADC_PATH: "/fixture/path",
    }),
  ).toThrow();
  const aizaKey = "AIza" + "a".repeat(35);
  const aqKey = "AQ.Ab8RN6" + "b".repeat(44);
  expect(geminiSpeechKey({ T3_GOOGLE_SPEECH_API_KEY: aizaKey })).toBe(aizaKey);
  expect(geminiSpeechKey({ T3_GOOGLE_SPEECH_API_KEY: aqKey })).toBe(aqKey);
});

it("accepts only input transcripts and disconnects when the transcription socket tries to answer", async () => {
  const close = vi.fn();
  const observed = vi.fn();
  const promise = streamTranscription(
    async (handlers: Parameters<OpenTranscription>[0]) => {
      handlers.onmessage({ serverContent: { interimInputTranscription: { text: "hello" } } });
      handlers.onmessage({ serverContent: { inputTranscription: { text: "hello T3" } } });
      handlers.onmessage({
        serverContent: { modelTurn: { parts: [{ text: "alternate answer" }] } },
      });
      handlers.onmessage({ serverContent: { inputTranscription: { text: "stale transcript" } } });
      return { sendRealtimeInput: vi.fn(), close };
    },
    (async function* () {})(),
    new AbortController().signal,
    observed,
  );
  await expect(promise).rejects.toThrow("Gemini transcription stream failed");
  expect(observed.mock.calls.map(([event]) => event.type)).toEqual([
    stt.SpeechEventType.START_OF_SPEECH,
    stt.SpeechEventType.INTERIM_TRANSCRIPT,
    stt.SpeechEventType.FINAL_TRANSCRIPT,
    stt.SpeechEventType.END_OF_SPEECH,
  ]);
  expect(observed.mock.calls[2]?.[0].alternatives[0].text).toBe("hello T3");
  expect(close).toHaveBeenCalledOnce();
});

it("reconnects GeminiTranscribeSTT transparently after a transient WebSocket close instead of terminating the session", async () => {
  initializeLogger({ pretty: false, level: "error" });
  let attempts = 0;
  const secondOpened = Promise.withResolvers<void>();
  const open: OpenTranscription = async (handlers) => {
    attempts += 1;
    if (attempts === 1) {
      queueMicrotask(() => handlers.onclose());
      return { sendRealtimeInput: vi.fn(), close: vi.fn() };
    }
    secondOpened.resolve();
    return {
      sendRealtimeInput(request) {
        if (request.audio) {
          handlers.onmessage({
            serverContent: { inputTranscription: { text: "PulsePoll recovered" } },
          });
        }
      },
      close: vi.fn(),
    };
  };

  const sttInstance = new GeminiTranscribeSTT(open);
  const unrecoverableErrors: unknown[] = [];
  sttInstance.on("error", (event) => {
    if (!event.recoverable) unrecoverableErrors.push(event);
  });

  const stream = sttInstance.stream();
  const transcripts: string[] = [];
  const reader = (async () => {
    for await (const event of stream) {
      if (event.type === stt.SpeechEventType.FINAL_TRANSCRIPT) {
        transcripts.push(event.alternatives?.[0]?.text ?? "");
        break;
      }
    }
  })();

  await secondOpened.promise;
  const frame = new AudioFrame(new Int16Array(1600), 16000, 1, 1600);
  // Push two frames: the first drains any exited send loop from attempt 1, the second reaches attempt 2.
  stream.pushFrame(frame);
  stream.pushFrame(frame);
  stream.endInput();
  await reader;
  await stream.close();

  expect(attempts).toBeGreaterThanOrEqual(2);
  expect(unrecoverableErrors).toEqual([]);
  expect(transcripts).toEqual(["PulsePoll recovered"]);
});

it("writes exact chunks to one Chirp stream and drops frames arriving after interruption", async () => {
  const abort = new AbortController();
  const inputDone = Promise.withResolvers<void>();
  const close = vi.fn(async () => {});
  const write = vi.fn<ChirpSocket["write"]>((_request, ack) => ack());
  const cancel = vi.fn();
  const socket: ChirpSocket = {
    write,
    cancel,
    end: () => inputDone.resolve(),
    async *[Symbol.asyncIterator]() {
      await inputDone.promise;
      yield { audioContent: Uint8Array.of(1) };
      yield { audioContent: Uint8Array.of(0, 2, 0) };
      yield { audioContent: Uint8Array.of(3, 0) };
    },
  };
  const output = vi.fn(() => abort.abort());
  await streamChirp(
    () => ({ socket, close }),
    (async function* () {
      yield "The build ";
      yield "passed.";
    })(),
    abort.signal,
    output,
  );
  expect(write.mock.calls.map(([request]) => request)).toEqual([
    {
      streamingConfig: {
        voice: { name: CHIRP_VOICE, languageCode: "en-US" },
        streamingAudioConfig: { audioEncoding: "PCM", sampleRateHertz: 24000 },
      },
    },
    { input: { text: "The build " } },
    { input: { text: "passed." } },
  ]);
  expect(output).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ sampleRate: 24000, data: Int16Array.of(1, 2) }),
  );
  expect(cancel).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("sends 16 kHz mono PCM and delivers only finalized transcript text for a synthetic utterance", async () => {
  const input = new Int16Array(1600);
  input[0] = -256;
  const transcripts: string[] = [];
  const send = vi.fn();
  await streamTranscription(
    async (handlers) => ({
      sendRealtimeInput(request) {
        send(request);
        if (request.audio)
          handlers.onmessage({
            serverContent: { inputTranscription: { text: "Check the build." } },
          });
      },
      close() {},
    }),
    (async function* () {
      yield input;
    })(),
    new AbortController().signal,
    (event) => {
      if (event.type === stt.SpeechEventType.FINAL_TRANSCRIPT) {
        transcripts.push(event.alternatives?.[0]?.text ?? "");
      }
    },
  );
  expect(send.mock.calls[0]?.[0]?.audio.mimeType).toBe("audio/pcm;rate=16000");
  expect(Buffer.from(send.mock.calls[0]?.[0]?.audio.data, "base64").readInt16LE()).toBe(-256);
  expect(send.mock.calls[1]?.[0]).toEqual({ audioStreamEnd: true });
  expect(transcripts).toEqual(["Check the build."]);
});

it("never opens Cloud synthesis without authorized T3 text", async () => {
  const open = vi.fn(() => {
    throw new Error("Cloud synthesis was opened");
  });
  await streamChirp(open, (async function* () {})(), new AbortController().signal, vi.fn());
  expect(open).not.toHaveBeenCalled();
});

it("routes a synthetic Google transcript through one selected T3 run into one ordered Chirp stream", async () => {
  initializeLogger({ pretty: false, level: "error" });
  const text = Promise.withResolvers<string>();
  await streamTranscription(
    async (handlers) => ({
      sendRealtimeInput(input) {
        if (input.audio)
          handlers.onmessage({
            serverContent: { inputTranscription: { text: "Check the build." } },
          });
      },
      close() {},
    }),
    (async function* () {
      yield new Int16Array(1600);
    })(),
    new AbortController().signal,
    (event) => {
      if (event.type === stt.SpeechEventType.FINAL_TRANSCRIPT)
        text.resolve(event.alternatives![0]!.text);
    },
  );

  const model = { instanceId: ProviderInstanceId.make("selected-t3"), model: "selected-model" };
  const chunks = ["The build ", "passed."];
  const client = new FixtureT3ThreadClient({
    authorizedThreadIds: new Set(["fixture-thread"]),
    threadModelSelection: model,
    replyBuilder: () => ({ chunks, chunkDelayMs: 0 }),
  });
  const agent = new T3ThreadLLM({ client, threadId: "fixture-thread", noRetry: true });
  const context = llm.ChatContext.empty();
  context.addMessage({ role: "user", content: await text.promise });

  const end = Promise.withResolvers<void>();
  const write = vi.fn<ChirpSocket["write"]>((_request, ack) => ack());
  const open = vi.fn(() => ({
    socket: {
      write,
      cancel() {},
      end: () => end.resolve(),
      async *[Symbol.asyncIterator]() {
        await end.promise;
        yield { audioContent: Uint8Array.of(7, 0) };
      },
    } satisfies ChirpSocket,
    close: async () => {},
  }));
  const synthesis = new ChirpTTS(open).stream();
  const run = agent.chat({ chatCtx: context });
  const pump = (async () => {
    try {
      for await (const chunk of run) {
        if (chunk.delta?.content) synthesis.pushText(chunk.delta.content);
      }
      synthesis.endInput();
    } catch (error) {
      synthesis.close();
      throw error;
    }
  })();
  const pcm: number[] = [];
  try {
    for await (const packet of synthesis) {
      if (packet === tts.SynthesizeStream.END_OF_STREAM) break;
      pcm.push(...packet.frame.data);
    }
    await pump;
    expect(client.submittedTurns).toHaveLength(1);
    expect(agent.seenRunIds).toEqual([client.submittedTurns[0]!.runId]);
    expect(agent.model).toBe(model.model);
    expect(open).toHaveBeenCalledOnce();
    expect(write.mock.calls.slice(1).map(([request]) => request)).toEqual(
      chunks.map((text) => ({ input: { text } })),
    );
    expect(pcm).toEqual([7]);
  } finally {
    synthesis.close();
    await run.close();
    await client.close();
    await agent.aclose();
  }
});
