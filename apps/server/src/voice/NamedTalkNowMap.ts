import {
  isProviderNativeSubagentThread,
  type ModelSelection,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { MemoryToolkit } from "../mcp/toolkits/memory/tools.ts";
import { OrchestratorToolkit } from "../mcp/toolkits/orchestrator/tools.ts";
import { PullRequestsToolkit } from "../mcp/toolkits/pullRequests/tools.ts";
import { ThreadToolkit } from "../mcp/toolkits/thread/tools.ts";
import { WorktreeToolkit } from "../mcp/toolkits/worktree/tools.ts";
import { superbotTaskProgressLabel } from "../orchestration-v2/SuperbotTaskContext.ts";
import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { extractSanitizedRunMilestone } from "./NamedTalkThreadWork.ts";
import type { NamedTalkLocalTurn } from "./NamedLiveKitTalk.ts";
import {
  buildNowMap,
  type NowMapConversationLine,
  type NowMapPayload,
  type NowMapTask,
} from "./NowMap.ts";

const COALESCE = Duration.millis(250);
const MAX_REMEMBERED_LINES = 12;
const LIVE_STATUSES = new Set(["queued", "preparing", "starting", "running", "waiting"]);

const firstSentence = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  const sentence = flat.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? flat;
  return sentence.length <= 90 ? sentence : `${sentence.slice(0, 89).trimEnd()}…`;
};

/** The T3 tools Superbot reaches most, as `name: one line`. Read once; toolkits are static. */
const CAPABILITIES = [
  OrchestratorToolkit,
  ThreadToolkit,
  MemoryToolkit,
  PullRequestsToolkit,
  WorktreeToolkit,
].flatMap((toolkit) =>
  Object.values(toolkit.tools).map((tool) => ({
    name: tool.name,
    purpose: firstSentence(tool.description ?? ""),
  })),
);

const modelOf = (selection: ModelSelection) => ({
  provider: selection.instanceId,
  model: selection.model,
});

function problemState(shell: OrchestrationV2ThreadShell) {
  if (LIVE_STATUSES.has(shell.status)) return "in progress";
  switch (shell.status) {
    case "failed":
      return "broken";
    case "completed":
      return "done";
    case "idle":
      return "idle";
    default:
      return "stopped";
  }
}

const epochMillis = (value: unknown, fallback: number): number => {
  if (DateTime.isDateTime(value)) return DateTime.toEpochMillis(value);
  if (typeof value === "string" || typeof value === "number") {
    const parsed = DateTime.make(value);
    if (Option.isSome(parsed)) return DateTime.toEpochMillis(parsed.value);
  }
  return fallback;
};

const tryRead = <A, E>(thunk: () => Effect.Effect<A, E>): Effect.Effect<A | null> =>
  Effect.suspend(thunk).pipe(Effect.catchCause(() => Effect.succeed(null)));

const isTaskShell = (shell: OrchestrationV2ThreadShell, superbotThreadId: ThreadId) =>
  shell.id !== superbotThreadId &&
  shell.archivedAt === null &&
  shell.deletedAt === null &&
  shell.lineage.sideChat !== true &&
  !isProviderNativeSubagentThread(shell);

/**
 * Keeps the Named Talk worker's `now` map current: rebuilds from thread shells when orchestration
 * events touch them, coalesced, and hands each build to `publish`, which drops unchanged maps.
 */
