import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  createPausedThreadFeedState,
  deriveSuperbotProjectScope,
  deriveSuperbotThreadUpdateFeed,
  resolveDisplayedThreadFeed,
  UNPAUSED_THREAD_FEED,
} from "./superbotThreadFeed.logic";

const ENV = EnvironmentId.make("env-1");
const PROJ_A = ProjectId.make("proj-a");
const PROJ_B = ProjectId.make("proj-b");
const NOW_MS = Date.parse("2026-12-01T12:00:00.000Z");

function makeProject(id: ProjectId, title: string): EnvironmentProject {
  return {
    environmentId: ENV,
    id,
    title,
    workspaceRoot: `/workspace/${title}`,
    updatedAt: "2026-12-01T11:59:00.000Z",
    archivedAt: null,
  } as unknown as EnvironmentProject;
}

function makeThread(
  id: string,
  projectId: ProjectId,
  title: string,
  status: "running" | "waiting" | "completed" | "idle",
): EnvironmentThreadShell {
  return {
    environmentId: ENV,
    id: ThreadId.make(id),
    projectId,
    title,
    archivedAt: null,
    deletedAt: null,
    updatedAt: "2026-12-01T11:59:30.000Z",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" },
    latestRun:
      status === "idle"
        ? null
        : {
            runId: `run-${id}`,
            status,
            requestedAt: "2026-12-01T11:58:00.000Z",
            startedAt: "2026-12-01T11:58:10.000Z",
            completedAt: status === "completed" ? "2026-12-01T11:59:00.000Z" : null,
            assistantMessageId: null,
          },
    runtime:
      status === "running" || status === "waiting"
        ? {
            status,
            activeRunId: `run-${id}`,
            providerInstanceId: ProviderInstanceId.make("codex"),
            providerName: "Codex",
            lastError: null,
          }
        : null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    lineage: { kind: "root" },
  } as unknown as EnvironmentThreadShell;
}

describe("deriveSuperbotProjectScope", () => {
  it("computes project-scoped running count and isolates threads per selected project", () => {
    const projects = [makeProject(PROJ_A, "t3superbot"), makeProject(PROJ_B, "infra")];
    const threads = [
      makeThread("t-1", PROJ_A, "Mobile UI review", "running"),
      makeThread("t-2", PROJ_A, "Voice timing", "waiting"),
      makeThread("t-3", PROJ_A, "Desktop polish", "completed"),
      makeThread("t-4", PROJ_B, "Deploy gate", "running"),
    ];

    const scopeA = deriveSuperbotProjectScope({
      projects,
      watchableThreads: threads,
      selectedProjectId: PROJ_A,
      watchedKey: null,
      nowMs: NOW_MS,
    });
    expect(scopeA.activeProjectName).toBe("t3superbot");
    expect(scopeA.runningCount).toBe(2);
    expect(scopeA.runningSummaryLabel).toBe("2 threads running");
    expect(scopeA.threads.map((t) => `${t.title} · ${t.phaseLabel}`)).toEqual([
      "Mobile UI review · Running",
      "Voice timing · Waiting",
      "Desktop polish · Complete",
    ]);
    expect(scopeA.selectedEntry?.title).toBe("Mobile UI review");

    const scopeB = deriveSuperbotProjectScope({
      projects,
      watchableThreads: threads,
      selectedProjectId: PROJ_B,
      watchedKey: scopeA.selectedEntry?.key ?? null,
      nowMs: NOW_MS,
    });
    expect(scopeB.activeProjectName).toBe("infra");
    expect(scopeB.runningCount).toBe(1);
    expect(scopeB.runningSummaryLabel).toBe("1 thread running");
    expect(scopeB.threads.map((t) => t.title)).toEqual(["Deploy gate"]);
  });
});

