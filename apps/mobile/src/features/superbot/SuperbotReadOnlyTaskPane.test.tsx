import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: ({
    children,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
  }) => <div aria-label={accessibilityLabel}>{children}</div>,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../components/ui/IconButton", () => ({
  IconButton: (props: { icon: string; accessibilityLabel: string; onPress?: () => void }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      data-icon={props.icon}
      onClick={props.onPress}
    />
  ),
}));

vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({
    title,
    footer,
    children,
  }: {
    title?: string;
    footer?: string;
    children?: ReactNode;
  }) => (
    <section aria-label={title}>
      <h2>{title}</h2>
      {children}
      {footer ? <footer>{footer}</footer> : null}
    </section>
  ),
}));

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import {
  EnvironmentId,
  MessageId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { SuperbotReadOnlyTaskPane } from "./SuperbotReadOnlyTaskPane";

const ENV = EnvironmentId.make("env-mini");
const SUPERBOT_ID = ThreadId.make("thread-superbot");
const TASK_ID = ThreadId.make("thread-task-mobile");
const NOW_MS = Date.parse("2026-11-27T17:12:00.000Z");

const WATCHED_THREAD = {
  environmentId: ENV,
  id: TASK_ID,
  title: "Expo Go smoke check",
  providerInstanceId: ProviderInstanceId.make("codex"),
  updatedAt: "2026-11-27T17:10:00.000Z",
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  runtime: { status: "running", providerName: "Codex", lastError: null },
  latestRun: null,
} as unknown as EnvironmentThreadShell;

const TASK_STATE: EnvironmentThreadState = {
  ...EMPTY_ENVIRONMENT_THREAD_STATE,
  status: "live",
  data: Option.some({
    runs: [],
    runtimeRequests: [],
    messages: [
      {
        id: MessageId.make("m-user"),
        threadId: TASK_ID,
        runId: null,
        nodeId: null,
        role: "user",
        text: "Verify Expo Go startup.",
        attachments: [],
        streaming: false,
        createdAt: DateTime.makeUnsafe("2026-11-27T17:08:00.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-11-27T17:08:00.000Z"),
        createdBy: "user",
        creationSource: "web",
      },
      {
        id: MessageId.make("m-superbot-delegated"),
        threadId: TASK_ID,
        runId: null,
        nodeId: null,
        role: "user",
        text: "Run typecheck and report any native module errors.",
        attachments: [],
        streaming: false,
        createdAt: DateTime.makeUnsafe("2026-11-27T17:09:00.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-11-27T17:09:00.000Z"),
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: SUPERBOT_ID,
      },
      {
        id: MessageId.make("m-reply"),
        threadId: TASK_ID,
        runId: null,
        nodeId: null,
        role: "assistant",
        text: "Typecheck passed with 0 errors and ExpoAppMetrics is guarded.",
        attachments: [],
        streaming: false,
        createdAt: DateTime.makeUnsafe("2026-11-27T17:10:00.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-11-27T17:10:00.000Z"),
        createdBy: "agent",
        creationSource: "provider",
      },
    ],
  } as unknown as OrchestrationV2ThreadProjection),
};

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  if (host) {
    host.remove();
    host = null;
  }
});

describe("SuperbotReadOnlyTaskPane", () => {
  it("renders the selected task's real dialogue including Superbot delegated messages and task replies with zero composer, send, or mic controls", () => {
    const onClear = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <SuperbotReadOnlyTaskPane
          watchedThread={WATCHED_THREAD}
          superbotThreadId={SUPERBOT_ID}
          threadState={TASK_STATE}
          nowMs={NOW_MS}
          onClear={onClear}
        />,
      );
    });

    expect(host.textContent).toContain("Task dialogue · Read-only");
    expect(host.textContent).toContain("Expo Go smoke check");
    expect(host.textContent).toContain("Lens-Rig · delegated");
    expect(host.textContent).toContain("Run typecheck and report any native module errors.");
    expect(host.textContent).toContain("Task reply");
    expect(host.textContent).toContain("Typecheck passed with 0 errors");

    // Strictly read-only: no text inputs, no send buttons, no mic buttons
    expect(host.querySelectorAll("input, textarea")).toHaveLength(0);
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.getAttribute("aria-label")).toBe("Clear focused task");

    act(() => buttons[0]!.click());
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("renders an honest empty state when no task is selected", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <SuperbotReadOnlyTaskPane
          watchedThread={null}
          superbotThreadId={SUPERBOT_ID}
          threadState={EMPTY_ENVIRONMENT_THREAD_STATE}
          nowMs={NOW_MS}
          onClear={vi.fn()}
        />,
      );
    });

    expect(host.textContent).toContain("No task selected");
    expect(host.querySelectorAll("input, textarea")).toHaveLength(0);
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });
});
