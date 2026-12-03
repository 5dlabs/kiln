import type { ModelSelection, OrchestrationV2RunStatus } from "@t3tools/contracts";

export interface T3ThreadSummary {
  readonly threadId: string;
  readonly title: string;
  readonly providerInstanceId: string;
  readonly modelSelection: ModelSelection;
}

export const T3_TURN_PROGRESS_MILESTONES = [
  "planning",
  "inspecting_files",
  "searching_web",
  "running_checks",
  "editing_files",
  "delegating_work",
  "waiting_for_input",
  "wrapping_up",
] as const;

export type T3TurnProgressMilestone = (typeof T3_TURN_PROGRESS_MILESTONES)[number];

const T3_TURN_PROGRESS_MILESTONE_SET = new Set<string>(T3_TURN_PROGRESS_MILESTONES);

export function isProgressMilestone(value: unknown): value is T3TurnProgressMilestone {
  return typeof value === "string" && T3_TURN_PROGRESS_MILESTONE_SET.has(value);
}

export interface T3TurnProgressEvent {
  readonly runId: string;
  readonly turnId: string;
  readonly sequence: number;
  readonly milestone: T3TurnProgressMilestone;
}

export interface T3TurnSubmitInput {
  readonly threadId: string;
  readonly text: string;
  readonly correlationId?: string | undefined;
  readonly turnId?: string;
  readonly onAccepted?: () => void;
  readonly onProgress?: ((event: T3TurnProgressEvent) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onRunCreated?:
    | ((info: {
        readonly runId: string;
        readonly messageId: string;
        readonly modelSelection: ModelSelection;
        readonly status: OrchestrationV2RunStatus;
      }) => void)
    | undefined;
  readonly onDelta?:
    | ((delta: {
        readonly text: string;
        readonly runId: string;
        readonly assistantMessageId: string;
        readonly streaming: boolean;
      }) => void)
    | undefined;
  readonly onRunUpdated?:
    | ((info: { readonly runId: string; readonly status: OrchestrationV2RunStatus }) => void)
    | undefined;
}

export interface T3TurnResult {
  readonly threadId: string;
  readonly messageId: string;
  readonly runId: string;
  readonly status: OrchestrationV2RunStatus;
  readonly text: string;
  readonly modelSelection: ModelSelection;
  readonly deltaCount: number;
  readonly cancelledByWorker: boolean;
}

export interface T3CancelRunInput {
  readonly threadId: string;
  readonly runId: string;
  readonly reason?: string | undefined;
}

export interface T3CancelRunResult {
  readonly cancelled: boolean;
  readonly commandType: "run.interrupt" | "queued-run.cancel" | "ignored";
  readonly runId: string;
  readonly reason: string;
}

export interface T3ThreadClient {
  verifyThreadAccess(threadId: string): Promise<T3ThreadSummary>;
  submitTurn(input: T3TurnSubmitInput): Promise<T3TurnResult>;
  cancelOwnedRun(input: T3CancelRunInput): Promise<T3CancelRunResult>;
  isOwnedRun(runId: string): boolean;
  close(): Promise<void>;
}
