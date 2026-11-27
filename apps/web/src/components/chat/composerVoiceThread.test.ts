import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ModelSelection,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { NO_PROVIDER_MODEL_SELECTION } from "../../providerInstances";
import { DEFAULT_INTERACTION_MODE, type Thread } from "../../types";
import {
  resolveComposerRealtimeVoiceTarget,
  type CreateRealtimeDraftThreadParams,
  type CreateRealtimeDraftThreadResult,
} from "./composerVoiceThread";

const ENV_ID = EnvironmentId.make("env:local");
const PROJECT_ID = ProjectId.make("proj:alpha");
const THREAD_ID = ThreadId.make("thread:draft-1");

const SELECTED_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
  options: [{ id: "reasoningEffort", value: "medium" }],
};

const CROSS_PROVIDER_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("synthetic-claude-work"),
  model: "claude-sonnet-4-6",
  options: [{ id: "reasoningEffort", value: "high" }],
};

type VoiceThreadStub = Pick<Thread, "id" | "title" | "branch" | "worktreePath">;

function makeThread(overrides: Partial<VoiceThreadStub> = {}): VoiceThreadStub {
  return {
    id: THREAD_ID,
    title: "New thread",
    branch: "main",
    worktreePath: "/tmp/repo",
    ...overrides,
  };
}

