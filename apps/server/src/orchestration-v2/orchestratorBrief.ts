import type { ModelSelection } from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { isOrchestratorModelSelection } from "@t3tools/shared/model";

const orchestratorBrief = (executor: ModelSelection) =>
  `You are the orchestrator in this conversation. Plan the work, make the design decisions, and review the results. Hand concrete execution (searches, edits, builds, tests) to the executor with \`delegate_task\`: omit \`target\` and it runs on the executor model (\`${executor.instanceId}/${executor.model}\`). Give each task a self-contained brief with the goal, the files involved, and how to verify. Review what comes back, then re-delegate or fix it before you reply. Do trivial steps yourself. If \`delegate_task\` is unavailable or fails, do the work yourself and say so.`;

export const withOrchestratorBrief = (
  message: ProviderAdapter.ProviderAdapterV2TurnMessage,
  input: {
    readonly modelSelection: ModelSelection;
    readonly executorModelSelection: ModelSelection | null;
  },
): ProviderAdapter.ProviderAdapterV2TurnMessage => {
  if (
    !isOrchestratorModelSelection(input.modelSelection) ||
    input.executorModelSelection === null ||
    (message.createdBy === "system" && message.scheduledTaskId === undefined) ||
    message.text.trimStart().startsWith("/")
  ) {
    return message;
  }
  return {
    ...message,
    text: `<t3_orchestrator_mode>\n${orchestratorBrief(input.executorModelSelection)}\n</t3_orchestrator_mode>\n\n${message.text}`,
  };
};
