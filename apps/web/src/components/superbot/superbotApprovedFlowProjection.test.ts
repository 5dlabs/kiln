import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { DateTime } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  deriveProjectScopeSummary,
  projectApprovedConversationItems,
  projectSelectedThreadUpdates,
} from "./superbotApprovedFlowProjection";
import { resolveSuperbotTaskPickerState } from "./superbotTaskContext";

const ENV_ID = EnvironmentId.make("env-approved-flow");
const SUPERBOT_ID = ThreadId.make("thread-superbot");
const TASK_A_ID = ThreadId.make("thread-mobile-ui");
const TASK_B_ID = ThreadId.make("thread-voice-timing");
const TASK_C_ID = ThreadId.make("thread-desktop-polish");
const PROJECT_A = ProjectId.make("proj-t3superbot");
const PROJECT_B = ProjectId.make("proj-infra");

describe("superbotApprovedFlowProjection", () => {
  it("keeps human paths but withholds reports, audit IDs, and unattributed injections", () => {
    const items = projectApprovedConversationItems({
      conversationThreadId: SUPERBOT_ID,
      knownThreadTitlesById: new Map([[TASK_A_ID, "Mobile review"]]),
      voiceTargetsSuperbot: true,
      durableMessages: [
        {
          id: "human",
          role: "user",
          text: "Read `/Users/dev/example.ts`.\n\n[Context](t3-context://v1/123)",
          streaming: false,
        },
        {
          id: "report",
          role: "assistant",
          text: "## Verification Report\n[file](file:///Users/dev/example.ts)",
          streaming: false,
        },
        {
          id: "injected",
          role: "user",
          createdBy: "agent",
          creationSource: "mcp",
          text: "Not human speech",
          streaming: false,
        },
        {
          id: "unattributed",
          role: "user",
          createdBy: "agent",
          notification: { summary: "Done" },
          text: "Unknown provenance",
          streaming: false,
        },
        {
          id: "thread",
          role: "user",
          createdBy: "agent",
          senderThreadId: TASK_A_ID,
          text: "The layout checks passed.",
          streaming: false,
        },
      ],
      liveTranscript: [
        {
          id: "live-audit",
          role: "assistant",
          text: "runId: run:12345",
          final: true,
          timestamp: 0,
        },
      ],
    });
    expect(items.map(({ id, speakerLabel, text }) => [id, speakerLabel, text])).toEqual([
      ["human", "You", "Read `/Users/dev/example.ts`."],
      ["thread", "Mobile review", "The layout checks passed."],
    ]);
  });

  it("preserves You, Superbot, and retained originating thread attribution without leaking raw work items", () => {
    const knownTitles = new Map<ThreadId, string>([
      [TASK_A_ID, "Mobile UI review"],
      [TASK_B_ID, "Voice timing"],
    ]);

    const items = projectApprovedConversationItems({
      conversationThreadId: SUPERBOT_ID,
      knownThreadTitlesById: knownTitles,
      voiceTargetsSuperbot: true,
      durableMessages: [
        {
          id: MessageId.make("m1"),
          role: "user",
          text: "[voice] Ask Mobile UI review to check the iPhone layout.",
          streaming: false,
          createdAt: "2026-12-01T16:41:00.000Z",
        },
        {
          id: MessageId.make("m2"),
          role: "assistant",
          text: "I asked Mobile UI review to inspect the iPhone layout.",
          streaming: false,
          createdAt: "2026-12-01T16:41:05.000Z",
        },
        {
          id: MessageId.make("m3"),
          role: "user",
          text: "Delegated task [completed]: The iPhone layout checks passed.",
          streaming: false,
          createdBy: "agent",
          creationSource: "server",
          senderThreadId: TASK_A_ID,
          notification: { summary: 'Delegated task "Mobile UI review" completed' },
          createdAt: "2026-12-01T16:41:20.000Z",
        },
      ],
      liveTranscript: [
        // Duplicate of persisted message must deduplicate cleanly.
        {
          id: "live-dup",
          role: "user",
          text: "Ask Mobile UI review to check the iPhone layout.",
          final: true,
          timestamp: Date.parse("2026-12-01T16:41:00.000Z"),
        },
        // Unpersisted live turn appends cleanly.
        {
          id: "live-new",
          role: "assistant",
          text: "Great, next I can check Voice timing.",
          final: true,
          timestamp: Date.parse("2026-12-01T16:41:30.000Z"),
        },
      ],
    });

    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({
      speakerKind: "human",
      speakerLabel: "You",
      text: "Ask Mobile UI review to check the iPhone layout.",
    });
    expect(items[1]).toMatchObject({
      speakerKind: "superbot",
      speakerLabel: "Lens-Rig",
      text: "I asked Mobile UI review to inspect the iPhone layout.",
    });
    expect(items[2]).toMatchObject({
      speakerKind: "thread",
      speakerLabel: "Mobile UI review",
      originThreadId: TASK_A_ID,
      text: "The iPhone layout checks passed.",
    });
    expect(items[3]).toMatchObject({
      speakerKind: "superbot",
      speakerLabel: "Lens-Rig",
      text: "Great, next I can check Voice timing.",
    });
  });

  it("projects real selected-thread turn items into plain-language collapsed tiles with exact detail lines only on expansion", () => {
    const nowMs = Date.parse("2026-12-01T16:42:00.000Z");
    const runId = RunId.make("run-mobile-1");
    const createdAt = DateTime.makeUnsafe("2026-12-01T16:41:46.000Z");

    const turnItems = [
      {
        id: TurnItemId.make("item-file-1"),
        threadId: TASK_A_ID,
        runId,
        nodeId: null,
        startedAt: createdAt,
        completedAt: createdAt,
        type: "file_change",
        fileName: "SuperbotRouteScreen.tsx",
        additions: 14,
        deletions: 3,
      },
      {
        id: TurnItemId.make("item-cmd-1"),
        threadId: TASK_A_ID,
        runId,
        nodeId: null,
        startedAt: createdAt,
        completedAt: createdAt,
        type: "command_execution",
        input: "pnpm test:layout --filter mobile",
        exitCode: 0,
      },
    ] as unknown as ReadonlyArray<OrchestrationV2TurnItem>;

    const tiles = projectSelectedThreadUpdates({
      nowMs,
      selectedTask: {
        environmentId: ENV_ID,
        threadId: TASK_A_ID,
        projectId: PROJECT_A,
        projectName: "t3superbot",
        title: "Mobile UI review",
        updatedAt: "2026-12-01T16:41:46.000Z",
        progress: { status: "running", label: "Running", tone: "running" },
      },
      projection: {
        messages: [
          {
            id: MessageId.make("tm-1"),
            role: "assistant",
            runId,
            text: "I'm checking the iPhone layout. All responsive breakpoints look clean.",
            streaming: false,
            createdAt: "2026-12-01T16:41:46.000Z",
            updatedAt: "2026-12-01T16:41:46.000Z",
          },
        ],
        turnItems,
      },
    });

    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({
      threadId: TASK_A_ID,
      threadTitle: "Mobile UI review",
      headline: "I'm checking the iPhone layout.",
      ageLabel: "14s ago",
    });
    expect(tiles[0]?.detailLines).toEqual([
      {
        id: "item-file-1",
        kind: "file",
        label: "edit_file",
        detail: "SuperbotRouteScreen.tsx (+14/-3)",
      },
      {
        id: "item-cmd-1",
        kind: "command",
        label: "run_command",
        detail: "pnpm test:layout --filter mobile (passed)",
      },
    ]);
  });

  it("returns zero update tiles when no thread is selected or the selected thread has no real updates", () => {
    const fixedNowMs = Date.parse("2026-12-01T16:45:00.000Z");
    expect(
      projectSelectedThreadUpdates({
        selectedTask: null,
        projection: null,
        nowMs: fixedNowMs,
      }),
    ).toEqual([]);

    expect(
      projectSelectedThreadUpdates({
        selectedTask: {
          environmentId: ENV_ID,
          threadId: TASK_B_ID,
          projectId: PROJECT_A,
          projectName: "t3superbot",
          title: "Voice timing",
          updatedAt: "2026-12-01T16:41:00.000Z",
          progress: { status: "idle", label: "Idle", tone: "idle" },
        },
        projection: { messages: [], turnItems: [] },
        nowMs: fixedNowMs,
      }),
    ).toEqual([]);
  });

  it("derives project-scoped threads and exact running thread counts", () => {
    const pickerState = resolveSuperbotTaskPickerState({
      environmentId: ENV_ID,
      conversationThreadId: SUPERBOT_ID,
      selected: { environmentId: ENV_ID, threadId: TASK_A_ID, title: "Mobile UI review" },
      shellStatus: "live",
      hasShellSnapshot: true,
      canRead: true,
      projects: [
        { id: PROJECT_A, name: "t3superbot" },
        { id: PROJECT_B, name: "infra" },
      ],
      activeThreads: [
        {
          environmentId: ENV_ID,
          id: TASK_A_ID,
          projectId: PROJECT_A,
          title: "Mobile UI review",
          updatedAt: "2026-12-01T16:41:00.000Z",
          archivedAt: null,
          lineage: { sideChat: false },
          runtime: { status: "running" },
          latestRun: null,
          hasPendingApprovals: false,
          hasPendingUserInput: false,
          blockedOnThreadWait: false,
        },
        {
          environmentId: ENV_ID,
          id: TASK_B_ID,
          projectId: PROJECT_A,
          title: "Voice timing",
          updatedAt: "2026-12-01T16:40:00.000Z",
          archivedAt: null,
          lineage: { sideChat: false },
          runtime: { status: "running" },
          latestRun: null,
          hasPendingApprovals: false,
          hasPendingUserInput: false,
          blockedOnThreadWait: false,
        },
        {
          environmentId: ENV_ID,
          id: TASK_C_ID,
          projectId: PROJECT_B,
          title: "Desktop polish",
          updatedAt: "2026-12-01T16:39:00.000Z",
          archivedAt: null,
          lineage: { sideChat: false },
          runtime: { status: "idle" },
          latestRun: { status: "completed" },
          hasPendingApprovals: false,
          hasPendingUserInput: false,
          blockedOnThreadWait: false,
        },
      ],
    });

    const projectAScope = deriveProjectScopeSummary({
      pickerState,
      preferredProjectId: null,
    });
    expect(projectAScope.activeProjectId).toBe(PROJECT_A);
    expect(projectAScope.activeProjectName).toBe("t3superbot");
    expect(projectAScope.runningCount).toBe(2);
    expect(projectAScope.runningLabel).toBe("2 threads running");
    expect(projectAScope.scopedThreads.map((t) => t.title)).toEqual([
      "Mobile UI review",
      "Voice timing",
    ]);

    const projectBScope = deriveProjectScopeSummary({
      pickerState,
      preferredProjectId: PROJECT_B,
    });
    expect(projectBScope.activeProjectId).toBe(PROJECT_B);
    expect(projectBScope.runningCount).toBe(0);
    expect(projectBScope.runningLabel).toBe("0 threads running");
    expect(projectBScope.scopedThreads.map((t) => t.title)).toEqual(["Desktop polish"]);
  });

  it("keeps unabridged You, Superbot, and named-thread dialogue while routing paired raw reports into expandable Thread updates details", () => {
    const longHuman = `Please inspect every detail of the audio handoff flow across desktop and iPhone. ${"We need full continuity without truncation. ".repeat(8)}End of request.`;
    const longSuperbot = `I checked the shared room binding and kept your full conversation intact across both surfaces. ${"Everything stays audible and synchronized. ".repeat(8)}Ready when you are.`;
    const longNamedThread = `Verified safe-area insets, voice selector state, and collapsed updates drawer behavior. ${"All regression assertions passed cleanly. ".repeat(8)}Nothing dropped.`;

    const items = projectApprovedConversationItems({
      conversationThreadId: SUPERBOT_ID,
      knownThreadTitlesById: new Map([[TASK_A_ID, "Mobile UI review"]]),
      voiceTargetsSuperbot: false,
      durableMessages: [
        { id: "m-human", role: "user", text: longHuman, streaming: false },
        { id: "m-super", role: "assistant", text: longSuperbot, streaming: false },
        {
          id: "m-thread",
          role: "user",
          createdBy: "agent",
          senderThreadId: TASK_A_ID,
          text: longNamedThread,
          streaming: false,
        },
      ],
    });
    expect(items.map((item) => [item.speakerLabel, item.text])).toEqual([
      ["You", longHuman],
      ["Lens-Rig", longSuperbot],
      ["Mobile UI review", longNamedThread],
    ]);

    const rawReport =
      "## Verification Report\n- Audited [SuperbotPopoutHost.tsx](file:///Users/dev/SuperbotPopoutHost.tsx)\n- runId: run:9981";
    const tiles = projectSelectedThreadUpdates({
      selectedTask: {
        environmentId: ENV_ID,
        threadId: TASK_A_ID,
        projectId: PROJECT_A,
        projectName: "t3superbot",
        title: "Mobile UI review",
        updatedAt: "2026-12-01T16:41:00.000Z",
        progress: { status: "running", label: "Running", tone: "running" },
      },
      nowMs: Date.parse("2026-12-01T16:42:00.000Z"),
      projection: {
        visibleTurnItems: [
          {
            item: {
              id: "cmd-1",
              runId: "run:9981",
              type: "command_execution",
              input: "pnpm test:unit",
              exitCode: 0,
              createdAt: "2026-12-01T16:41:10.000Z",
            },
          } as never,
        ],
        messages: [
          {
            id: "msg-raw-report",
            runId: "run:9981",
            role: "assistant",
            text: rawReport,
            streaming: false,
            updatedAt: "2026-12-01T16:41:30.000Z",
          },
        ],
      },
    });
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.headline).not.toContain("## Verification Report");
    expect(tiles[0]?.headline).not.toContain("file:///");
    expect(tiles[0]?.detailLines).toContainEqual(
      expect.objectContaining({
        label: "report",
        detail: rawReport,
      }),
    );
  });
});
