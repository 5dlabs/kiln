import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { VoiceAgentSession } from "./beui/components/premium/voice-agent/voice-agent-session";
import {
  buildSuperbotTurnPayload,
  resetSuperbotTaskContextForTests,
  resolveSuperbotTaskPickerState,
  selectSuperbotTask,
  useSelectedSuperbotTask,
  type SuperbotTaskProjectLike,
  type SuperbotTaskThreadLike,
} from "./superbotTaskContext";
import { SuperbotThreadPicker } from "./SuperbotThreadPicker";

const ENV_ID = EnvironmentId.make("env:local-dev");
const PROJECT_MONO = ProjectId.make("project:monorepo");
const PROJECT_T3 = ProjectId.make("project:t3code");
const PROJECT_EMPTY = ProjectId.make("project:empty-repo");
const SUPERBOT_THREAD = ThreadId.make("thread:superbot-main");
const TASK_ALPHA = ThreadId.make("thread:task-alpha");
const TASK_BETA = ThreadId.make("thread:task-beta");
const TASK_GAMMA = ThreadId.make("thread:task-gamma");
const TASK_DELTA = ThreadId.make("thread:task-delta");
const TASK_ARCHIVED = ThreadId.make("thread:task-archived");

function scopedSelection(): Disposable {
  resetSuperbotTaskContextForTests();
  return {
    [Symbol.dispose]() {
      resetSuperbotTaskContextForTests();
    },
  };
}

