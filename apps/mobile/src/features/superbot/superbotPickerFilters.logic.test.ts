import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2RunStatus,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  deriveSuperbotProjectFilterOptions,
  deriveSuperbotStatusFilterOptions,
  filterSuperbotPickerThreads,
  resolveSuperbotThreadStatus,
  scopedProjectKey,
  type SuperbotFilterableProject,
  type SuperbotFilterableThread,
} from "./superbotPickerFilters.logic";

const ENV_MINI = EnvironmentId.make("env-mini");
const ENV_CLOUD = EnvironmentId.make("env-cloud");
const PROJ_MONOREPO = ProjectId.make("proj-monorepo");
const PROJ_MOBILE = ProjectId.make("proj-mobile");
const PROJ_ARCHIVED = ProjectId.make("proj-archived");

function makeThread(input: {
  readonly id: string;
  readonly environmentId?: EnvironmentId;
  readonly projectId?: ProjectId;
  readonly title: string;
  readonly runtimeStatus?: OrchestrationV2RunStatus | "idle";
  readonly latestRunStatus?: OrchestrationV2RunStatus;
  readonly turnEnded?: boolean;
  readonly lastError?: string | null;
  readonly hasPendingApprovals?: boolean;
  readonly hasPendingUserInput?: boolean;
  readonly providerInstanceId?: string;
}): SuperbotFilterableThread {
  const providerInstanceId = ProviderInstanceId.make(input.providerInstanceId ?? "codex");
  return {
    environmentId: input.environmentId ?? ENV_MINI,
    id: ThreadId.make(input.id),
    projectId: input.projectId ?? PROJ_MONOREPO,
    title: input.title,
    providerInstanceId,
    hasPendingApprovals: input.hasPendingApprovals ?? false,
    hasPendingUserInput: input.hasPendingUserInput ?? false,
    runtime:
      input.runtimeStatus !== undefined || input.lastError !== undefined
        ? {
            status: input.runtimeStatus ?? "idle",
            activeRunId: null,
            providerInstanceId,
            providerName: null,
            lastError: input.lastError ?? null,
            updatedAt: "2026-11-27T12:00:00.000Z",
          }
        : null,
    latestRun:
      input.latestRunStatus !== undefined
        ? {
            runId: RunId.make(`run-${input.id}`),
            status: input.latestRunStatus,
            requestedAt: "2026-11-27T12:00:00.000Z",
            startedAt: "2026-11-27T12:00:00.000Z",
            completedAt: null,
            assistantMessageId: null,
            ...(input.turnEnded ? { turnEnded: true } : {}),
          }
        : null,
  };
}

function makeProject(input: {
  readonly id: ProjectId;
  readonly title: string;
  readonly environmentId?: EnvironmentId;
  readonly archivedAt?: string | null;
}): SuperbotFilterableProject {
  return {
    environmentId: input.environmentId ?? ENV_MINI,
    id: input.id,
    title: input.title as SuperbotFilterableProject["title"],
    archivedAt: (input.archivedAt ?? null) as SuperbotFilterableProject["archivedAt"],
  };
}

describe("resolveSuperbotThreadStatus", () => {
  it("maps real orchestration states without inventing synthetic mappings", () => {
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-waiting", title: "Approval", hasPendingApprovals: true }),
      ),
    ).toBe("waiting");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-input", title: "Question", hasPendingUserInput: true }),
      ),
    ).toBe("waiting");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-running", title: "Working", runtimeStatus: "running" }),
      ),
    ).toBe("running");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-starting", title: "Booting", runtimeStatus: "starting" }),
      ),
    ).toBe("starting");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-preparing", title: "Preparing", latestRunStatus: "preparing" }),
      ),
    ).toBe("preparing");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-queued", title: "Queued", latestRunStatus: "queued" }),
      ),
    ).toBe("queued");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-failed-run", title: "Failed run", latestRunStatus: "failed" }),
      ),
    ).toBe("failed");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-failed-err", title: "Runtime err", lastError: "Timed out" }),
      ),
    ).toBe("failed");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-done", title: "Done", latestRunStatus: "completed" }),
      ),
    ).toBe("completed");
    expect(
      resolveSuperbotThreadStatus(
        makeThread({ id: "t-stopped", title: "Cancelled", latestRunStatus: "cancelled" }),
      ),
    ).toBe("interrupted");
    expect(resolveSuperbotThreadStatus(makeThread({ id: "t-idle", title: "Fresh" }))).toBe("idle");
  });
});

describe("deriveSuperbotStatusFilterOptions", () => {
  it("always exposes Running, Waiting, Done, Idle, and Failed plus extra statuses present in threads", () => {
    const threads = [
      makeThread({ id: "t1", title: "Failed build", latestRunStatus: "failed" }),
      makeThread({ id: "t2", title: "Finished refactor", latestRunStatus: "completed" }),
      makeThread({ id: "t3", title: "Queued check", latestRunStatus: "queued" }),
    ];

    const options = deriveSuperbotStatusFilterOptions(threads);
    expect(options.map((opt) => [opt.value, opt.label, opt.count])).toEqual([
      ["running", "Running", 0],
      ["waiting", "Waiting", 0],
      ["completed", "Done", 1],
      ["idle", "Idle", 0],
      ["failed", "Failed", 1],
      ["queued", "Queued", 1],
    ]);
  });

  it("keeps an active extra status visible even if its thread transitions away", () => {
    const options = deriveSuperbotStatusFilterOptions([], "interrupted");
    expect(options.some((opt) => opt.value === "interrupted" && opt.label === "Stopped")).toBe(
      true,
    );
  });
});

