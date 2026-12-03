import { describe, expect, it } from "vite-plus/test";
import { ProviderPromptWatchdog } from "./ProviderPromptWatchdog.ts";

describe("ProviderPromptWatchdog", () => {
  const fifteenMinutes = 15 * 60_000;

  it("starts only after acceptance and claims one silent prompt at its exact deadline", () => {
    const watch = new ProviderPromptWatchdog(fifteenMinutes);
    expect(watch.deadline("mine")).toBeNull();
    watch.accept("mine", 10);
    watch.accept("mine", 99);
    watch.progress("other", 100);
    const deadline = 10 + fifteenMinutes;
    expect(watch.deadline("mine")).toBe(deadline);
    expect(watch.claim("mine", deadline, deadline - 1)).toBe(false);
    expect(watch.claim("mine", deadline, deadline)).toBe(true);
    expect(watch.claim("mine", deadline, deadline + 1)).toBe(false);
  });

  it("does not interrupt during tools or approvals and restarts the interval only when both settle", () => {
    const watch = new ProviderPromptWatchdog(fifteenMinutes);
    watch.accept("mine", 10);
    watch.hold("mine", "tool", true, 20);
    watch.hold("mine", "approval", true, 25);
    watch.hold("mine", "tool", false, 26);
    expect(watch.deadline("mine")).toBeNull();
    watch.hold("mine", "approval", false, 27);
    expect(watch.deadline("mine")).toBe(27 + fifteenMinutes);
    watch.hold("mine", "approval", false, 28);
    expect(watch.deadline("mine")).toBe(27 + fifteenMinutes);
  });

  it("rejects a stale check after genuine progress, Stop, or a change of accepted prompt", () => {
    const watch = new ProviderPromptWatchdog(fifteenMinutes);
    watch.accept("mine", 0);
    watch.progress("mine", 1);
    expect(watch.claim("mine", fifteenMinutes, fifteenMinutes)).toBe(false);
    watch.finish("mine");
    expect(watch.claim("mine", fifteenMinutes + 1, fifteenMinutes + 1)).toBe(false);
    watch.accept("next", 2);
    watch.finish("mine");
    expect(watch.claim("mine", fifteenMinutes + 2, fifteenMinutes + 2)).toBe(false);
    expect(watch.deadline("next")).toBe(fifteenMinutes + 2);
  });
});