function makeShell(
  overrides: Partial<SuperbotTaskThreadLike> & { readonly id: ThreadId; readonly title: string },
): SuperbotTaskThreadLike {
  return {
    environmentId: ENV_ID,
    projectId: PROJECT_T3,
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

const DURABLE_HISTORY = [
  {
    id: "sb-1",
    role: "user" as const,
    text: "Hey Superbot, keep track of my tasks.",
    status: "final" as const,
  },
  {
    id: "sb-2",
    role: "assistant" as const,
    text: "Ready. Pick any task in the header.",
    status: "final" as const,
  },
];

function SuperbotPopoutHarness(props: {
  readonly activeThreads: ReadonlyArray<SuperbotTaskThreadLike>;
  readonly projects?: ReadonlyArray<SuperbotTaskProjectLike>;
  readonly archivedThreadIds?: ReadonlySet<ThreadId>;
  readonly canRead?: boolean;
  readonly shellStatus?: "synchronizing" | "live";
  readonly hasShellSnapshot?: boolean;
  readonly onDispatch: (payload: {
    readonly text: string;
    readonly context?: unknown;
  }) => Promise<void> | void;
  readonly onDockBack?: () => void;
  readonly onEnd?: () => void;
  readonly onMutedChange?: (muted: boolean) => void;
}) {
  const selected = useSelectedSuperbotTask();
  const [muted, setMuted] = useState(false);
  const pickerState = resolveSuperbotTaskPickerState({
    environmentId: ENV_ID,
    canRead: props.canRead ?? true,
    shellStatus: props.shellStatus ?? "live",
    hasShellSnapshot: props.hasShellSnapshot ?? true,
    activeThreads: props.activeThreads,
    projects: props.projects,
    archivedThreadIds: props.archivedThreadIds,
    selected,
    conversationThreadId: SUPERBOT_THREAD,
  });

  return (
    <VoiceAgentSession
      title="Superbot"
      subtitle="Talking in Superbot Main"
      status="listening"
      muted={muted}
      headerSlot={<SuperbotThreadPicker state={pickerState} onSelect={selectSuperbotTask} />}
      transcriptItems={DURABLE_HISTORY}
      onStart={() => undefined}
      onEnd={() => props.onEnd?.()}
      onMutedChange={(next) => {
        setMuted(next);
        props.onMutedChange?.(next);
      }}
      onDockBack={() => props.onDockBack?.()}
      onSendText={async (text) => {
        const payload = buildSuperbotTurnPayload({ text, selection: pickerState.selection });
        await props.onDispatch(payload);
      }}
    />
  );
}

describe("Superbot compact header thread picker (Option A)", () => {
  it("switches two authorized threads, updates compact header progress, keeps Superbot history unchanged across selection and reopen, and sends nothing on selection alone", async () => {
    using _selection = scopedSelection();
    const onDispatch = vi.fn();
    const onDockBack = vi.fn();
    const onEnd = vi.fn();
    const onMutedChange = vi.fn();

    const activeThreads = [
      makeShell({
        id: TASK_ALPHA,
        title: "Deploy API gateway",
        updatedAt: "2026-11-26T20:05:00.000Z",
        runtime: {
          ...makeShell({ id: TASK_ALPHA, title: "Deploy API gateway" }).runtime!,
          status: "running",
        },
      }),
      makeShell({
        id: TASK_BETA,
        title: "Migrate billing schema",
        updatedAt: "2026-11-26T20:04:00.000Z",
        hasPendingApprovals: true,
      }),
    ];

    {
      await using screen = await render(
        <SuperbotPopoutHarness
          activeThreads={activeThreads}
          onDispatch={onDispatch}
          onDockBack={onDockBack}
          onEnd={onEnd}
          onMutedChange={onMutedChange}
        />,
      );

      // Baseline regression checks: big Halo orb, live transcript, Mute / Dock back / End call all present.
      expect(screen.container.querySelector('[data-slot="halo-orb-glow"]')).not.toBeNull();
      expect(screen.container.querySelector('[data-slot="halo-orb-rim"]')).not.toBeNull();
      await expect.element(screen.getByText("Hey Superbot, keep track of my tasks.")).toBeVisible();
      await expect.element(screen.getByText("Ready. Pick any task in the header.")).toBeVisible();
      await expect.element(screen.getByRole("button", { name: "Mute microphone" })).toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: "Dock back into Lens-Rig" }))
        .toBeVisible();
      await expect.element(screen.getByRole("button", { name: "End call" })).toBeVisible();

      // Starts in explicit no-selection state.
      const trigger = screen.getByRole("button", { name: "Select task thread context" });
      await expect.element(trigger).toHaveTextContent("No thread");

      // Pick authorized Thread A -> compact header updates with title + Running progress.
      await trigger.click();
      await screen.getByRole("option", { name: /Deploy API gateway/ }).click();

      await expect
        .element(screen.getByRole("button", { name: "Task thread: Deploy API gateway (Running)" }))
        .toBeVisible();
      expect(onDispatch).not.toHaveBeenCalled();

      // Switch to authorized Thread B -> compact header updates with title + Needs approval progress.
      await screen
        .getByRole("button", { name: "Task thread: Deploy API gateway (Running)" })
        .click();
      await screen.getByRole("option", { name: /Migrate billing schema/ }).click();

      await expect
        .element(
          screen.getByRole("button", {
            name: "Task thread: Migrate billing schema (Needs approval)",
          }),
        )
        .toBeVisible();
      // Selecting alone never sends a message or changes Superbot's durable transcript.
      expect(onDispatch).not.toHaveBeenCalled();
      await expect.element(screen.getByText("Hey Superbot, keep track of my tasks.")).toBeVisible();

      // Verify existing controls still fire normally.
      await screen.getByRole("button", { name: "Mute microphone" }).click();
      expect(onMutedChange).toHaveBeenCalledWith(true);
      await screen.getByRole("button", { name: "Dock back into Lens-Rig" }).click();
      expect(onDockBack).toHaveBeenCalledTimes(1);
      await screen.getByRole("button", { name: "End call" }).click();
      expect(onEnd).toHaveBeenCalledTimes(1);
    }

    // Reopen Superbot: durable history is unchanged and selection persisted cleanly.
    await using reopened = await render(
      <SuperbotPopoutHarness activeThreads={activeThreads} onDispatch={onDispatch} />,
    );
    await expect
      .element(
        reopened.getByRole("button", {
          name: "Task thread: Migrate billing schema (Needs approval)",
        }),
      )
      .toBeVisible();
    await expect.element(reopened.getByText("Hey Superbot, keep track of my tasks.")).toBeVisible();
    await expect.element(reopened.getByText("Ready. Pick any task in the header.")).toBeVisible();
    expect(onDispatch).not.toHaveBeenCalled();
  });

  it("does not retarget an in-flight turn when switching threads mid-flight, and scopes each turn to only the selected thread", async () => {
    using _selection = scopedSelection();
    let releaseFirstTurn!: () => void;
    const dispatched: Array<{ readonly text: string; readonly context?: unknown }> = [];
    const onDispatch = vi.fn((payload: { readonly text: string; readonly context?: unknown }) => {
      dispatched.push(payload);
      if (dispatched.length === 1) {
        return new Promise<void>((resolve) => {
          releaseFirstTurn = resolve;
        });
      }
    });

    const activeThreads = [
      makeShell({
        id: TASK_ALPHA,
        title: "Deploy API gateway",
        runtime: {
          ...makeShell({ id: TASK_ALPHA, title: "Deploy API gateway" }).runtime!,
          status: "running",
        },
      }),
      makeShell({
        id: TASK_BETA,
        title: "Migrate billing schema",
        runtime: {
          ...makeShell({ id: TASK_BETA, title: "Migrate billing schema" }).runtime!,
          status: "completed",
        },
      }),
    ];

    selectSuperbotTask({
      environmentId: ENV_ID,
      threadId: TASK_ALPHA,
      title: "Deploy API gateway",
    });

    await using screen = await render(
      <SuperbotPopoutHarness activeThreads={activeThreads} onDispatch={onDispatch} />,
    );

    const input = screen.getByRole("textbox", { name: "Send a text message to Lens-Rig" });
    const sendButton = screen.getByRole("button", { name: "Send message" });

    // Submit Turn 1 while Thread A is selected.
    await input.fill("Check gateway logs");
    await sendButton.click();
    expect(dispatched).toHaveLength(1);

    // While Turn 1 is still in flight, switch the compact header picker to Thread B.
    await screen.getByRole("button", { name: "Task thread: Deploy API gateway (Running)" }).click();
    await screen.getByRole("option", { name: /Migrate billing schema/ }).click();
    await expect
      .element(screen.getByRole("button", { name: "Task thread: Migrate billing schema (Done)" }))
      .toBeVisible();

    // Resolve Turn 1 and submit Turn 2 while Thread B is selected.
    releaseFirstTurn();
    await expect.element(input).toHaveValue("");

    await input.fill("Check billing status");
    await sendButton.click();
    expect(dispatched).toHaveLength(2);

    expect(dispatched[0]?.context).toMatchObject({
      version: 1,
      records: [{ threadId: TASK_ALPHA, scopeMode: "superbot-task" }],
    });
    expect(dispatched[1]?.context).toMatchObject({
      version: 1,
      records: [{ threadId: TASK_BETA, scopeMode: "superbot-task" }],
    });
  });

  it("renders clear loading, empty, archived, and unauthorized/unavailable states and allows clearing without sending stale context", async () => {
    using _selection = scopedSelection();
    const dispatched: Array<{ readonly text: string; readonly context?: unknown }> = [];

    // Loading state
    {
      await using screen = await render(
        <SuperbotPopoutHarness
          activeThreads={[]}
          shellStatus="synchronizing"
          hasShellSnapshot={false}
          onDispatch={(payload) => {
            dispatched.push(payload);
          }}
        />,
      );
      await screen.getByRole("button", { name: "Select task thread context" }).click();
      await expect.element(screen.getByText("Loading threads…")).toBeVisible();
    }

    // Archived thread selected -> explicit notice, zero context sent, Clear returns to no-selection
    selectSuperbotTask({
      environmentId: ENV_ID,
      threadId: TASK_ARCHIVED,
      title: "Archived rollout",
    });
    {
      await using screen = await render(
        <SuperbotPopoutHarness
          activeThreads={[]}
          archivedThreadIds={new Set([TASK_ARCHIVED])}
          onDispatch={(payload) => {
            dispatched.push(payload);
          }}
        />,
      );
      const trigger = screen.getByRole("button", {
        name: "Task thread archived: Archived rollout",
      });
      await expect.element(trigger).toBeVisible();
      expect(
        screen.container.querySelector('[data-slot="superbot-thread-picker-progress"]')
          ?.textContent,
      ).toBe("Archived");

      const input = screen.getByRole("textbox", { name: "Send a text message to Lens-Rig" });
      await input.fill("Hello without stale context");
      await screen.getByRole("button", { name: "Send message" }).click();
      expect(dispatched.at(-1)?.context).toBeUndefined();

      await trigger.click();
      await expect
        .element(screen.getByText(/is archived\. No context will be sent\./))
        .toBeVisible();
      await expect.element(screen.getByText("No active task threads available.")).toBeVisible();
      await screen.getByRole("button", { name: "Clear unavailable thread selection" }).click();
      await expect
        .element(screen.getByRole("button", { name: "Select task thread context" }))
        .toHaveTextContent("No thread");
    }

    // Unauthorized session -> explicit unavailable / no permission state
    selectSuperbotTask({
      environmentId: ENV_ID,
      threadId: TASK_ALPHA,
      title: "Private task",
    });
    {
      await using screen = await render(
        <SuperbotPopoutHarness
          activeThreads={[makeShell({ id: TASK_ALPHA, title: "Private task" })]}
          canRead={false}
          onDispatch={(payload) => {
            dispatched.push(payload);
          }}
        />,
      );
      await screen.getByRole("button", { name: "Task thread unavailable: Private task" }).click();
      await expect
        .element(screen.getByText(/is not authorized for this session\. No context will be sent\./))
        .toBeVisible();
      await expect
        .element(screen.getByText("This session does not have permission to read threads."))
        .toBeVisible();
    }
  });

  it("filters by Status, Project, and Search with AND semantics, clears independently, shows honest empty results, and keeps selected-task context unchanged when hidden by filters", async () => {
    using _selection = scopedSelection();
    const dispatched: Array<{ readonly text: string; readonly context?: unknown }> = [];
    const projects: ReadonlyArray<SuperbotTaskProjectLike> = [
      { environmentId: ENV_ID, id: PROJECT_MONO, name: "monorepo" },
      { environmentId: ENV_ID, id: PROJECT_T3, name: "t3code" },
      { environmentId: ENV_ID, id: PROJECT_EMPTY, name: "empty-repo" },
    ];
    const threads = [
      makeShell({
        id: TASK_ALPHA,
        projectId: PROJECT_T3,
        title: "Deploy API gateway",
        updatedAt: "2026-11-26T20:05:00.000Z",
        runtime: {
          ...makeShell({ id: TASK_ALPHA, title: "Deploy API gateway" }).runtime!,
          status: "running",
        },
      }),
      makeShell({
        id: TASK_BETA,
        projectId: PROJECT_MONO,
        title: "CI pipeline failure",
        updatedAt: "2026-11-26T20:04:00.000Z",
        runtime: {
          ...makeShell({ id: TASK_BETA, title: "CI pipeline failure" }).runtime!,
          status: "failed",
        },
      }),
      makeShell({
        id: TASK_GAMMA,
        projectId: PROJECT_MONO,
        title: "Release packaging",
        updatedAt: "2026-11-26T20:03:00.000Z",
        runtime: {
          ...makeShell({ id: TASK_GAMMA, title: "Release packaging" }).runtime!,
          status: "completed",
        },
      }),
      makeShell({
        id: TASK_DELTA,
        projectId: PROJECT_T3,
        title: "Backlog notes",
        updatedAt: "2026-11-26T20:02:00.000Z",
        runtime: {
          ...makeShell({ id: TASK_DELTA, title: "Backlog notes" }).runtime!,
          status: "idle",
        },
      }),
    ];

    // Pre-select Task Alpha (running in t3code) so we can prove filters hiding it never alter context.
    selectSuperbotTask({
      environmentId: ENV_ID,
      threadId: TASK_ALPHA,
      title: "Deploy API gateway",
    });

    await using screen = await render(
      <SuperbotPopoutHarness
        activeThreads={threads}
        projects={projects}
        onDispatch={(payload) => {
          dispatched.push(payload);
        }}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: "Task thread: Deploy API gateway (Running)",
    });
    await trigger.click();

    const statusSelect = screen.getByRole("combobox", { name: "Filter by status" });
    const projectSelect = screen.getByRole("combobox", { name: "Filter by project" });
    const searchInput = screen.getByRole("searchbox", { name: "Search task threads" });

    // Defaults to All for both Status and Project, showing all 4 active options.
    await expect.element(statusSelect).toHaveValue("");
    await expect.element(projectSelect).toHaveValue("");
    expect(screen.container.querySelectorAll('[data-slot="superbot-thread-option"]')).toHaveLength(
      4,
    );

    // Combine Status = Failed AND Project = monorepo -> only CI pipeline failure remains.
    await statusSelect.selectOptions("failed");
    await projectSelect.selectOptions(PROJECT_MONO);
    const failedMonoRows = [
      ...screen.container.querySelectorAll('[data-slot="superbot-thread-option"]'),
    ];
    expect(failedMonoRows.map((row) => row.getAttribute("data-thread-id"))).toEqual([TASK_BETA]);

    // Active selected task (Deploy API gateway) is hidden by filters, explicitly noted, and UNCHANGED.
    await expect
      .element(screen.getByText(/Active context kept:/))
      .toHaveTextContent("Active context kept: Deploy API gateway");
    expect(
      screen.container.querySelector('[data-slot="superbot-thread-picker-title"]')?.textContent,
    ).toBe("Deploy API gateway");

    // Close dropdown and submit while active filters hide the selected task -> STILL sends Task Alpha's context unchanged.
    await trigger.click();
    const messageInput = screen.getByRole("textbox", { name: "Send a text message to Lens-Rig" });
    await messageInput.fill("Where are we at?");
    await screen.getByRole("button", { name: "Send message" }).click();
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.context).toEqual({
      version: 1,
      records: [
        expect.objectContaining({
          threadId: TASK_ALPHA,
          scopeMode: "superbot-task",
        }),
      ],
    });

    // Reopen dropdown -> Status (Failed) and Project (monorepo) filters remain active and combine with Search AND.
    await trigger.click();
    await searchInput.fill("pipeline");
    expect(
      [...screen.container.querySelectorAll('[data-slot="superbot-thread-option"]')].map((r) =>
        r.getAttribute("data-thread-id"),
      ),
    ).toEqual([TASK_BETA]);

    // Honest empty result when AND filters + search match nothing.
    await searchInput.fill("nonexistent");
    await expect
      .element(screen.getByText("No task threads match the active filters."))
      .toBeVisible();

    // Clear search independently -> Failed + monorepo still active.
    await screen.getByRole("button", { name: "Clear search" }).click();
    expect(
      [...screen.container.querySelectorAll('[data-slot="superbot-thread-option"]')].map((r) =>
        r.getAttribute("data-thread-id"),
      ),
    ).toEqual([TASK_BETA]);

    // Clear status independently -> Project = monorepo still active (both Failed + Done monorepo tasks).
    await screen.getByRole("button", { name: "Clear status filter" }).click();
    expect(
      [...screen.container.querySelectorAll('[data-slot="superbot-thread-option"]')].map((r) =>
        r.getAttribute("data-thread-id"),
      ),
    ).toEqual([TASK_BETA, TASK_GAMMA]);

    // Project = empty-repo yields honest empty result + Clear filters resets back to all 4.
    await projectSelect.selectOptions(PROJECT_EMPTY);
    await expect
      .element(screen.getByText("No task threads match the active filters."))
      .toBeVisible();
    await screen.getByRole("button", { name: "Clear filters" }).click();
    expect(screen.container.querySelectorAll('[data-slot="superbot-thread-option"]')).toHaveLength(
      4,
    );
  });
});