export const makeNamedTalkNowMap = Effect.fn("NamedTalkNowMap.make")(function* (input: {
  readonly threads: ThreadManagementService["Service"];
  readonly target: { readonly projectId: ProjectId; readonly threadId: ThreadId };
  /** Set when Superbot is bound to one project, so only that project's tasks are listed. */
  readonly scopedProjectId: ProjectId | null;
  readonly environmentLabel: string;
  readonly project: { readonly title: string; readonly workspaceRoot: string } | null;
  /** Used until the Superbot shell can be read. */
  readonly superbot: { readonly title: string; readonly modelSelection: ModelSelection };
}) {
  const startedAt = yield* Clock.currentTimeMillis;
  const dirty = yield* Queue.sliding<void>(1);
  const markDirty = () => void Queue.offerUnsafe(dirty, undefined);
  const conversation: Array<NowMapConversationLine> = [];
  const seenMessages = new Set<string>();
  const milestones = new Map<string, string>();
  let trackedRuns = new Set<string>();
  const remember = (line: NowMapConversationLine) => {
    conversation.push(line);
    if (conversation.length > MAX_REMEMBERED_LINES) conversation.shift();
  };

  const initial = yield* tryRead(() =>
    input.threads.getProjectThreadRecords(input.target, ["messages"]),
  );
  for (const message of (initial?.messages ?? []).slice(-MAX_REMEMBERED_LINES * 2)) {
    if (
      message.streaming ||
      message.role === "system" ||
      message.notification !== undefined ||
      message.senderThreadId !== undefined
    ) {
      continue;
    }
    if (typeof message.id === "string") {
      if (seenMessages.has(message.id)) continue;
      seenMessages.add(message.id);
    }
    remember({
      role: message.role,
      text: message.text,
      atMs: epochMillis(message.updatedAt, startedAt),
    });
  }

  const onEvent = (event: OrchestrationV2DomainEvent) => {
    if (event.type === "message.updated") {
      const message = event.payload;
      if (
        message.threadId !== input.target.threadId ||
        message.streaming ||
        message.role === "system" ||
        message.notification !== undefined ||
        message.senderThreadId !== undefined
      )
        return;
      if (typeof message.id === "string") {
        if (seenMessages.has(message.id)) return;
        seenMessages.add(message.id);
      }
      remember({
        role: message.role,
        text: message.text,
        atMs: epochMillis(message.updatedAt, startedAt),
      });
      markDirty();
      return;
    }
    if (
      event.type === "run.created" ||
      event.type === "run.updated" ||
      event.type === "runtime-request.updated" ||
      event.type.startsWith("thread.")
    ) {
      markDirty();
    }
    const payload = event.payload as Record<string, unknown>;
    const runId = payload.runId;
    if (typeof runId !== "string" || !trackedRuns.has(runId)) return;
    const milestone = extractSanitizedRunMilestone({ type: event.type, payload }, runId);
    if (milestone === null || milestones.get(runId) === milestone) return;
    milestones.set(runId, milestone);
    markDirty();
  };

  const build = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const superbot = yield* tryRead(() => input.threads.getThreadShell(input.target.threadId));
    const snapshot = yield* tryRead(() =>
      input.threads.getShellSnapshot({
        location: "active",
        ...(input.scopedProjectId !== null ? { projectId: input.scopedProjectId } : {}),
        unsettledOnly: true,
      }),
    );
    const shells = (snapshot?.threads ?? []).filter((shell) =>
      isTaskShell(shell, input.target.threadId),
    );
    const tasks = shells.map((shell): NowMapTask => {
      const progressLabel = superbotTaskProgressLabel(shell);
      const runId = shell.activeRunId ?? shell.latestRunId;
      const live = LIVE_STATUSES.has(shell.status);
      return {
        threadId: shell.id,
        title: shell.title,
        // The worker treats `status === "running"` as any active task for identity and cancel.
        status: live ? "running" : shell.status,
        progressLabel,
        milestone: runId === null ? null : (milestones.get(runId) ?? null),
        runId,
        updatedAtMs: epochMillis(shell.updatedAt, nowMs),
        open: live || shell.pendingRuntimeRequest !== null,
        waitingOnYou: progressLabel === "Needs approval" || progressLabel === "Needs input",
      };
    });
    trackedRuns = new Set(shells.flatMap((shell) => shell.activeRunId ?? []));
    for (const runId of milestones.keys()) if (!trackedRuns.has(runId)) milestones.delete(runId);

    const where = {
      environment: input.environmentLabel,
      project: input.project?.title ?? input.target.projectId,
      workspaceRoot: input.project?.workspaceRoot ?? null,
      thread: superbot?.title ?? input.superbot.title,
      branch: superbot?.branch ?? null,
      worktree: superbot?.worktreePath ?? null,
    };
    const who = {
      superbot: modelOf(superbot?.modelSelection ?? input.superbot.modelSelection),
      workers: shells
        .filter((shell) => LIVE_STATUSES.has(shell.status))
        .map((shell) => ({
          threadId: shell.id,
          title: shell.title,
          ...modelOf(shell.modelSelection),
        })),
    };
    const latestTask = tasks.toSorted((a, b) => b.updatedAtMs - a.updatedAtMs)[0];
    const problem =
      superbot === null || superbot.latestRunId === null
        ? null
        : {
            topic:
              latestTask === undefined
                ? superbot.title
                : `${superbot.title} · ${latestTask.title}: ${latestTask.progressLabel}`,
            state: problemState(superbot),
            error: superbot.status === "failed" ? (superbot.lastError ?? null) : null,
            asOfMs: epochMillis(superbot.updatedAt, nowMs),
          };
    return buildNowMap(
      {
        where,
        who,
        capabilities: { items: CAPABILITIES, asOfMs: startedAt },
        problem,
        tasks,
        conversation,
      },
      nowMs,
    );
  });

  return {
    /** Worker-answered exchanges live only here, never in the durable thread. */
    noteLocalTurn: Effect.fnUntraced(function* (exchange: NamedTalkLocalTurn) {
      const atMs = yield* Clock.currentTimeMillis;
      remember({ role: "user", text: exchange.text, atMs });
      if (exchange.answer !== "") remember({ role: "assistant", text: exchange.answer, atMs });
      markDirty();
    }),
    run: (publish: (map: NowMapPayload, builtAt: number) => void) =>
      Effect.all(
        [
          Effect.suspend(() =>
            input.threads.streamDomainEvents === undefined
              ? Effect.void
              : input.threads.streamDomainEvents.pipe(
                  Stream.runForEach((event) => Effect.sync(() => onEvent(event))),
                ),
          ).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Named Talk now map stopped following events", { cause }),
            ),
          ),
          Effect.gen(function* () {
            markDirty();
            while (true) {
              yield* Queue.take(dirty);
              yield* Effect.sleep(COALESCE);
              yield* Queue.clear(dirty);
              const map = yield* build;
              publish(map, yield* Clock.currentTimeMillis);
            }
          }),
        ],
        { concurrency: "unbounded", discard: true },
      ),
  };
});
