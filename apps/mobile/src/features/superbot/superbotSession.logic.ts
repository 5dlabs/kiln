import {
  collectConfiguredSuperbotThreadIds,
  resolveSuperbotConversationThreadId as resolveSharedSuperbotConversationThreadId,
} from "@t3tools/shared/superbotTaskPicker";
import {
  PROVIDER_DISPLAY_NAMES,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
  type ServerConfig,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";

import { resolveSuperbotThreads, type SuperbotWorkspaceThread } from "./superbotWorkspace.logic";

type SuperbotSettingsLike = Pick<ServerConfig["settings"], "voiceRouterThreadId"> & {
  /** Forward-compatible with canonical `ServerSettings.superbotThreadId` owned by server/shared. */
  readonly superbotThreadId?: ThreadId | null;
  readonly superbotThreadIdsByProject?: Readonly<Record<string, ThreadId>>;
};

type SuperbotServerConfigLike = {
  readonly settings: SuperbotSettingsLike;
};

export interface DedicatedSuperbotOwner<T extends SuperbotWorkspaceThread> {
  /** Strictly the dedicated Superbot T3/SQLite conversation, or null if none is configured. */
  readonly superbotThread: T | null;
  readonly isDedicatedSuperThread: boolean;
  /** Ordinary T3 task threads eligible to watch for progress/context without owning Superbot voice. */
  readonly watchableThreads: ReadonlyArray<T>;
}

export interface SuperbotHarnessModelOption {
  readonly key: string;
  readonly instanceId: ProviderInstanceId;
  readonly providerLabel: string;
  readonly model: ModelSelection["model"];
  readonly modelLabel: string;
  readonly selection: ModelSelection;
  readonly isDefault: boolean;
}

/**
 * Delegates to `resolveSuperbotConversationThreadId` from `@t3tools/shared/superbotTaskPicker`.
 * Pins Superbot to its configured Super Thread and never falls back to an ordinary task thread.
 */
export function resolveSuperbotConversationThreadId(input: {
  readonly projectId?: ProjectId | null;
  readonly superbotThreadIdsByProject?: Readonly<Record<string, ThreadId>> | null;
  readonly superbotThreadId?: ThreadId | null;
  readonly provisionedThreadId?: ThreadId | null;
  readonly voiceRouterThreadId?: ThreadId | null;
  readonly unavailableThreadIds?: ReadonlySet<ThreadId> | ReadonlyArray<ThreadId> | null;
}): ThreadId | null {
  const unavailable =
    input.unavailableThreadIds instanceof Set
      ? input.unavailableThreadIds
      : input.unavailableThreadIds
        ? new Set(input.unavailableThreadIds)
        : undefined;
  return resolveSharedSuperbotConversationThreadId({
    projectId: input.projectId ?? null,
    superbotThreadIdsByProject: input.superbotThreadIdsByProject ?? null,
    superbotThreadId: input.superbotThreadId ?? null,
    provisionedThreadId: input.provisionedThreadId ?? null,
    voiceRouterThreadId: input.voiceRouterThreadId ?? null,
    unavailableThreadIds: unavailable,
  });
}

/**
 * Resolves the configured dedicated Superbot conversation id for an environment (or specific
 * project when `projectId` is given), falling back to legacy `voiceRouterThreadId` in global scope.
 */
export function resolveConfiguredSuperbotThreadId(
  settings: SuperbotSettingsLike | null | undefined,
  projectId?: ProjectId | null,
): ThreadId | null {
  if (!settings) return null;
  return resolveSuperbotConversationThreadId({
    projectId: projectId ?? null,
    superbotThreadIdsByProject: settings.superbotThreadIdsByProject ?? null,
    superbotThreadId: settings.superbotThreadId ?? null,
    voiceRouterThreadId: settings.voiceRouterThreadId ?? null,
  });
}

/**
 * Resolves Superbot's stable dedicated T3/SQLite conversation owner separately from watchable
 * task threads. Never falls back to an ordinary watched task thread.
 */
export function resolveDedicatedSuperbotOwner<T extends SuperbotWorkspaceThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, SuperbotServerConfigLike>;
  readonly projectId?: ProjectId | null;
}): DedicatedSuperbotOwner<T> {
  const voiceRouterThreadIdsByEnv = new Map<EnvironmentId, ThreadId | null>();
  const allConfiguredSuperbotByEnv = new Map<EnvironmentId, ReadonlySet<ThreadId>>();
  for (const [envId, config] of input.serverConfigs) {
    voiceRouterThreadIdsByEnv.set(
      envId,
      resolveConfiguredSuperbotThreadId(config.settings, input.projectId ?? null),
    );
    allConfiguredSuperbotByEnv.set(envId, collectConfiguredSuperbotThreadIds(config.settings));
  }
  const resolved = resolveSuperbotThreads({
    threads: input.threads,
    voiceRouterThreadIdsByEnv,
  });
  const watchableThreads = resolved.watchableThreads.filter(
    (thread) => !allConfiguredSuperbotByEnv.get(thread.environmentId)?.has(thread.id),
  );
  return {
    superbotThread: resolved.isDedicatedSuperThread ? resolved.superbotThread : null,
    isDedicatedSuperThread: resolved.isDedicatedSuperThread,
    watchableThreads,
  };
}

