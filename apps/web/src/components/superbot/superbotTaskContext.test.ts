import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  buildSuperbotTurnPayload,
  deriveSuperbotTaskProgress,
  getSelectedSuperbotTask,
  resetSuperbotTaskContextForTests,
  resolveSuperbotTaskPickerState,
  selectSuperbotTask,
  type SuperbotTaskThreadLike,
} from "./superbotTaskContext";

const ENV_A = EnvironmentId.make("env:local");
const ENV_B = EnvironmentId.make("env:other");
const SUPERBOT_THREAD = ThreadId.make("thread:superbot");
const TASK_A = ThreadId.make("thread:task-a");
const TASK_B = ThreadId.make("thread:task-b");
const TASK_ARCHIVED = ThreadId.make("thread:task-archived");

function makeThread(
  overrides: Partial<SuperbotTaskThreadLike> & { readonly id: ThreadId; readonly title: string },
): SuperbotTaskThreadLike {
  return {
    environmentId: ENV_A,
    updatedAt: "2026-11-26T20:00:00.000Z",
    archivedAt: null,
    lineage: {
      rootThreadId: overrides.id,
      parentThreadId: null,
      parentTurnId: null,
      depth: 0,
      relation: "root",
      sideChat: false,
      providerNativeSubagent: false,
    } as never,
    runtime: {
      status: "idle",
    },
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    blockedOnThreadWait: false,
    ...overrides,
  };
}

afterEach(() => {
  resetSuperbotTaskContextForTests();
});

