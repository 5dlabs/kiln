import { describe, expect, it } from "vite-plus/test";
import { MessageId, ProviderInstanceId, ScheduledTaskId } from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import { withOrchestratorBrief } from "./orchestratorBrief.ts";

const makeMessage = (
  overrides: Partial<ProviderAdapter.ProviderAdapterV2TurnMessage> = {},
): ProviderAdapter.ProviderAdapterV2TurnMessage => ({
  messageId: MessageId.make("message:1"),
  text: "Refactor the auth middleware.",
  attachments: [],
  createdBy: "user",
  creationSource: "web",
  ...overrides,
});

const orchestratorSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-4-6",
  orchestrator: true as const,
};

const plainSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-4-6",
};

const executorSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5-codex",
};

describe("withOrchestratorBrief", () => {
  it.each([
    {
      name: "prepends the brief for a user message in orchestrator mode",
      message: makeMessage(),
      modelSelection: orchestratorSelection,
      executorModelSelection: executorSelection,
      shouldPrepend: true,
    },
    {
      name: "prepends the brief for a scheduled-task message in orchestrator mode",
      message: makeMessage({
        createdBy: "system",
        creationSource: "server",
        scheduledTaskId: ScheduledTaskId.make("task:1"),
      }),
      modelSelection: orchestratorSelection,
      executorModelSelection: executorSelection,
      shouldPrepend: true,
    },
    {
      name: "skips non-orchestrator selections",
      message: makeMessage(),
      modelSelection: plainSelection,
      executorModelSelection: executorSelection,
      shouldPrepend: false,
    },
    {
      name: "skips when no executor is configured",
      message: makeMessage(),
      modelSelection: orchestratorSelection,
      executorModelSelection: null,
      shouldPrepend: false,
    },
    {
      name: "skips slash commands",
      message: makeMessage({ text: "  /compact" }),
      modelSelection: orchestratorSelection,
      executorModelSelection: executorSelection,
      shouldPrepend: false,
    },
    {
      name: "skips non-scheduled system messages",
      message: makeMessage({ createdBy: "system", creationSource: "server" }),
      modelSelection: orchestratorSelection,
      executorModelSelection: executorSelection,
      shouldPrepend: false,
    },
  ])("$name", ({ message, modelSelection, executorModelSelection, shouldPrepend }) => {
    const result = withOrchestratorBrief(message, { modelSelection, executorModelSelection });
    if (shouldPrepend) {
      expect(result.text).toContain("<t3_orchestrator_mode>");
      expect(result.text).toContain("`codex/gpt-5-codex`");
      expect(result.text).toContain("delegate_task");
      expect(result.text.endsWith(message.text)).toBe(true);
    } else {
      expect(result).toBe(message);
    }
  });
});
