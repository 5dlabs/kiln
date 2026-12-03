import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  formatComposerContextReference,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import {
  CommandId,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationMessageContext,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { looksLikeSecret } from "../memory/secretFilter.ts";
import {
  isTerminalRunStatus,
  type ThreadManagementService,
} from "../orchestration-v2/ThreadManagementService.ts";
import { classifyVoiceTurn } from "./turnFilter.ts";
import { bindRealtimeVoiceWork, realtimeVoiceText } from "./VoiceRealtimeWork.ts";
import { bindVoiceThreadWork } from "./VoiceThreadWork.ts";

export function bindNamedTalkThreadWork(
  threads: ThreadManagementService["Service"],
  realtime: ReturnType<typeof bindRealtimeVoiceWork>,
  target: { projectId: ProjectId; threadId: ThreadId },
  title: string,
  model: ModelSelection,
  watched?: {
    readonly environmentId: EnvironmentId;
    readonly getWatchedThreadId: () => ThreadId | null;
  },
) {
  const work = bindVoiceThreadWork(threads, target);
  return async (
    operation: string,
    rawText: string,
    onRun: (runId: string, messageId: string) => void,
    signal: AbortSignal,
    onText?: (delta: { runId: string; messageId: string; sequence: number; text: string }) => void,
    completedResultOnly = false,
    onAccepted?: () => void,
  ) => {
    const cancel = (runId: RunId) =>
      Effect.runPromise(
        threads.interruptThread({
          ...target,
          runId,
          commandId: CommandId.make(`named-talk-interrupt:${operation}`),
          reason: "Voice interrupted",
        }),
      );
    const text = realtimeVoiceText(rawText, 4000);
    if (text === "[credential removed]" || classifyVoiceTurn(text, false).kind !== "utterance") {
      return { status: "ignored", text: "" };
    }
    signal.throwIfAborted();
    const current = await Effect.runPromise(realtime.find(target.threadId));
    if (!current || !modelSelectionsEqual(current.modelSelection, model)) {
      throw new Error("Named Talk target changed.");
    }
    signal.throwIfAborted();
    signal.throwIfAborted();
    onAccepted?.();
    if (completedResultOnly && /^(?:hey|hi|hello|thanks|thank you)[.!?]*$/i.test(text)) {
      return { status: "ignored", text: "" };
    }
    const afterSequence =
      onText === undefined
        ? undefined
        : await Effect.runPromise(threads.getThreadEventSequence(target.threadId));
    signal.throwIfAborted();
    let submittedText = text;
    let submittedContext: OrchestrationMessageContext | undefined;
    const watchedId = watched?.getWatchedThreadId() ?? null;
    if (watched && watchedId !== null && watchedId !== target.threadId) {
      const inspectedWatched = await Effect.runPromise(realtime.inspect(watchedId));
      if (inspectedWatched.status === "ok") {
        const record = threadContextRecord(
          { environmentId: watched.environmentId, threadId: watchedId },
          realtimeVoiceText(inspectedWatched.thread.title, 120) || "Watched thread",
          { role: "watched" },
        );
        submittedText = `${text}\n\n${formatComposerContextReference(record)}`;
        submittedContext = { version: 1, records: [record] };
      }
    }
    signal.throwIfAborted();
    const receipt = await Effect.runPromise(
      work.submit(operation, submittedText, model, "auto", submittedContext),
    );
    const cancelReceipt = async () => {
      if (receipt.status === "queued") {
        try {
          await Effect.runPromise(
            threads.dispatch({
              type: "queued-run.cancel",
              threadId: target.threadId,
              runId: receipt.runId,
              commandId: CommandId.make(`named-talk-cancel-queued:${operation}`),
            }),
          );
          return;
        } catch {
          // A queued run may have started before the cancellation command committed.
        }
      }
      await cancel(receipt.runId);
    };
    let cancellation: ReturnType<typeof cancelReceipt> | undefined;
    const interrupt = () => {
      cancellation ??= cancelReceipt();
      void cancellation.catch(() => undefined);
    };
    signal.addEventListener("abort", interrupt, { once: true });
    if (signal.aborted) interrupt();
    try {
      onRun(receipt.runId, receipt.messageId);
      if (completedResultOnly) {
        try {
          const { run, timedOut } = await Effect.runPromise(
            threads.waitForThread({
              ...target,
              runId: receipt.runId,
              timeoutMs: 7 * 24 * 60 * 60 * 1000,
            }),
            { signal },
          );
          if (run?.id !== receipt.runId || timedOut)
            throw new Error("Named Talk exact run unavailable.");
          if (run.status !== "completed") return { status: run.status, text: "" };
          if (!modelSelectionsEqual(run.modelSelection, model))
            throw new Error("Named Talk run model changed.");
          const { messages } = await Effect.runPromise(
            threads.getProjectThreadRecords(target, ["messages"], {
              messageRunIds: [receipt.runId],
              messageRoles: ["assistant"],
            }),
            { signal },
          );
          const text = messages
            .filter(
              (message) =>
                message.runId === receipt.runId &&
                message.role === "assistant" &&
                !message.streaming &&
                !looksLikeSecret(message.text),
            )
            .map((message) => message.text)
            .join("\n");
          return { status: run.status, text: text.length <= 16_000 ? text : "" };
        } catch (error) {
          if (!signal.aborted) throw error;
          await cancellation;
          return { status: "interrupted", text: "" };
        }
      }
      if (onText && afterSequence !== undefined) {
        const seen = new Set<string>();
        let sequence = 0;
        let status: string = receipt.status;
        const events = threads.streamStoredEventsFrom({ threadId: target.threadId, afterSequence });
        try {
          await Effect.runPromise(
            events.pipe(
              Stream.takeUntil(
                ({ event }) =>
                  event.type === "run.updated" &&
                  event.payload.id === receipt.runId &&
                  isTerminalRunStatus(event.payload.status),
              ),
              Stream.runForEach(({ event }) =>
                Effect.sync(() => {
                  if (event.type === "run.updated" && event.payload.id === receipt.runId)
                    status = event.payload.status;
                  if (signal.aborted || event.type !== "message.updated") return;
                  const message = event.payload;
                  if (
                    message.runId !== receipt.runId ||
                    message.role !== "assistant" ||
                    message.streaming ||
                    !message.text.trim() ||
                    seen.has(message.id)
                  )
                    return;
                  seen.add(message.id);
                  if (looksLikeSecret(message.text)) return;
                  for (const text of message.text.match(/[^]{1,1000}/gu) ?? []) {
                    if (signal.aborted) break;
                    onText({
                      runId: receipt.runId,
                      messageId: message.id,
                      sequence: ++sequence,
                      text,
                    });
                  }
                }),
              ),
            ),
            { signal },
          );
        } catch {
          if (signal.aborted) {
            await cancellation;
            return { status: "interrupted", text: "" };
          }
          throw new Error("Named Talk run text stream closed.");
        }
        return { status, text: "" };
      }
      const result = await Effect.runPromise(
        Effect.flatten(realtime.watch({ target, title, runId: receipt.runId })),
      );
      if (!result) throw new Error("Named Talk run unavailable.");
      return { status: result.status, text: signal.aborted ? "" : result.text };
    } finally {
      signal.removeEventListener("abort", interrupt);
    }
  };
}
