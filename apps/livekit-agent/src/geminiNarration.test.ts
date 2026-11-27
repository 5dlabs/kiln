import { initializeLogger, llm, tts } from "@livekit/agents";
import { ProviderInstanceId } from "@t3tools/contracts";
import { it, expect, vi } from "vite-plus/test";
import { loadGeminiAcknowledgment } from "./geminiAcknowledgment.ts";
import { GeminiNarrationTTS, generateAcknowledgment, narrateT3Result } from "./geminiNarration.ts";
import { T3ThreadLLM } from "./t3Llm.ts";
import type { T3ThreadClient, T3TurnResult } from "./t3ThreadClientTypes.ts";

const audio = (sample: number) => ({
  serverContent: {
    modelTurn: {
      parts: [
        {
          inlineData: {
            mimeType: "audio/pcm;rate=24000",
            data: Buffer.from([sample, 0]).toString("base64"),
          },
        },
      ],
    },
  },
});

it("requires a vetted acknowledgment recording", () => {
  expect(() => loadGeminiAcknowledgment({})).toThrow("approved acknowledgment");
});

it.each(["bound-run", "wrong-run"])(
  "acknowledges before completion and fences a %s result",
  async (completedRunId) => {
    initializeLogger({ pretty: false, level: "error" });
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "selected" };
    const pending = Promise.withResolvers<T3TurnResult>();
    const submit = vi.fn<T3ThreadClient["submitTurn"]>((input) => {
      input.onAccepted?.();
      input.onAccepted?.();
      input.onRunCreated?.({
        runId: "bound-run",
        messageId: "user-message",
        modelSelection,
        status: "running",
      });
      input.onDelta?.({
        text: "Premature result.",
        runId: "wrong-run",
        assistantMessageId: "wrong",
        streaming: true,
      });
      return pending.promise;
    });
    const agent = new T3ThreadLLM({
      client: {
        submitTurn: submit,
        verifyThreadAccess: () => Promise.reject(new Error("Unexpected verify call")),
        cancelOwnedRun: () => Promise.reject(new Error("Unexpected cancel call")),
        isOwnedRun: () => false,
        close: async () => {},
      },
      threadId: "bound-thread",
      geminiAcknowledgment: true,
      noRetry: true,
    });
    const context = llm.ChatContext.empty();
    context.addMessage({ role: "user", content: "What did the build do?" });
    const conditioned = vi.fn();
    const close = vi.fn();
    const open = vi.fn<ConstructorParameters<typeof GeminiNarrationTTS>[0]>(async (callbacks) => {
      return {
        close,
        sendRealtimeInput(input) {
          conditioned(input);
          queueMicrotask(() => {
            callbacks.onmessage(audio(7));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
            callbacks.onmessage(audio(92));
          });
        },
      };
    });
    const opening = vi.fn();
    const verify = vi.fn(async () => "I heard you.");
    const speech = new GeminiNarrationTTS(open, {
      verify,
      open: async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          opening(input);
          queueMicrotask(() => {
            callbacks.onmessage(audio(3));
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: "I heard you." } },
            });
            callbacks.onmessage({ serverContent: { generationComplete: true } });
            callbacks.onmessage(audio(94));
          });
        },
      }),
    }).stream();
    const response = agent.chat({ chatCtx: context });
    const pump = (async () => {
      for await (const chunk of response)
        if (chunk.delta?.content) speech.pushText(chunk.delta.content);
      speech.endInput();
    })();
    try {
      const ack = (await speech.next()).value;
      expect(ack).not.toBe(tts.SynthesizeStream.END_OF_STREAM);
      expect(ack.frame.data).toEqual(Int16Array.of(3));
      expect(open).not.toHaveBeenCalled();
      expect(opening).toHaveBeenCalledExactlyOnceWith({ text: "I heard you" });
      expect(verify).toHaveBeenCalledOnce();
      expect(submit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ threadId: "bound-thread" }),
      );
      pending.resolve({
        threadId: "bound-thread",
        runId: completedRunId,
        messageId: "user-message",
        status: "completed",
        text: "All tests passed.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      if (completedRunId === "bound-run") {
        const spoken = (await speech.next()).value;
        expect(spoken.frame.data).toEqual(Int16Array.of(7));
        expect(conditioned).toHaveBeenCalledExactlyOnceWith({
          text: JSON.stringify({ t3Result: "All tests passed." }),
        });
      } else {
        expect(open).not.toHaveBeenCalled();
      }
      expect((await speech.next()).value).toBe(tts.SynthesizeStream.END_OF_STREAM);
      await pump;
      expect(close).toHaveBeenCalledTimes(completedRunId === "bound-run" ? 1 : 0);
      const duplicate = agent.chat({ chatCtx: context });
      expect((await duplicate.next()).done).toBe(true);
      expect(submit).toHaveBeenCalledOnce();
    } finally {
      speech.close();
      await response.close();
      await agent.aclose();
    }
  },
);

