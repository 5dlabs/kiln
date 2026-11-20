import { describe, expect, it } from "vite-plus/test";
import { localAcpBrand, orderLocalAcpRows } from "./localAcpBrand";

describe("local ACP provider presentation", () => {
  it.each([
    ["/opt/bin/openclaw", "openclaw"],
    ["C:\\bin\\OpenClaw.cmd", "openclaw"],
    ["hermes", "hermes"],
    ["/opt/bin/hermes-acp", "hermes"],
    ["fake-openclaw", undefined],
    [undefined, undefined],
  ])("recognizes only known executable names: %s", (path, brand) => {
    expect(localAcpBrand(path)).toBe(brand);
  });

  it("moves configured instances below Cursor without changing or enabling them", () => {
    const row = (driver: string, commandPath?: string) => ({
      driver,
      explicitInstance: { enabled: false, config: { source: "local", commandPath } },
    });
    const codex = row("codex"),
      cursor = row("cursor"),
      other = row("acpRegistry", "other");
    const openclaw = row("acpRegistry", "openclaw"),
      hermes = row("acpRegistry", "hermes-acp");
    const input = [codex, cursor, other, openclaw, hermes];
    expect(orderLocalAcpRows(input)).toEqual([codex, cursor, hermes, openclaw, other]);
    expect(input).toEqual([codex, cursor, other, openclaw, hermes]);
    expect(openclaw.explicitInstance.enabled).toBe(false);
    expect(orderLocalAcpRows([codex, cursor])).toEqual([codex, cursor]);
    expect(orderLocalAcpRows([other, openclaw])).toEqual([other, openclaw]);
  });
});
