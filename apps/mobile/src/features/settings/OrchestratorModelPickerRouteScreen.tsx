import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ModelSelection, ServerConfig } from "@t3tools/contracts";
import { useMemo } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { SettingsScreen } from "./components/SettingsScreen";

export type OrchestratorModelRole = "orchestrator" | "executor";

export type OrchestratorModelPickerRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly role: OrchestratorModelRole;
};

export function orchestratorModelLabel(
  config: ServerConfig | null | undefined,
  selection: ModelSelection | null | undefined,
): string | null {
  if (!selection) return null;
  if (!config) return selection.model;
  const options = buildModelOptions(config, selection, undefined, null);
  return (
    options.find(
      (option) =>
        option.selection.instanceId === selection.instanceId &&
        option.selection.model === selection.model,
    )?.label ?? selection.model
  );
}

export function OrchestratorModelPickerRouteScreen({
  route,
}: StaticScreenProps<OrchestratorModelPickerRouteParams>) {
  const navigation = useNavigation();
  const { environmentId, role } = route.params;
  const config = useEnvironmentServerConfig(environmentId);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "orchestrator model update",
    reportFailure: true,
  });

  const settingKey =
    role === "orchestrator" ? "orchestratorModelSelection" : "executorModelSelection";
  const selectedModel = config?.settings[settingKey] ?? null;

  const models = useMemo(
    () => buildModelOptions(config, selectedModel, undefined, null),
    [config, selectedModel],
  );
  const providerGroups = useMemo(() => groupByProvider(models), [models]);
  const selectedOption = models.find(
    (option) =>
      option.selection.instanceId === selectedModel?.instanceId &&
      option.selection.model === selectedModel.model,
  );
  const optionDescriptors = useMemo(
    () =>
      resolveProviderOptionDescriptors({
        capabilities: selectedOption?.capabilities,
        selections: selectedModel?.options,
      }),
    [selectedOption?.capabilities, selectedModel?.options],
  );

  if (!config) {
    return (
      <SettingsScreen title={role === "orchestrator" ? "Orchestrator Model" : "Executor Model"}>
        <Text className="p-5 text-base text-foreground-muted">
          Connect this environment to choose its model.
        </Text>
      </SettingsScreen>
    );
  }

  return (
    <ThreadSettingsPickerScreen
      environmentId={environmentId}
      projectId={null}
      cwd={null}
      {...(selectedModel ? { providerInstanceId: selectedModel.instanceId } : {})}
      providerGroups={providerGroups}
      selectedModel={selectedModel}
      prompt=""
      onPromptChange={() => {}}
      onSelectModel={(option) => {
        void updateSettings({
          environmentId,
          input: { patch: { [settingKey]: option.selection } },
        });
      }}
      optionDescriptors={optionDescriptors}
      onUpdateOptionSelections={(options) => {
        if (!selectedModel) return;
        void updateSettings({
          environmentId,
          input: { patch: { [settingKey]: { ...selectedModel, options } } },
        });
      }}
      runtimeMode={config.settings.defaultRuntimeMode}
      onClose={() => navigation.goBack()}
    />
  );
}