describe("superbotTaskContext", () => {
  it("derives compact progress labels accurately across active, attention, done, error, and idle states", () => {
    expect(
      deriveSuperbotTaskProgress(makeThread({ id: TASK_A, title: "A", hasPendingApprovals: true })),
    ).toEqual({ status: "waiting", label: "Needs approval", tone: "attention" });

    expect(
      deriveSuperbotTaskProgress(makeThread({ id: TASK_A, title: "A", hasPendingUserInput: true })),
    ).toEqual({ status: "waiting", label: "Needs input", tone: "attention" });

    expect(
      deriveSuperbotTaskProgress(
        makeThread({
          id: TASK_A,
          title: "A",
          runtime: { ...makeThread({ id: TASK_A, title: "A" }).runtime!, status: "running" },
        }),
      ),
    ).toEqual({ status: "running", label: "Running", tone: "running" });

    expect(
      deriveSuperbotTaskProgress(
        makeThread({
          id: TASK_A,
          title: "A",
          runtime: { ...makeThread({ id: TASK_A, title: "A" }).runtime!, status: "completed" },
        }),
      ),
    ).toEqual({ status: "completed", label: "Done", tone: "done" });

    expect(
      deriveSuperbotTaskProgress(
        makeThread({
          id: TASK_A,
          title: "A",
          runtime: { ...makeThread({ id: TASK_A, title: "A" }).runtime!, status: "failed" },
        }),
      ),
    ).toEqual({ status: "failed", label: "Failed", tone: "error" });
  });

  it("filters out Superbot's own conversation, archived threads, side chats, subagents, and foreign environments", () => {
    const activeThreads = [
      makeThread({ id: SUPERBOT_THREAD, title: "Superbot Main" }),
      makeThread({
        id: TASK_A,
        title: "Deploy API",
        updatedAt: "2026-11-26T20:01:00.000Z",
        runtime: { ...makeThread({ id: TASK_A, title: "Deploy API" }).runtime!, status: "running" },
      }),
      makeThread({
        id: TASK_B,
        title: "Fix tests",
        updatedAt: "2026-11-26T20:02:00.000Z",
        runtime: {
          ...makeThread({ id: TASK_B, title: "Fix tests" }).runtime!,
          status: "completed",
        },
      }),
      makeThread({
        id: TASK_ARCHIVED,
        title: "Old work",
        archivedAt: "2026-11-26T19:00:00.000Z",
      }),
      makeThread({
        id: ThreadId.make("thread:foreign"),
        title: "Other env thread",
        environmentId: ENV_B,
      }),
      makeThread({
        id: ThreadId.make("thread:side"),
        title: "Side chat",
        lineage: {
          rootThreadId: TASK_A,
          parentThreadId: TASK_A,
          parentTurnId: null,
          depth: 1,
          relation: "child",
          sideChat: true,
        } as never,
      }),
    ];

    const state = resolveSuperbotTaskPickerState({
      environmentId: ENV_A,
      canRead: true,
      shellStatus: "live",
      hasShellSnapshot: true,
      activeThreads,
      selected: null,
      conversationThreadId: SUPERBOT_THREAD,
    });

    expect(state.status).toBe("ready");
    expect(state.selection).toEqual({ kind: "none" });
    expect(state.options.map((option) => option.threadId)).toEqual([TASK_B, TASK_A]);
  });

  it("reports loading, empty, unauthorized, archived, and unavailable selection states without leaking stale context", () => {
    const loading = resolveSuperbotTaskPickerState({
      environmentId: ENV_A,
      canRead: true,
      shellStatus: "synchronizing",
      hasShellSnapshot: false,
      activeThreads: [],
      selected: { environmentId: ENV_A, threadId: TASK_A, title: "Deploy API" },
    });
    expect(loading.status).toBe("loading");
    expect(loading.selection).toEqual({ kind: "loading", threadId: TASK_A, title: "Deploy API" });
    expect(
      buildSuperbotTurnPayload({ text: "Status?", selection: loading.selection }).context,
    ).toBeUndefined();

    const unauthorized = resolveSuperbotTaskPickerState({
      environmentId: ENV_A,
      canRead: false,
      shellStatus: "live",
      hasShellSnapshot: true,
      activeThreads: [makeThread({ id: TASK_A, title: "Deploy API" })],
      selected: { environmentId: ENV_A, threadId: TASK_A, title: "Deploy API" },
    });
    expect(unauthorized.status).toBe("unauthorized");
    expect(unauthorized.selection).toEqual({
      kind: "unavailable",
      threadId: TASK_A,
      title: "Deploy API",
      reason: "unauthorized",
    });
    expect(
      buildSuperbotTurnPayload({ text: "Status?", selection: unauthorized.selection }).context,
    ).toBeUndefined();

    const archived = resolveSuperbotTaskPickerState({
      environmentId: ENV_A,
      canRead: true,
      shellStatus: "live",
      hasShellSnapshot: true,
      activeThreads: [],
      archivedThreadIds: new Set([TASK_ARCHIVED]),
      selected: { environmentId: ENV_A, threadId: TASK_ARCHIVED, title: "Old work" },
    });
    expect(archived.status).toBe("empty");
    expect(archived.selection).toEqual({
      kind: "archived",
      threadId: TASK_ARCHIVED,
      title: "Old work",
    });
    expect(
      buildSuperbotTurnPayload({ text: "Status?", selection: archived.selection }).context,
    ).toBeUndefined();

    const unavailable = resolveSuperbotTaskPickerState({
      environmentId: ENV_A,
      canRead: true,
      shellStatus: "live",
      hasShellSnapshot: true,
      activeThreads: [],
      selected: { environmentId: ENV_A, threadId: TASK_A, title: "Deleted work" },
    });
    expect(unavailable.selection).toEqual({
      kind: "unavailable",
      threadId: TASK_A,
      title: "Deleted work",
      reason: "unavailable",
    });
    expect(
      buildSuperbotTurnPayload({ text: "Status?", selection: unavailable.selection }).context,
    ).toBeUndefined();
  });

  it("captures immutable context per turn so switching threads concurrently never retargets an earlier turn", () => {
    const activeThreads = [
      makeThread({ id: TASK_A, title: "Task A" }),
      makeThread({ id: TASK_B, title: "Task B" }),
    ];

    selectSuperbotTask({ environmentId: ENV_A, threadId: TASK_A, title: "Task A" });
    const stateA = resolveSuperbotTaskPickerState({
      environmentId: ENV_A,
      canRead: true,
      shellStatus: "live",
      hasShellSnapshot: true,
      activeThreads,
      selected: getSelectedSuperbotTask(),
    });
    const turn1Payload = buildSuperbotTurnPayload({
      text: "How is A?",
      selection: stateA.selection,
    });

    // Switch selection while Turn 1 is still in flight.
    selectSuperbotTask({ environmentId: ENV_A, threadId: TASK_B, title: "Task B" });
    const stateB = resolveSuperbotTaskPickerState({
      environmentId: ENV_A,
      canRead: true,
      shellStatus: "live",
      hasShellSnapshot: true,
      activeThreads,
      selected: getSelectedSuperbotTask(),
    });
    const turn2Payload = buildSuperbotTurnPayload({
      text: "How is B?",
      selection: stateB.selection,
    });

    expect(turn1Payload.context?.records).toHaveLength(1);
    expect(turn1Payload.context?.records[0]).toMatchObject({
      threadId: TASK_A,
      scopeMode: "superbot-task",
    });
    expect(turn2Payload.context?.records).toHaveLength(1);
    expect(turn2Payload.context?.records[0]).toMatchObject({
      threadId: TASK_B,
      scopeMode: "superbot-task",
    });
  });
});