describe("resolveComposerRealtimeVoiceTarget", () => {
  it("passes existing server threads straight through with the composer's active provider instance and model", () => {
    const createThread =
      vi.fn<
        (params: CreateRealtimeDraftThreadParams) => Promise<CreateRealtimeDraftThreadResult>
      >();

    const target = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: true,
        activeThread: makeThread({
          id: ThreadId.make("thread:server-1"),
        }),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        // Cross-provider composer selection held in draft store until dispatch
        selectedModelSelection: CROSS_PROVIDER_MODEL,
        runtimeMode: "full-access",
      },
      { createThread },
    );

    expect(target.threadId).toBe(ThreadId.make("thread:server-1"));
    expect(target.modelSelection).toEqual(CROSS_PROVIDER_MODEL);
    expect(target.realtimeThreadBlockedReason).toBeUndefined();
    expect(target.ensureRealtimeThread).toBeUndefined();
    expect(createThread).not.toHaveBeenCalled();
  });

  it("blocks local drafts when no project is selected yet", () => {
    const createThread =
      vi.fn<
        (params: CreateRealtimeDraftThreadParams) => Promise<CreateRealtimeDraftThreadResult>
      >();

    const target = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: false,
        activeThread: makeThread(),
        activeProjectId: null,
        projectSelectionRequired: true,
        selectedModelSelection: SELECTED_MODEL,
        runtimeMode: "full-access",
      },
      { createThread },
    );

    expect(target.threadId).toBe(THREAD_ID);
    expect(target.modelSelection).toBeUndefined();
    expect(target.realtimeThreadBlockedReason).toBe(
      "Select a project before starting voice in a new chat.",
    );
    expect(target.ensureRealtimeThread).toBeUndefined();
    expect(createThread).not.toHaveBeenCalled();
  });

  it("blocks instead of silently substituting DEFAULT_MODEL when provider or model is missing or gated", () => {
    const createThread =
      vi.fn<
        (params: CreateRealtimeDraftThreadParams) => Promise<CreateRealtimeDraftThreadResult>
      >();

    const noProvider = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: true,
        activeThread: makeThread(),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: NO_PROVIDER_MODEL_SELECTION,
        noProviderAvailable: true,
        runtimeMode: "full-access",
      },
      { createThread },
    );
    expect(noProvider.modelSelection).toBeUndefined();
    expect(noProvider.realtimeThreadBlockedReason).toBe(
      "Select an available provider and model in this chat before starting voice.",
    );

    const catalogPending = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: true,
        activeThread: makeThread(),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: NO_PROVIDER_MODEL_SELECTION,
        noProviderAvailable: true,
        providerCatalogPending: true,
        runtimeMode: "full-access",
      },
      { createThread },
    );
    expect(catalogPending.modelSelection).toBeUndefined();
    expect(catalogPending.realtimeThreadBlockedReason).toBe(
      "Loading providers for this chat. Wait a moment and try again.",
    );

    const emptyModel = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: false,
        activeThread: makeThread(),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "   ",
        },
        runtimeMode: "full-access",
      },
      { createThread },
    );
    expect(emptyModel.modelSelection).toBeUndefined();
    expect(emptyModel.realtimeThreadBlockedReason).toBe(
      "Select a model in this chat before starting voice.",
    );

    const multiModel = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: false,
        activeThread: makeThread(),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: SELECTED_MODEL,
        multipleModelSelections: [SELECTED_MODEL, CROSS_PROVIDER_MODEL],
        runtimeMode: "full-access",
      },
      { createThread },
    );
    expect(multiModel.modelSelection).toBeUndefined();
    expect(multiModel.realtimeThreadBlockedReason).toContain("single model at a time");

    const providerBlocked = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: true,
        activeThread: makeThread(),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: SELECTED_MODEL,
        providerSendBlockReason: "Sign in to this provider before sending.",
        runtimeMode: "full-access",
      },
      { createThread },
    );
    expect(providerBlocked.modelSelection).toBeUndefined();
    expect(providerBlocked.realtimeThreadBlockedReason).toBe(
      "Sign in to this provider before sending.",
    );

    const policyBlocked = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: true,
        activeThread: makeThread(),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: SELECTED_MODEL,
        runtimeModeCeilingDenial: "Managed policy restricts full-access mode.",
        runtimeMode: "full-access",
      },
      { createThread },
    );
    expect(policyBlocked.modelSelection).toBeUndefined();
    expect(policyBlocked.realtimeThreadBlockedReason).toBe(
      "Managed policy restricts full-access mode.",
    );
  });

  it("materializes a local draft thread on the server with the exact composer modelSelection before Realtime starts", async () => {
    const onBeforeCreate = vi.fn();
    const onCreateFailed = vi.fn();
    const createThread = vi.fn<
      (params: CreateRealtimeDraftThreadParams) => Promise<CreateRealtimeDraftThreadResult>
    >(async () => ({ _tag: "Success" }));

    const target = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: false,
        activeThread: makeThread({ title: "  ", branch: "  feature/voice  ", worktreePath: "" }),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: CROSS_PROVIDER_MODEL,
        runtimeMode: "approval-required",
      },
      { createThread, onBeforeCreate, onCreateFailed },
    );

    expect(target.threadId).toBe(THREAD_ID);
    expect(target.modelSelection).toEqual(CROSS_PROVIDER_MODEL);
    expect(target.realtimeThreadBlockedReason).toBeUndefined();
    expect(target.ensureRealtimeThread).toBeTypeOf("function");

    const ensured = await target.ensureRealtimeThread!();
    expect(ensured).toEqual({ ok: true, threadId: THREAD_ID });
    expect(onBeforeCreate).toHaveBeenCalledWith(ENV_ID, THREAD_ID);
    expect(onCreateFailed).not.toHaveBeenCalled();
    expect(createThread).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: {
        threadId: THREAD_ID,
        projectId: PROJECT_ID,
        title: "New thread",
        modelSelection: CROSS_PROVIDER_MODEL,
        runtimeMode: "approval-required",
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: "feature/voice",
        worktreePath: null,
      },
    });
  });

  it("treats OrchestratorThreadAlreadyExistsError races as materialized without rolling back the draft", async () => {
    const onBeforeCreate = vi.fn();
    const onCreateFailed = vi.fn();
    const createThread = vi.fn<
      (params: CreateRealtimeDraftThreadParams) => Promise<CreateRealtimeDraftThreadResult>
    >(async () => ({
      _tag: "Failure",
      failure: { _tag: "OrchestratorThreadAlreadyExistsError" },
    }));

    const target = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: false,
        activeThread: makeThread(),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: SELECTED_MODEL,
        runtimeMode: "full-access",
      },
      { createThread, onBeforeCreate, onCreateFailed },
    );

    const ensured = await target.ensureRealtimeThread!();
    expect(ensured).toEqual({ ok: true, threadId: THREAD_ID });
    expect(onBeforeCreate).toHaveBeenCalledWith(ENV_ID, THREAD_ID);
    expect(onCreateFailed).not.toHaveBeenCalled();
  });

  it("restores the local draft and returns an actionable error when thread.create fails", async () => {
    const onBeforeCreate = vi.fn();
    const onCreateFailed = vi.fn();
    const createThread = vi.fn<
      (params: CreateRealtimeDraftThreadParams) => Promise<CreateRealtimeDraftThreadResult>
    >(async () => ({
      _tag: "Failure",
      failure: new Error("SQLite busy"),
    }));

    const target = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: false,
        activeThread: makeThread(),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: SELECTED_MODEL,
        runtimeMode: "full-access",
      },
      { createThread, onBeforeCreate, onCreateFailed },
    );

    const ensured = await target.ensureRealtimeThread!();
    expect(ensured).toEqual({
      ok: false,
      message: "Could not create this chat on the server before starting voice. Try again.",
    });
    expect(onBeforeCreate).toHaveBeenCalledWith(ENV_ID, THREAD_ID);
    expect(onCreateFailed).toHaveBeenCalledWith(ENV_ID, THREAD_ID);
  });
});
