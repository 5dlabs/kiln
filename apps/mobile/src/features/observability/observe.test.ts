import { afterEach, describe, expect, it, vi } from "vite-plus/test";

describe("observe native module guard", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("expo");
    vi.doUnmock("expo-constants");
    vi.doUnmock("expo-observe");
  });

  it("does not load expo-observe or throw when ExpoAppMetrics is missing from the native binary", async () => {
    const observeFactory = vi.fn(() => {
      throw new Error("Cannot find native module 'ExpoAppMetrics'");
    });
    vi.doMock("expo", () => ({
      requireOptionalNativeModule: (name: string) => (name === "ExpoAppMetrics" ? null : {}),
    }));
    vi.doMock("expo-constants", () => ({
      default: { expoConfig: { extra: { relay: { url: "https://relay.example" } } } },
    }));
    vi.doMock("expo-observe", () => observeFactory());

    const mod = await import("./observe");

    expect(observeFactory).not.toHaveBeenCalled();
    expect(mod.crashReportingAvailable).toBe(false);
    expect(() => mod.reportObservedError(new Error("boom"))).not.toThrow();
    await expect(mod.setCrashReportsEnabled(true)).resolves.toBeUndefined();
  });
});