describe("deriveSuperbotProjectFilterOptions", () => {
  it("builds a deterministic sorted list of existing projects and disambiguates duplicate names across environments", () => {
    const projects = [
      makeProject({ id: PROJ_MOBILE, title: "mobile-app" }),
      makeProject({ id: PROJ_MONOREPO, title: "monorepo", environmentId: ENV_MINI }),
      makeProject({ id: PROJ_MONOREPO, title: "monorepo", environmentId: ENV_CLOUD }),
      makeProject({
        id: PROJ_ARCHIVED,
        title: "archived-empty",
        archivedAt: "2026-11-01T00:00:00.000Z",
      }),
    ];
    const threads = [
      makeThread({ id: "t1", projectId: PROJ_MONOREPO, title: "Fix CI" }),
      makeThread({
        id: "t2",
        environmentId: ENV_CLOUD,
        projectId: PROJ_MONOREPO,
        title: "Cloud deploy",
      }),
    ];
    const envLabels = new Map<EnvironmentId, string>([
      [ENV_MINI, "Mac Mini"],
      [ENV_CLOUD, "Cloud"],
    ]);

    const options = deriveSuperbotProjectFilterOptions({
      projects,
      threads,
      environmentLabelById: envLabels,
    });

    expect(options.map((opt) => [opt.label, opt.count])).toEqual([
      ["mobile-app", 0],
      ["monorepo · Cloud", 1],
      ["monorepo · Mac Mini", 1],
    ]);
  });
});

describe("filterSuperbotPickerThreads", () => {
  const threads = [
    makeThread({
      id: "t-failed-mono",
      projectId: PROJ_MONOREPO,
      title: "Fix lint failures",
      latestRunStatus: "failed",
    }),
    makeThread({
      id: "t-done-mono",
      projectId: PROJ_MONOREPO,
      title: "Ship picker filters",
      latestRunStatus: "completed",
    }),
    makeThread({
      id: "t-failed-mobile",
      projectId: PROJ_MOBILE,
      title: "Expo Go smoke path",
      latestRunStatus: "failed",
    }),
    makeThread({
      id: "t-idle-mobile",
      projectId: PROJ_MOBILE,
      title: "Draft ideas",
    }),
  ];

  const projectNames = new Map<string, string>([
    [scopedProjectKey(ENV_MINI, PROJ_MONOREPO), "monorepo"],
    [scopedProjectKey(ENV_MINI, PROJ_MOBILE), "mobile-app"],
  ]);

  it("defaults to All and returns all threads unchanged", () => {
    const result = filterSuperbotPickerThreads({
      threads,
      statusFilter: null,
      projectFilterKey: null,
    });
    expect(result.hasActiveFilters).toBe(false);
    expect(result.selectedHiddenByFilters).toBe(false);
    expect(result.threads.map((t) => t.id)).toEqual([
      "t-failed-mono",
      "t-done-mono",
      "t-failed-mobile",
      "t-idle-mobile",
    ]);
  });

  it("combines Status and Project with AND semantics", () => {
    const result = filterSuperbotPickerThreads({
      threads,
      statusFilter: "failed",
      projectFilterKey: scopedProjectKey(ENV_MINI, PROJ_MONOREPO),
      projectNameByKey: projectNames,
    });
    expect(result.hasActiveFilters).toBe(true);
    expect(result.threads.map((t) => t.id)).toEqual(["t-failed-mono"]);
  });

  it("combines Status, Project, and Search with AND semantics", () => {
    const result = filterSuperbotPickerThreads({
      threads,
      statusFilter: "failed",
      projectFilterKey: scopedProjectKey(ENV_MINI, PROJ_MONOREPO),
      searchQuery: "lint",
      projectNameByKey: projectNames,
    });
    expect(result.threads.map((t) => t.id)).toEqual(["t-failed-mono"]);

    const empty = filterSuperbotPickerThreads({
      threads,
      statusFilter: "failed",
      projectFilterKey: scopedProjectKey(ENV_MINI, PROJ_MONOREPO),
      searchQuery: "expo",
      projectNameByKey: projectNames,
    });
    expect(empty.threads).toEqual([]);
  });

  it("returns honest empty results and flags selectedHiddenByFilters without clearing selected task", () => {
    const selectedKey = scopedThreadKey(ENV_MINI, ThreadId.make("t-done-mono"));
    const result = filterSuperbotPickerThreads({
      threads,
      statusFilter: "idle",
      projectFilterKey: scopedProjectKey(ENV_MINI, PROJ_MONOREPO),
      selectedKey,
      projectNameByKey: projectNames,
    });
    expect(result.hasActiveFilters).toBe(true);
    expect(result.threads).toEqual([]);
    expect(result.selectedHiddenByFilters).toBe(true);
  });

  it("clears Status and Project independently", () => {
    const onlyProject = filterSuperbotPickerThreads({
      threads,
      statusFilter: null,
      projectFilterKey: scopedProjectKey(ENV_MINI, PROJ_MONOREPO),
      projectNameByKey: projectNames,
    });
    expect(onlyProject.threads.map((t) => t.id)).toEqual(["t-failed-mono", "t-done-mono"]);

    const onlyStatus = filterSuperbotPickerThreads({
      threads,
      statusFilter: "failed",
      projectFilterKey: null,
      projectNameByKey: projectNames,
    });
    expect(onlyStatus.threads.map((t) => t.id)).toEqual(["t-failed-mono", "t-failed-mobile"]);
  });
});
