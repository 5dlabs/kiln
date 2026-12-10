import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  buildSuperbotTurnPayload,
  collectConfiguredSuperbotThreadIds,
  DEFAULT_SUPERBOT_TASK_FILTER,
  deriveSuperbotProjectFilters,
  deriveSuperbotStatusFilters,
  filterSuperbotTaskOptions,
  isConfiguredSuperbotThreadId,
  resolveSuperbotConversationThreadId,
  resolveSuperbotTaskPickerState,
  type SuperbotTaskProjectLike,
  type SuperbotTaskThreadLike,
} from "./superbotTaskPicker.ts";

const ENV_LOCAL = EnvironmentId.make("env:local");
const ENV_OTHER = EnvironmentId.make("env:other");
const PROJECT_MONO = ProjectId.make("project:monorepo");
const PROJECT_WEB = ProjectId.make("project:t3code");
const PROJECT_EMPTY = ProjectId.make("project:empty-repo");
const SUPERBOT_THREAD = ThreadId.make("thread:superbot-stable");
const VOICE_ROUTER = ThreadId.make("thread:voice-router");
const THREAD_FAILED_MONO = ThreadId.make("thread:failed-mono");
const THREAD_DONE_MONO = ThreadId.make("thread:done-mono");
const THREAD_IDLE_WEB = ThreadId.make("thread:idle-web");
const THREAD_RUNNING_WEB = ThreadId.make("thread:running-web");
const THREAD_STOPPED_WEB = ThreadId.make("thread:stopped-web");

const PROJECTS: ReadonlyArray<SuperbotTaskProjectLike> = [
  { environmentId: ENV_LOCAL, id: PROJECT_WEB, name: "t3code" },
  { environmentId: ENV_LOCAL, id: PROJECT_MONO, name: "monorepo" },
  { environmentId: ENV_LOCAL, id: PROJECT_EMPTY, name: "empty-repo" },
  { environmentId: ENV_OTHER, id: ProjectId.make("project:remote"), name: "remote-only" },
];

function makeThread(
  overrides: Partial<SuperbotTaskThreadLike> & {
    readonly id: ThreadId;
    readonly title: string;
    readonly projectId: ProjectId;
  },
): SuperbotTaskThreadLike {
  return {
    environmentId: ENV_LOCAL,
    updatedAt: "2026-11-27T10:00:00.000Z",
    archivedAt: null,
    lineage: { sideChat: false },
    runtime: { status: "idle" },
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    blockedOnThreadWait: false,
    ...overrides,
  };
}

const THREADS: ReadonlyArray<SuperbotTaskThreadLike> = [
  makeThread({
    id: SUPERBOT_THREAD,
    projectId: PROJECT_WEB,
    title: "Superbot",
    updatedAt: "2026-11-27T10:10:00.000Z",
  }),
  makeThread({
    id: THREAD_FAILED_MONO,
    projectId: PROJECT_MONO,
    title: "Build pipeline failure",
    updatedAt: "2026-11-27T10:05:00.000Z",
    runtime: { status: "failed" },
  }),
  makeThread({
    id: THREAD_DONE_MONO,
    projectId: PROJECT_MONO,
    title: "Release notes done",
    updatedAt: "2026-11-27T10:04:00.000Z",
    runtime: { status: "completed" },
  }),
  makeThread({
    id: THREAD_IDLE_WEB,
    projectId: PROJECT_WEB,
    title: "Draft backlog review",
    updatedAt: "2026-11-27T10:03:00.000Z",
    runtime: { status: "idle" },
  }),
  makeThread({
    id: THREAD_RUNNING_WEB,
    projectId: PROJECT_WEB,
    title: "Deploy API gateway",
    updatedAt: "2026-11-27T10:06:00.000Z",
    runtime: { status: "running" },
  }),
  makeThread({
    id: THREAD_STOPPED_WEB,
    projectId: PROJECT_WEB,
    title: "Aborted migration",
    updatedAt: "2026-11-27T10:02:00.000Z",
    runtime: { status: "interrupted" },
  }),
];

