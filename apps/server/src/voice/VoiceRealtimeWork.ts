import {
  isProviderNativeSubagentThread,
  type ThreadId,
  type ProjectId,
  type RunId,
  type VoiceRealtimeEvent,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import type * as Scope from "effect/Scope";
import * as Effect from "effect/Effect";
import { looksLikeSecret } from "../memory/secretFilter.ts";
import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { spokenForm } from "./spokenForm.ts";

type Threads = Pick<
  ThreadManagementService["Service"],
  "getThreadShell" | "waitForThread" | "getProjectThreadRecords"
>;

export function realtimeVoiceText(text: string, limit: number) {
  return looksLikeSecret(text) ? "[credential removed]" : text.trim().slice(0, limit);
}

type Result = Omit<Extract<VoiceRealtimeEvent, { type: "result" }>, "operationId">;
const MAX_RESULT_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

export function bindRealtimeVoiceWork(threads: Threads, scope: Scope.Scope) {
  const watching = new Map<RunId, Deferred.Deferred<Result | null>>();
  const complete = Effect.fn("VoiceRealtimeWork.complete")(function* (input: {
    target: { projectId: ProjectId; threadId: ThreadId };
    runId: RunId;
    title: string;
  }) {
    const { target, runId, title } = input;
    // The thread-wide delegated-work wait can return a different turn's latest run.
    const { run, timedOut } = yield* threads.waitForThread({
      ...target,
      runId,
      timeoutMs: MAX_RESULT_WAIT_MS,
    });
    if (!run || timedOut) return null;
    const { messages } = yield* threads.getProjectThreadRecords(target, ["messages"], {
      messageRunIds: [run.id],
      messageRoles: ["assistant"],
    });
    // The reply is already the chat's own message; only its spoken form leaves the server.
    const text = spokenForm(
      realtimeVoiceText(messages.filter((message) => !message.streaming).at(-1)?.text ?? "", 4000),
    )
      .join(" ")
      .slice(0, 1200);
    return {
      type: "result" as const,
      resultId: `voice-result:${runId}`,
      sourceRunId: runId,
      threadId: target.threadId,
      threadTitle: title,
      status: run.status,
      text,
    };
  });
  const inspect = Effect.fn("VoiceRealtimeWork.inspect")(function* (threadId: ThreadId) {
    const thread = yield* threads.getThreadShell(threadId);
    if (thread === null) return { status: "not-found" as const };
    if (thread.deletedAt !== null) return { status: "deleted" as const };
    if (thread.archivedAt !== null) return { status: "archived" as const };
    if (thread.lineage.sideChat === true) {
      return { status: "ineligible" as const, kind: "side-chat" as const };
    }
    if (isProviderNativeSubagentThread(thread)) {
      return { status: "ineligible" as const, kind: "provider-subagent" as const };
    }
    return { status: "ok" as const, thread };
  });
  return {
    inspect,
    find: Effect.fn("VoiceRealtimeWork.find")(function* (threadId: ThreadId) {
      const inspected = yield* inspect(threadId);
      return inspected.status === "ok" ? inspected.thread : null;
    }),
    /** An archived chat can come back, so what it owes is kept; a deleted one owes nothing. */
    isArchived: Effect.fn("VoiceRealtimeWork.isArchived")(function* (threadId: ThreadId) {
      const thread = yield* threads.getThreadShell(threadId);
      return thread !== null && thread.archivedAt !== null && thread.deletedAt === null;
    }),
    /** One watcher per run outlives the socket that asked, so a reconnect joins it. */
    watch: Effect.fn("VoiceRealtimeWork.watch")(function* (input: Parameters<typeof complete>[0]) {
      const pending = yield* Deferred.make<Result | null>();
      const existing = watching.get(input.runId);
      if (existing) return Deferred.await(existing);
      if (watching.size >= 256) return Effect.succeed(null);
      watching.set(input.runId, pending);
      yield* complete(input).pipe(
        Effect.orElseSucceed(() => null),
        Effect.flatMap((result) => Deferred.succeed(pending, result)),
        Effect.ensuring(Effect.sync(() => watching.delete(input.runId))),
        Effect.forkIn(scope),
      );
      return Deferred.await(pending);
    }),
  };
}