function providerDisplayLabel(
  provider: Pick<ServerProvider, "instanceId" | "driver" | "displayName">,
): string {
  return provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.instanceId;
}

/**
 * Derives selectable T3 execution harness + model choices for Superbot's dedicated thread
 * (distinct from speech providers and any watched task thread's model).
 */
export function deriveSuperbotHarnessModelOptions(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
): ReadonlyArray<SuperbotHarnessModelOption> {
  if (!providers || providers.length === 0) return [];
  const options: SuperbotHarnessModelOption[] = [];
  for (const provider of providers) {
    if (
      !provider.enabled ||
      provider.status === "disabled" ||
      !Array.isArray(provider.models) ||
      provider.models.length === 0
    ) {
      continue;
    }
    const providerLabel = providerDisplayLabel(provider);
    for (const model of provider.models) {
      options.push({
        key: `${provider.instanceId}:${model.slug}`,
        instanceId: provider.instanceId,
        providerLabel,
        model: model.slug,
        modelLabel: model.shortName ?? model.name,
        selection: {
          instanceId: provider.instanceId,
          model: model.slug,
        },
        isDefault: model.isDefault === true,
      });
    }
  }
  return [...options].sort(
    (a, b) =>
      a.providerLabel.localeCompare(b.providerLabel) ||
      Number(b.isDefault) - Number(a.isDefault) ||
      a.modelLabel.localeCompare(b.modelLabel) ||
      a.key.localeCompare(b.key),
  );
}

/**
 * Superbot's effective T3 harness/model selection comes exclusively from Superbot's dedicated
 * thread (with any pending composer draft override for that same thread), never from a watched task.
 */
export function resolveSuperbotModelSelection(input: {
  readonly superbotThread: Pick<SuperbotWorkspaceThread, "modelSelection">;
  readonly draftModelSelection?: ModelSelection | undefined;
}): ModelSelection {
  return input.draftModelSelection ?? input.superbotThread.modelSelection;
}

export function isSameSuperbotModelSelection(a: ModelSelection, b: ModelSelection): boolean {
  return a.instanceId === b.instanceId && a.model === b.model;
}

export function formatSuperbotModelLabel(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider> | null | undefined,
): string {
  const provider = providers?.find((candidate) => candidate.instanceId === selection.instanceId);
  const providerLabel = provider ? providerDisplayLabel(provider) : selection.instanceId;
  const model = Array.isArray(provider?.models)
    ? provider.models.find((candidate) => candidate.slug === selection.model)
    : undefined;
  const modelLabel = model ? (model.shortName ?? model.name) : selection.model;
  return `${providerLabel} · ${modelLabel}`;
}