describe("shared superbotTaskPicker contract & test vectors", () => {
  it("resolves eligible options with project metadata and exposes existing statuses without invented mappings", () => {
    const state = resolveSuperbotTaskPickerState({
      environmentId: ENV_LOCAL,
      canRead: true,
      shellStatus: "live",
      hasShellSnapshot: true,
      activeThreads: THREADS,
      projects: PROJECTS,
      selected: null,
      conversationThreadId: SUPERBOT_THREAD,
    });

    expect(state.status).toBe("ready");
    expect(state.options.map((o) => o.threadId)).toEqual([
      THREAD_RUNNING_WEB,
      THREAD_FAILED_MONO,
      THREAD_DONE_MONO,
      THREAD_IDLE_WEB,
      THREAD_STOPPED_WEB,
    ]);
    expect(state.options.find((o) => o.threadId === THREAD_FAILED_MONO)?.projectName).toBe(
      "monorepo",
    );

    // Core existing statuses + dynamic existing statuses present (interrupted -> Stopped).
    const statusFilters = deriveSuperbotStatusFilters(state.options);
    expect(statusFilters.map((entry) => [entry.status, entry.label])).toEqual([
      ["running", "Running"],
      ["waiting", "Waiting"],
      ["completed", "Done"],
      ["idle", "Idle"],
      ["failed", "Failed"],
      ["interrupted", "Stopped"],
    ]);

    // Project filters include only local environment projects sorted by name.
    expect(deriveSuperbotProjectFilters(state.options, PROJECTS, ENV_LOCAL)).toEqual([
      { id: PROJECT_EMPTY, name: "empty-repo" },
      { id: PROJECT_MONO, name: "monorepo" },
      { id: PROJECT_WEB, name: "t3code" },
    ]);
  });

  it("combines Status, Project, and Search with AND semantics, clears independently, and reports honest empty results", () => {
    const state = resolveSuperbotTaskPickerState({
      environmentId: ENV_LOCAL,
      canRead: true,
      shellStatus: "live",
      hasShellSnapshot: true,
      activeThreads: THREADS,
      projects: PROJECTS,
      selected: {
        environmentId: ENV_LOCAL,
        threadId: THREAD_RUNNING_WEB,
        title: "Deploy API gateway",
      },
      conversationThreadId: SUPERBOT_THREAD,
    });

    // Default (All status, All projects, empty query) returns all options.
    const unfiltered = filterSuperbotTaskOptions(
      state.options,
      DEFAULT_SUPERBOT_TASK_FILTER,
      THREAD_RUNNING_WEB,
    );
    expect(unfiltered.options).toHaveLength(5);
    expect(unfiltered.hasActiveFilters).toBe(false);
    expect(unfiltered.selectedHiddenByFilters).toBe(false);

    // Status (Failed) AND Project (monorepo)
    const failedMono = filterSuperbotTaskOptions(
      state.options,
      { query: "", status: "failed", projectId: PROJECT_MONO },
      THREAD_RUNNING_WEB,
    );
    expect(failedMono.options.map((o) => o.threadId)).toEqual([THREAD_FAILED_MONO]);
    expect(failedMono.hasActiveStatus).toBe(true);
    expect(failedMono.hasActiveProject).toBe(true);
    expect(failedMono.selectedHiddenByFilters).toBe(true);

    // Selected-task payload remains strictly intact even while filters hide the selected task.
    const payload = buildSuperbotTurnPayload({
      text: "Where are we at?",
      selection: state.selection,
    });
    expect(payload.context?.records).toEqual([
      expect.objectContaining({
        threadId: THREAD_RUNNING_WEB,
        scopeMode: "superbot-task",
      }),
    ]);

    // Clearing Status independently keeps Project (monorepo) active.
    const allMono = filterSuperbotTaskOptions(
      state.options,
      { query: "", status: null, projectId: PROJECT_MONO },
      THREAD_RUNNING_WEB,
    );
    expect(allMono.options.map((o) => o.threadId)).toEqual([THREAD_FAILED_MONO, THREAD_DONE_MONO]);
    expect(allMono.hasActiveStatus).toBe(false);
    expect(allMono.hasActiveProject).toBe(true);

    // Combining Status + Project + Search with AND
    const narrowMatch = filterSuperbotTaskOptions(
      state.options,
      { query: "pipeline", status: "failed", projectId: PROJECT_MONO },
      THREAD_RUNNING_WEB,
    );
    expect(narrowMatch.options.map((o) => o.threadId)).toEqual([THREAD_FAILED_MONO]);

    // Honest empty result for non-matching AND combination (Failed + t3code).
    const emptyCombo = filterSuperbotTaskOptions(
      state.options,
      { query: "", status: "failed", projectId: PROJECT_WEB },
      THREAD_RUNNING_WEB,
    );
    expect(emptyCombo.options).toEqual([]);
    expect(emptyCombo.hasActiveFilters).toBe(true);
  });

  it("keeps Super Thread identity pinned to superbotThreadId independent of voice targets", () => {
    expect(
      resolveSuperbotConversationThreadId({
        superbotThreadId: SUPERBOT_THREAD,
        voiceRouterThreadId: VOICE_ROUTER,
      }),
    ).toBe(SUPERBOT_THREAD);

    expect(
      resolveSuperbotConversationThreadId({
        superbotThreadId: null,
        provisionedThreadId: SUPERBOT_THREAD,
        voiceRouterThreadId: VOICE_ROUTER,
      }),
    ).toBe(SUPERBOT_THREAD);

    expect(
      resolveSuperbotConversationThreadId({
        superbotThreadId: null,
        voiceRouterThreadId: VOICE_ROUTER,
      }),
    ).toBe(VOICE_ROUTER);

    expect(
      resolveSuperbotConversationThreadId({
        superbotThreadId: SUPERBOT_THREAD,
        voiceRouterThreadId: VOICE_ROUTER,
        unavailableThreadIds: new Set([SUPERBOT_THREAD]),
      }),
    ).toBe(VOICE_ROUTER);

    expect(
      resolveSuperbotConversationThreadId({
        superbotThreadId: null,
        voiceRouterThreadId: null,
      }),
    ).toBeNull();
  });

  it("isolates per-project Superbot thread identity and excludes all configured Superbot threads from task options", () => {
    const webSuperbot = ThreadId.make("thread:superbot-web");
    const monoSuperbot = ThreadId.make("thread:superbot-mono");
    const byProject = {
      [PROJECT_WEB]: webSuperbot,
      [PROJECT_MONO]: monoSuperbot,
    };

    expect(
      resolveSuperbotConversationThreadId({
        projectId: PROJECT_WEB,
        superbotThreadIdsByProject: byProject,
        superbotThreadId: SUPERBOT_THREAD,
        voiceRouterThreadId: VOICE_ROUTER,
      }),
    ).toBe(webSuperbot);

    // Project without an entry must never leak global or another project's Superbot thread.
    expect(
      resolveSuperbotConversationThreadId({
        projectId: PROJECT_EMPTY,
        superbotThreadIdsByProject: byProject,
        superbotThreadId: SUPERBOT_THREAD,
        voiceRouterThreadId: VOICE_ROUTER,
      }),
    ).toBeNull();

    const settings = {
      superbotThreadId: SUPERBOT_THREAD,
      voiceRouterThreadId: VOICE_ROUTER,
      superbotThreadIdsByProject: byProject,
    };
    expect(isConfiguredSuperbotThreadId(settings, webSuperbot)).toBe(true);
    expect(isConfiguredSuperbotThreadId(settings, monoSuperbot)).toBe(true);
    expect(isConfiguredSuperbotThreadId(settings, THREAD_RUNNING_WEB)).toBe(false);

    const excluded = collectConfiguredSuperbotThreadIds(settings);
    const picker = resolveSuperbotTaskPickerState({
      environmentId: ENV_LOCAL,
      canRead: true,
      shellStatus: "ready",
      hasShellSnapshot: true,
      activeThreads: [
        makeThread({ id: webSuperbot, projectId: PROJECT_WEB, title: "Superbot · t3code" }),
        makeThread({ id: monoSuperbot, projectId: PROJECT_MONO, title: "Superbot · monorepo" }),
        makeThread({ id: THREAD_RUNNING_WEB, projectId: PROJECT_WEB, title: "Build feature" }),
      ],
      projects: PROJECTS,
      selected: null,
      conversationThreadId: webSuperbot,
      excludedThreadIds: excluded,
    });
    expect(picker.options.map((option) => option.threadId)).toEqual([THREAD_RUNNING_WEB]);
  });

  it("skips non-live IDs via liveThreadIds/isLiveThread and falls back to superbotThreadIdsByProject in global scope", () => {
    const deadGlobal = ThreadId.make("mcp:launch:dead-global");
    const deadVoiceRouter = ThreadId.make("mcp:launch:dead-voice-router");
    const deadProjectSuperbot = ThreadId.make("superbot:project:dead");
    const liveProjectSuperbot = ThreadId.make("superbot:project:live");
    const byProject = {
      [PROJECT_WEB]: deadProjectSuperbot,
      [PROJECT_MONO]: liveProjectSuperbot,
    };

    // Dead global IDs with unavailableThreadIds fall back to the first live per-project entry.
    expect(
      resolveSuperbotConversationThreadId({
        superbotThreadId: deadGlobal,
        voiceRouterThreadId: deadVoiceRouter,
        superbotThreadIdsByProject: byProject,
        unavailableThreadIds: new Set([deadGlobal, deadVoiceRouter, deadProjectSuperbot]),
      }),
    ).toBe(liveProjectSuperbot);

    // Absent global IDs fall back to superbotThreadIdsByProject filtered by liveThreadIds.
    expect(
      resolveSuperbotConversationThreadId({
        superbotThreadId: null,
        voiceRouterThreadId: null,
        superbotThreadIdsByProject: byProject,
        liveThreadIds: new Set([liveProjectSuperbot]),
      }),
    ).toBe(liveProjectSuperbot);

    // Dead global IDs skipped via isLiveThread predicate fall back to the first live project entry.
    expect(
      resolveSuperbotConversationThreadId({
        superbotThreadId: deadGlobal,
        voiceRouterThreadId: deadVoiceRouter,
        superbotThreadIdsByProject: byProject,
        isLiveThread: (id) => id === liveProjectSuperbot,
      }),
    ).toBe(liveProjectSuperbot);

    // Explicit projectId still enforces strict per-project isolation even when its thread is dead.
    expect(
      resolveSuperbotConversationThreadId({
        projectId: PROJECT_WEB,
        superbotThreadId: SUPERBOT_THREAD,
        voiceRouterThreadId: VOICE_ROUTER,
        superbotThreadIdsByProject: byProject,
        liveThreadIds: new Set([SUPERBOT_THREAD, VOICE_ROUTER, liveProjectSuperbot]),
      }),
    ).toBeNull();
  });
});