describe("deriveSuperbotThreadUpdateFeed & tile-feed-only pause", () => {
  const makeProjection = (items: ReadonlyArray<unknown>): OrchestrationV2ThreadProjection =>
    ({
      visibleTurnItems: items.map((item) => ({ item })),
      messages: [],
      runs: [],
      runtimeRequests: [],
    }) as unknown as OrchestrationV2ThreadProjection;

  it("projects actual OrchestrationV2TurnItems and freezes only the tile feed while paused", () => {
    const thread = makeThread("t-1", PROJ_A, "Mobile UI review", "running");

    const initialLive = deriveSuperbotThreadUpdateFeed({
      watchedThread: thread,
      projection: makeProjection([
        {
          id: "item-1",
          type: "assistant_message",
          text: "Checking the iPhone safe-area layout.",
          createdAt: "2026-12-01T11:59:45.000Z",
        },
        {
          id: "item-2",
          type: "file_change",
          fileName: "apps/mobile/src/SuperbotRouteScreen.tsx",
          additions: 14,
          deletions: 3,
          createdAt: "2026-12-01T11:59:46.000Z",
        },
      ]),
      nowMs: NOW_MS,
    });

    expect(initialLive.headline).toBe("Checking the iPhone safe-area layout.");
    expect(initialLive.events).toHaveLength(1);
    expect(initialLive.events[0]?.badge).toBe("file_change");
    expect(initialLive.events[0]?.summary).toBe("SuperbotRouteScreen.tsx");
    expect(initialLive.events[0]?.detail).toContain("+14 / -3");

    const paused = createPausedThreadFeedState(initialLive);

    const updatedLive = deriveSuperbotThreadUpdateFeed({
      watchedThread: thread,
      projection: makeProjection([
        {
          id: "item-1",
          type: "assistant_message",
          text: "Layout checks passed.",
          createdAt: "2026-12-01T11:59:55.000Z",
        },
        {
          id: "item-2",
          type: "file_change",
          fileName: "apps/mobile/src/SuperbotRouteScreen.tsx",
          additions: 14,
          deletions: 3,
          createdAt: "2026-12-01T11:59:46.000Z",
        },
        {
          id: "item-3",
          type: "command_execution",
          input: "vp test run src/features/superbot/",
          exitCode: 0,
          output: "All 42 tests passed",
          createdAt: "2026-12-01T11:59:50.000Z",
        },
        {
          id: "item-4",
          type: "file_search",
          pattern: "ComposerTalkVoiceMode",
          results: [{ path: "ComposerTalkVoiceMode.tsx" }],
          createdAt: "2026-12-01T11:59:52.000Z",
        },
      ]),
      nowMs: NOW_MS,
    });

    const whilePaused = resolveDisplayedThreadFeed({ live: updatedLive, pauseState: paused });
    expect(whilePaused.paused).toBe(true);
    expect(whilePaused.pendingNewCount).toBe(2);
    expect(whilePaused.events).toHaveLength(1);
    expect(whilePaused.headline).toBe("Checking the iPhone safe-area layout.");

    const resumed = resolveDisplayedThreadFeed({
      live: updatedLive,
      pauseState: UNPAUSED_THREAD_FEED,
    });
    expect(resumed.paused).toBe(false);
    expect(resumed.pendingNewCount).toBe(0);
    expect(resumed.events).toHaveLength(3);
    expect(resumed.events[0]?.badge).toBe("file_search");
    expect(resumed.events[1]?.badge).toBe("command");
    expect(resumed.events[1]?.detail).toContain("Exited 0");
  });

  it("summarizes work compactly in collapsed headline instead of leaking raw Markdown, file:/// links, or audit IDs while keeping raw execution in detail events", () => {
    const thread = makeThread("t-raw", PROJ_A, "Synthetic audit worker", "completed");
    const feed = deriveSuperbotThreadUpdateFeed({
      watchedThread: thread,
      projection: makeProjection([
        {
          id: "item-raw-file",
          type: "file_change",
          fileName: "apps/mobile/src/SyntheticView.tsx",
          additions: 12,
          deletions: 4,
          createdAt: "2026-12-01T11:59:45.000Z",
        },
        {
          id: "item-raw-cmd",
          type: "command_execution",
          input: "vp test run src/features/superbot/",
          exitCode: 0,
          output: "All checks green",
          createdAt: "2026-12-01T11:59:48.000Z",
        },
        {
          id: "item-raw-report",
          type: "assistant_message",
          text: [
            "## Synthetic Execution Audit",
            "Checked [SyntheticView.tsx](file:///Users/dev/synth/SyntheticView.tsx)",
            "- runId: run:88776655",
          ].join("\n"),
          createdAt: "2026-12-01T11:59:55.000Z",
        },
      ]),
      nowMs: NOW_MS,
    });

    expect(feed.headline).toBe("1 file updated · 1 command");
    expect(feed.headline).not.toContain("##");
    expect(feed.headline).not.toContain("file:///");
    expect(feed.headline).not.toContain("run:88776655");
    expect(feed.events).toHaveLength(3);
    expect(feed.events[0]).toMatchObject({
      badge: "report",
      summary: "Work report",
    });
    expect(feed.events[0]?.detail).toContain("## Synthetic Execution Audit");
    expect(feed.events[0]?.detail).toContain("run:88776655");
    expect(feed.events[1]?.badge).toBe("command");
    expect(feed.events[2]?.badge).toBe("file_change");
  });
});
