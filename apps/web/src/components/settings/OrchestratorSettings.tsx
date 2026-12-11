import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "../../providerInstances";
import { useEnvironmentScope } from "../../state/session";
import { cn } from "~/lib/utils";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Switch } from "../ui/switch";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME, SettingsRow, SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

function resolveSeedSelection(
  defaultModelSelection: ModelSelection | null,
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>,
): ModelSelection | null {
  if (defaultModelSelection !== null) {
    return createModelSelection(
      defaultModelSelection.instanceId,
      defaultModelSelection.model,
      defaultModelSelection.options,
    );
  }
  const firstAvailable = instanceEntries.find(
    (entry) => entry.enabled && entry.isAvailable && entry.models.length > 0,
  );
  const firstModel = firstAvailable?.models[0];
  if (!firstAvailable || !firstModel) return null;
  return createModelSelection(firstAvailable.instanceId, firstModel.slug);
}

function OrchestratorModelRow({
  environmentId,
  settingKey,
  searchId,
  description,
  ariaLabel,
  switchAriaLabel,
  selection,
  seedSelection,
  instanceEntries,
  providers,
  canWrite,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly settingKey: "orchestratorModelSelection" | "executorModelSelection";
  readonly searchId: "orchestrator-model" | "executor-model";
  readonly description: string;
  readonly ariaLabel: string;
  readonly switchAriaLabel: string;
  readonly selection: ModelSelection | null;
  readonly seedSelection: ModelSelection | null;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly canWrite: boolean;
  readonly onChange: (next: ModelSelection | null) => void;
}) {
  const settings = useEnvironmentSettings(environmentId);
  const isEnabled = selection !== null;
  const activeEntry = selection
    ? (instanceEntries.find((entry) => entry.instanceId === selection.instanceId) ?? null)
    : null;
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
  );
  const canEnable = seedSelection !== null;

  return (
    <SettingsRow
      serverScoped
      settingKeys={[settingKey]}
      {...searchableSetting(searchId)}
      description={description}
      control={
        <div
          inert={!canWrite}
          aria-disabled={!canWrite || undefined}
          className={cn(
            "flex flex-wrap items-center justify-end gap-2",
            !canWrite && "opacity-50 select-none",
          )}
        >
          {isEnabled ? (
            <ProviderModelPicker
              environmentId={environmentId}
              activeInstanceId={selection.instanceId}
              model={selection.model}
              lockedProvider={null}
              instanceEntries={instanceEntries}
              modelOptionsByInstance={modelOptionsByInstance}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              triggerAriaLabel={ariaLabel}
              onInstanceModelChange={(instanceId: ProviderInstanceId, model: string) =>
                onChange(createModelSelection(instanceId, model))
              }
            />
          ) : null}
          {isEnabled && activeEntry ? (
            <TraitsPicker
              provider={activeEntry.driverKind}
              models={activeEntry.models}
              model={selection.model}
              modelOptions={selection.options ?? []}
              allowPromptInjectedEffort={false}
              includePlanAgent={selectsPlanAgent(selection.options)}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              onModelOptionsChange={(options) =>
                onChange(createModelSelection(selection.instanceId, selection.model, options))
              }
            />
          ) : null}
          <Switch
            checked={isEnabled}
            disabled={!isEnabled && !canEnable}
            onCheckedChange={(checked) => {
              if (!checked) {
                onChange(null);
                return;
              }
              if (seedSelection !== null) {
                onChange(seedSelection);
              }
            }}
            aria-label={switchAriaLabel}
          />
        </div>
      }
    />
  );
}

export function OrchestratorSettings({
  environmentId,
  providers,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly readOnly: boolean;
}) {
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const hasWriteScope = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canWrite = !readOnly && hasWriteScope;

  const instanceEntries = providerInstanceEntriesFor(providers, settings, null);
  const seedSelection = resolveSeedSelection(settings.defaultModelSelection, instanceEntries);

  return (
    <SettingsSection title="Orchestrator Settings">
      <div className="px-4 py-3 text-sm text-muted-foreground">
        Choose the models Orchestrator uses. A larger, smarter orchestrator model with a faster,
        cheaper executor gives high quality for fewer tokens.
      </div>
      <OrchestratorModelRow
        environmentId={environmentId}
        settingKey="orchestratorModelSelection"
        searchId="orchestrator-model"
        description="Plans the work, makes design decisions, and reviews the result. Pick a top-tier model. You can also pick one per conversation from the Orchestrator control in the model menu."
        ariaLabel="Orchestrator Model"
        switchAriaLabel="Configure Orchestrator Model"
        selection={settings.orchestratorModelSelection}
        seedSelection={seedSelection}
        instanceEntries={instanceEntries}
        providers={providers}
        canWrite={canWrite}
        onChange={(next) => updateSettings({ orchestratorModelSelection: next })}
      />
      <OrchestratorModelRow
        environmentId={environmentId}
        settingKey="executorModelSelection"
        searchId="executor-model"
        description="Carries out the plan: searches, edits, builds, and tests. Pick a faster, cheaper model."
        ariaLabel="Executor Model"
        switchAriaLabel="Configure Executor Model"
        selection={settings.executorModelSelection}
        seedSelection={seedSelection}
        instanceEntries={instanceEntries}
        providers={providers}
        canWrite={canWrite}
        onChange={(next) => updateSettings({ executorModelSelection: next })}
      />
    </SettingsSection>
  );
}
