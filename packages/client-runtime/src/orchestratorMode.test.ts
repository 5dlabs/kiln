import { describe, expect, it } from "vite-plus/test";
import { ProviderInstanceId } from "@t3tools/contracts";

import { orchestratorModeSelection, orchestratorUnavailableReason } from "./orchestratorMode.ts";

describe("orchestratorMode", () => {
  const current = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5-codex",
  };
  const configuredOrchestrator = {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus-4-6",
    options: [{ id: "effort", value: "high" }],
  };

  it("reports unavailable until an executor model is configured", () => {
    expect(orchestratorUnavailableReason(null)).toBe(
      "Choose an executor model in Settings → Providers.",
    );
    expect(orchestratorUnavailableReason({ executorModelSelection: null })).toBe(
      "Choose an executor model in Settings → Providers.",
    );
    expect(orchestratorUnavailableReason({ executorModelSelection: current })).toBeNull();
  });

  it("switches to the configured orchestrator model when enabled, or keeps current if unset", () => {
    expect(
      orchestratorModeSelection({
        current,
        settings: { orchestratorModelSelection: configuredOrchestrator },
        enabled: true,
      }),
    ).toEqual({ ...configuredOrchestrator, orchestrator: true });

    expect(
      orchestratorModeSelection({
        current,
        settings: { orchestratorModelSelection: null },
        enabled: true,
      }),
    ).toEqual({ ...current, orchestrator: true });
  });

  it("strips the orchestrator marker when disabled", () => {
    const enabled = { ...configuredOrchestrator, orchestrator: true as const };
    const disabled = orchestratorModeSelection({
      current: enabled,
      settings: { orchestratorModelSelection: configuredOrchestrator },
      enabled: false,
    });
    expect(disabled).toEqual(configuredOrchestrator);
    expect("orchestrator" in disabled).toBe(false);
  });
});
