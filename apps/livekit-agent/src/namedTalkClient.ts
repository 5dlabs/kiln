import * as NodeNet from "node:net";
import * as NodeReadline from "node:readline";
import {
  isValidGeminiLiveVoice,
  ProviderInstanceId,
  type ModelSelection,
} from "@t3tools/contracts";
import { registerRedactedSecret } from "./diagnostics.ts";
import {
  isProgressMilestone,
  type T3ThreadClient,
  type T3TurnResult,
  type T3TurnSubmitInput,
} from "./t3ThreadClientTypes.ts";

export const NAMED_TALK_PROTOCOL = "t3-dev-talk-v1";

function isValidNamedTalkThreadId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    value.trim() === value &&
    !/[\r\n\0]/.test(value)
  );
}

function isValidNamedTalkGeminiVoice(value: unknown): value is string {
  return typeof value === "string" && (value === "" || isValidGeminiLiveVoice(value));
}

export async function connectNamedTalkWorker(
  metadata: Record<string, unknown>,
  room: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const { correlationId, environmentId, threadId } = metadata;
  const directory = env.T3_DEV_NAMED_TALK_SOCKET_DIR?.trim() ?? "";
  const key = env.T3_DEV_NAMED_TALK_WORKER_KEY?.trim() ?? "";
  if (
    metadata.protocol !== NAMED_TALK_PROTOCOL ||
    typeof correlationId !== "string" ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(correlationId) ||
    room !== `t3-talk-${correlationId}` ||
    typeof environmentId !== "string" ||
    !environmentId ||
    environmentId !== env.T3_DEV_NAMED_TALK_ENVIRONMENT_ID?.trim() ||
    !isValidNamedTalkThreadId(threadId) ||
    !directory.startsWith("/") ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    throw new Error("Named Talk worker rejected the job binding.");

  const socket = NodeNet.createConnection(`${directory}/${correlationId}`);
  const messages = NodeReadline.createInterface({ input: socket, crlfDelay: Infinity });
  const grant = Promise.withResolvers<{
    browserIdentity: string;
    title: string;
    modelSelection: ModelSelection;
    geminiApiKey?: string | undefined;
    geminiVoice?: string | undefined;
  }>();
  let pending:
    | {
        input: T3TurnSubmitInput;
        result: ReturnType<typeof Promise.withResolvers<T3TurnResult>>;
        runId: string;
        messageId: string;
        sequence: number;
        progressSequence: number;
        deltaCount: number;
        accepted: boolean;
      }
    | undefined;
  let speechMode: "fixture" | "google-split" | "gemini-live" = "fixture";
  let currentGeminiVoice: string | undefined;
  let onInterrupt: (() => void) | undefined;
  let onDisconnect: (() => void) | undefined;
  let onVoiceChange: ((voice: string | undefined) => void) | undefined;
  const send = (event: object) => socket.write(JSON.stringify(event) + "\n");
  const reject = () => {
    const error = new Error("Named Talk worker channel closed.");
    grant.reject(error);
    pending?.result.reject(error);
    messages.close();
    socket.destroy();
  };
  socket.on("error", reject);
  messages.on("error", reject);
  socket.once("close", () => {
    reject();
    onDisconnect?.();
  });
  socket.setTimeout(10000, reject);
  socket.once("connect", () =>
    send({ type: "claim", protocol: NAMED_TALK_PROTOCOL, room, environmentId, threadId, key }),
  );
  messages.on("line", (line) => {
    try {
      const frame = JSON.parse(line);
      if (frame.type === "grant") {
        if (
          typeof frame.browserIdentity !== "string" ||
          typeof frame.title !== "string" ||
          typeof frame.modelSelection?.model !== "string" ||
          typeof frame.modelSelection?.instanceId !== "string" ||
          (frame.environmentId !== undefined && frame.environmentId !== environmentId) ||
          (frame.threadId !== undefined && frame.threadId !== threadId) ||
          (frame.geminiApiKey !== undefined &&
            (typeof frame.geminiApiKey !== "string" || frame.geminiApiKey.trim().length === 0)) ||
          (frame.geminiVoice !== undefined && !isValidNamedTalkGeminiVoice(frame.geminiVoice))
        ) {
          return reject();
        }
        const geminiApiKey =
          typeof frame.geminiApiKey === "string" ? frame.geminiApiKey.trim() : undefined;
        const geminiVoice =
          typeof frame.geminiVoice === "string" && frame.geminiVoice !== ""
            ? frame.geminiVoice
            : undefined;
        currentGeminiVoice = geminiVoice;
        if (geminiApiKey) {
          registerRedactedSecret(geminiApiKey);
        }
        grant.resolve({
          browserIdentity: frame.browserIdentity,
          title: frame.title,
          modelSelection: frame.modelSelection,
          ...(geminiApiKey !== undefined ? { geminiApiKey } : {}),
          ...(geminiVoice !== undefined ? { geminiVoice } : {}),
        });
      } else if (frame.type === "voice") {
        if (!isValidNamedTalkGeminiVoice(frame.voice)) {
          return reject();
        }
        currentGeminiVoice = frame.voice === "" ? undefined : frame.voice;
        onVoiceChange?.(currentGeminiVoice);
      } else if (frame.type === "interrupt") {
        onInterrupt?.();
      } else if (pending && frame.type === "accepted" && speechMode === "gemini-live") {
        if (pending.accepted || pending.runId || frame.turnId !== pending.input.turnId)
          return reject();
        pending.accepted = true;
        if (!pending.input.signal?.aborted) pending.input.onAccepted?.();
      } else if (pending && frame.type === "run") {
        if (
          (speechMode === "gemini-live" &&
            (!pending.accepted || frame.turnId !== pending.input.turnId)) ||
          pending.runId ||
          typeof frame.runId !== "string" ||
          !frame.runId ||
          typeof frame.messageId !== "string" ||
          !frame.messageId
        )
          return reject();
        pending.runId = frame.runId;
        pending.messageId = frame.messageId;
        pending.input.onRunCreated?.({
          runId: frame.runId,
          messageId: frame.messageId,
          status: "running",
          modelSelection: frame.modelSelection ?? observedModel,
        });
      } else if (pending && frame.type === "progress" && speechMode === "gemini-live") {
        if (
          !pending.accepted ||
          !pending.runId ||
          frame.runId !== pending.runId ||
          frame.turnId !== pending.input.turnId ||
          !Number.isSafeInteger(frame.sequence) ||
          !isProgressMilestone(frame.milestone)
        )
          return reject();
        if (frame.sequence <= pending.progressSequence) return;
        pending.progressSequence = frame.sequence;
        if (!pending.input.signal?.aborted) {
          pending.input.onProgress?.({
            runId: pending.runId,
            turnId: pending.input.turnId!,
            sequence: frame.sequence,
            milestone: frame.milestone,
          });
        }
      } else if (pending && frame.type === "delta" && speechMode === "google-split") {
        if (
          typeof frame.text !== "string" ||
          typeof frame.messageId !== "string" ||
          !pending.runId ||
          frame.runId !== pending.runId ||
          !Number.isSafeInteger(frame.sequence)
        )
          return reject();
        if (frame.sequence <= pending.sequence) return;
        if (frame.sequence !== pending.sequence + 1) return reject();
        pending.sequence = frame.sequence;
        pending.deltaCount++;
        if (!pending.input.signal?.aborted)
          pending.input.onDelta?.({
            text: frame.text,
            runId: pending.runId,
            assistantMessageId: frame.messageId,
            streaming: true,
          });
      } else if (pending && frame.type === "result") {
        const { input, result, runId, messageId } = pending;
        if (
          speechMode === "gemini-live" &&
          (frame.turnId !== input.turnId ||
            (frame.runId ?? "") !== runId ||
            (frame.text && (!pending.accepted || !runId || frame.status !== "completed")))
        )
          return reject();
        const authorizedText =
          speechMode === "fixture" ||
          (speechMode === "gemini-live" && runId && frame.status === "completed");
        if (frame.text && authorizedText && !input.signal?.aborted) {
          input.onDelta?.({
            text: frame.text,
            runId,
            assistantMessageId: `voice:${runId}`,
            streaming: false,
          });
        }
        result.resolve({
          threadId,
          runId,
          messageId,
          status: frame.status === "ignored" ? "completed" : frame.status,
          text: frame.text,
          modelSelection: observedModel,
          deltaCount: pending.deltaCount || (frame.text ? 1 : 0),
          cancelledByWorker: input.signal?.aborted === true,
        });
      } else if (pending && frame.type === "rejected") {
        pending.result.reject(new Error("T3 rejected the named Talk turn."));
      } else {
        reject();
      }
    } catch {
      reject();
    }
  });
  const accepted = await grant.promise;
  socket.setTimeout(0);
  const observedModel = accepted.modelSelection;
  const assertThread = (selected: string) => {
    if (selected !== threadId || socket.destroyed)
      throw new Error("Named Talk binding unavailable.");
  };

  const waitForSettledOrAbort = async (
    promise: Promise<unknown>,
    signal: AbortSignal | undefined,
  ): Promise<void> => {
    const settled = promise.then(
      () => undefined,
      () => undefined,
    );
    if (!signal) {
      await settled;
      return;
    }
    signal.throwIfAborted();
    await new Promise<void>((resolve, rejectWait) => {
      const onAbort = () => rejectWait(signal.reason ?? new Error("Aborted"));
      signal.addEventListener("abort", onAbort, { once: true });
      void settled.then(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      });
    });
  };

  const client: T3ThreadClient = {
    async verifyThreadAccess(selected) {
      assertThread(selected);
      return {
        threadId,
        title: accepted.title,
        providerInstanceId: ProviderInstanceId.make(observedModel.instanceId),
        modelSelection: observedModel,
      };
    },
    async submitTurn(input) {
      assertThread(input.threadId);
      input.signal?.throwIfAborted();
      while (pending && pending.input.signal?.aborted) {
        await waitForSettledOrAbort(pending.result.promise, input.signal);
        assertThread(input.threadId);
        input.signal?.throwIfAborted();
      }
      if (pending) throw new Error("A named Talk turn is already active.");
      const result = Promise.withResolvers<T3TurnResult>();
      pending = {
        input,
        result,
        runId: "",
        messageId: "",
        sequence: 0,
        progressSequence: 0,
        deltaCount: 0,
        accepted: false,
      };
      const interrupt = () => send({ type: "interrupt" });
      input.signal?.addEventListener("abort", interrupt, { once: true });
      try {
        send({ type: "turn", text: input.text, turnId: input.turnId });
        return await result.promise;
      } finally {
        pending = undefined;
        input.signal?.removeEventListener("abort", interrupt);
      }
    },
    async cancelOwnedRun(input) {
      assertThread(input.threadId);
      const owned = pending?.runId === input.runId && input.runId !== "";
      if (owned) send({ type: "interrupt" });
      return {
        cancelled: owned,
        commandType: owned ? "run.interrupt" : "ignored",
        runId: input.runId,
        reason: "named-talk",
      };
    },
    isOwnedRun(runId) {
      return runId !== "" && pending?.runId === runId;
    },
    async close() {
      socket.destroy();
    },
  };
  return {
    client,
    threadId,
    browserIdentity: accepted.browserIdentity,
    geminiApiKey: accepted.geminiApiKey,
    geminiVoice: accepted.geminiVoice,
    getGeminiVoice: () => currentGeminiVoice,
    ready(
      interrupt: () => void,
      disconnect: () => void,
      mode: "fixture" | "google-split" | "gemini-live" = "fixture",
      voiceChange?: (voice: string | undefined) => void,
    ) {
      if (socket.destroyed) throw new Error("Named Talk worker channel closed before readiness.");
      onInterrupt = interrupt;
      onDisconnect = disconnect;
      onVoiceChange = voiceChange;
      speechMode = mode;
      send({ type: "ready", speechMode });
    },
  };
}
