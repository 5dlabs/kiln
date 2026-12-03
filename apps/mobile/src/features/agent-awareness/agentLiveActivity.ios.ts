import type AgentActivityModule from "../../widgets/AgentActivity";
import type { AgentActivityProps } from "../../widgets/AgentActivity";
import { hasExpoNativeModule } from "../../native/optionalNative";

type AgentActivityType = typeof AgentActivityModule;

function loadAgentActivity(): AgentActivityType | null {
  if (!hasExpoNativeModule("ExpoWidgets")) return null;
  try {
    return (
      (require("../../widgets/AgentActivity") as { readonly default?: AgentActivityType })
        .default ?? null
    );
  } catch {
    return null;
  }
}

export function dismissEndedAgentLiveActivities() {
  loadAgentActivity()?.dismissEnded();
}

export function getAgentLiveActivities() {
  return loadAgentActivity()?.getInstances() ?? [];
}

export function startAgentLiveActivity(props: AgentActivityProps, staleDate?: Date) {
  return loadAgentActivity()?.start(props, undefined, staleDate) ?? null;
}