it.each(["interrupt", "tool"] as const)(
  "drops late audio after %s without another generation",
  async (reason) => {
    const stop = new AbortController();
    const close = vi.fn();
    const emit = vi.fn();
    const open = vi.fn<Parameters<typeof narrateT3Result>[1]>(async (callbacks) => ({
      close,
      sendRealtimeInput() {
        queueMicrotask(() => {
          if (reason === "interrupt") stop.abort();
          else callbacks.onmessage({ toolCall: { functionCalls: [{ name: "unapproved" }] } });
          callbacks.onmessage(audio(99));
        });
      },
    }));
    const delivery = narrateT3Result("Complete T3 result.", open, stop.signal, emit);
    if (reason === "interrupt") await delivery;
    else await expect(delivery).rejects.toThrow("Gemini narration failed");
    expect(emit).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  },
);

it("closes a narrator socket that sends audio before the conditioning input", async () => {
  const sendRealtimeInput = vi.fn();
  const close = vi.fn();
  const emit = vi.fn();
  await expect(
    narrateT3Result(
      "Completed answer.",
      async (callbacks) => {
        callbacks.onmessage(audio(91));
        return { sendRealtimeInput, close };
      },
      new AbortController().signal,
      emit,
    ),
  ).rejects.toThrow("Gemini narration failed");
  expect(sendRealtimeInput).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it("rejects a substantive opening despite a neutral self-reported transcript", async () => {
  const verify = vi.fn(async () => "I heard you. The build passed.");
  const result = await generateAcknowledgment(
    {
      verify,
      open: async (callbacks) => ({
        close() {},
        sendRealtimeInput() {
          queueMicrotask(() => {
            callbacks.onmessage(audio(71));
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: "I heard you." } },
            });
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
    },
    new AbortController().signal,
  );
  expect(result).toEqual([]);
  expect(verify).toHaveBeenCalledOnce();
});

it.each(["interrupt", "deadline"] as const)(
  "drops a buffered opening on %s during verification",
  async (reason) => {
    const abort = new AbortController();
    const deadline = new AbortController();
    const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
    using _timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => (ms === 2500 ? deadline.signal : nativeTimeout(ms)));
    const verifying = Promise.withResolvers<void>();
    const verification = Promise.withResolvers<string>();
    const opening = generateAcknowledgment(
      {
        verify: async () => {
          verifying.resolve();
          return verification.promise;
        },
        open: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            queueMicrotask(() => {
              callbacks.onmessage(audio(3));
              callbacks.onmessage({
                serverContent: { outputTranscription: { text: "I heard you" } },
              });
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
      abort.signal,
    );
    await verifying.promise;
    (reason === "interrupt" ? abort : deadline).abort();
    expect(await opening).toEqual([]);
    verification.resolve("I heard you");
  },
);
