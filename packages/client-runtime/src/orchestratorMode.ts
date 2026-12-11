import type { ModelSelection, ServerSettings } from "@t3tools/contracts";
import { withOrchestratorMode } from "@t3tools/shared/model";

const EXECUTOR_UNAVAILABLE_REASON = "Choose an executor model in Settings → Providers.";

export function orchestratorUnavailableReason(
  settings: Pick<ServerSettings, "executorModelSelection"> | null | undefined,
): string | null {
  return settings?.executorModelSelection ? null : EXECUTOR_UNAVAILABLE_REASON;
}

export function orchestratorModeSelection(input: {
  readonly current: ModelSelection;
  readonly settings: Pick<ServerSettings, "orchestratorModelSelection"> | null | undefined;
  readonly enabled: boolean;
}): ModelSelection {
  return input.enabled
    ? withOrchestratorMode(input.settings?.orchestratorModelSelection ?? input.current, true)
    : withOrchestratorMode(input.current, false);
}
