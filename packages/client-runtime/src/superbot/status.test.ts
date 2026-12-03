import type { EnvironmentThreadShell } from "../state/models.ts";
import type {
  ServerProvider,
  SourceControlDiscoveryResult,
  ThreadEntireTrailHandoff,
} from "@t3tools/contracts";
import { ProviderInstanceId, RunId, SourceControlProviderKind } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";
import {
  entireTrailHandoffLabel,
  entireTrailStatus,
  executionHarnessStatus,
  PROVIDER_CHECK_STALE_MS,
} from "./status.ts";

const connected = { phase: "connected", error: null, traceId: null } as const;
const reconnecting = { phase: "reconnecting", error: "socket closed", traceId: null } as const;
const NOW = Date.parse("2026-11-18T10:00:00.000Z");
const openclaw = ProviderInstanceId.make("openclaw");
const codex = ProviderInstanceId.make("codex");
const runId = RunId.make("run-1");

function provider(patch: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: openclaw,
    driver: "acpRegistry",
    displayName: "OpenClaw",
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-11-18T09:58:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...patch,
  } as ServerProvider;
}

type Thread = Pick<
  EnvironmentThreadShell,
  "providerInstanceId" | "providerInstanceHistory" | "latestRun" | "runtime"
>;

/** A thread whose latest run has the given status, as `presentThreadShell` derives it. */
function thread(
  status: NonNullable<EnvironmentThreadShell["latestRun"]>["status"] | "idle",
  patch: Partial<Thread> = {},
): Thread {
  const active = ["preparing", "queued", "starting", "running", "waiting"].includes(status);
  return {
    providerInstanceId: openclaw,
    providerInstanceHistory: [openclaw],
    latestRun: {
      runId,
      status: status === "idle" ? "completed" : status,
      requestedAt: "2026-11-18T09:59:00.000Z",
      startedAt: "2026-11-18T09:59:01.000Z",
      completedAt: active ? null : "2026-11-18T09:59:30.000Z",
      assistantMessageId: null,
    },
    runtime: {
      status,
      activeRunId: active ? runId : null,
      providerInstanceId: openclaw,
      providerName: null,
      lastError: status === "failed" ? "agent exited" : null,
      updatedAt: "2026-11-18T09:59:30.000Z",
    },
    ...patch,
  };
}

function harness(patch: Partial<Parameters<typeof executionHarnessStatus>[0]> = {}) {
  return executionHarnessStatus({
    connection: connected,
    nowMs: NOW,
    thread: thread("running"),
    runs: [{ id: runId, providerInstanceId: openclaw }],
    provider: provider(),
    ...patch,
  });
}

describe("executionHarnessStatus", () => {
  it("requires the latest run to be in progress even when runtime reports activity", () => {
    const running = thread("running");
    expect(
      harness({
        thread: { ...running, latestRun: { ...running.latestRun!, status: "completed" } },
      }).current.level,
    ).toBe("unverified");
  });

  it("requires a ready check from the provider that owns the run", () => {
    expect(harness({ provider: provider({ instanceId: codex }) }).current.level).toBe("unverified");
  });

  it("verifies current activity only for a turn in progress on the configured provider", () => {
    const status = harness();
    expect(status.configured.level).toBe("configured");
    expect(status.current).toMatchObject({
      level: "verified",
      summary: "OpenClaw (acpRegistry) is running a turn now.",
    });
  });

  it.each([
    ["completed", "completed"],
    ["cancelled", "cancelled"],
    ["interrupted", "interrupted"],
    ["idle", "completed"],
  ] as const)("a %s run is history, never a live connection", (runtimeStatus, runStatus) => {
    const status = harness({ thread: thread(runtimeStatus) });
    expect(status.current.level).toBe("unverified");
    expect(status.lastExecution).toMatchObject({
      level: "unverified",
      summary: `Last run ${runStatus} at 2026-11-18T09:59:30.000Z. This is history, not a live connection.`,
    });
  });

  it("reports a failed run as an error in history without claiming a live connection", () => {
    const status = harness({ thread: thread("failed") });
    expect(status.lastExecution.level).toBe("error");
    expect(status.current.level).toBe("unverified");
  });

  it.each(["preparing", "queued", "starting"] as const)(
    "a %s run is not proof the provider session is up",
    (runtimeStatus) => {
      expect(harness({ thread: thread(runtimeStatus) }).current).toMatchObject({
        level: "unverified",
        summary: `Run is ${runtimeStatus}; the provider has not started a turn yet.`,
      });
    },
  );

  it("a run whose provider turn already ended is not current activity", () => {
    const running = thread("running");
    const ended = { ...running, latestRun: { ...running.latestRun!, turnEnded: true } };
    expect(harness({ thread: ended }).current.level).toBe("unverified");
  });

  it("a reconnecting environment does not keep earlier evidence as current", () => {
    const status = harness({ connection: reconnecting });
    expect(status.current.level).toBe("disconnected");
    expect(status.configured.level).toBe("configured");
  });

  it("a stale provider check cannot verify current activity", () => {
    const status = harness({ nowMs: NOW + PROVIDER_CHECK_STALE_MS + 60_000 });
    expect(status.current).toMatchObject({
      level: "unverified",
      summary: "A turn is running, but this lacks a recent provider check.",
    });
    expect(status.configured.evidence[0]).toContain("(stale)");
  });

  it("a provider change before it has run keeps the last run attributed to the old provider", () => {
    const status = harness({ runs: [{ id: runId, providerInstanceId: codex }] });
    expect(status.current).toMatchObject({
      level: "unverified",
      summary: "A turn is running on codex, not the configured provider.",
    });
    expect(status.lastExecution.summary).toBe(
      "Last run (running) used codex, not the configured openclaw.",
    );
  });

  it("takes provider identity from the run record, not first-use history order", () => {
    const status = harness({
      thread: { ...thread("running"), providerInstanceHistory: [openclaw, codex] },
    });
    expect(status.current.level).toBe("verified");
    expect(status.lastExecution.evidence).toContain("Ran on: openclaw");
  });

  it.each([
    ["detail not loaded", { runs: null }],
    ["run record missing", { runs: [] }],
  ] as const)("unknown run identity (%s) stays unverified", (_name, patch) => {
    const status = harness(patch);
    expect(status.current).toMatchObject({
      level: "unverified",
      summary: "A turn is running, but the provider it runs on is unknown.",
    });
    expect(status.lastExecution.evidence).toContain("Ran on: unknown (run record not loaded)");
  });

  it("an active run other than the latest run cannot be attributed", () => {
    const running = thread("running");
    const other = RunId.make("run-0");
    const status = harness({
      thread: { ...running, runtime: { ...running.runtime!, activeRunId: other } },
      runs: [
        { id: runId, providerInstanceId: openclaw },
        { id: other, providerInstanceId: openclaw },
      ],
    });
    expect(status.current.level).toBe("unverified");
  });

  it("a future-dated provider check is not fresh", () => {
    const status = harness({ provider: provider({ checkedAt: "2026-11-18T10:05:00.000Z" }) });
    expect(status.current).toMatchObject({
      level: "unverified",
      summary: "A turn is running, but this lacks a recent provider check.",
    });
    expect(status.configured.evidence[0]).toContain("(future-dated)");
  });

  it.each([
    ["unknown sign-in", { provider: provider({ auth: { status: "unknown" } }) }, "unverified"],
    [
      "unauthenticated sign-in",
      { provider: provider({ auth: { status: "unauthenticated" } }) },
      "unverified",
    ],
    ["not installed", { provider: provider({ installed: false }) }, "unverified"],
    ["warning check", { provider: provider({ status: "warning" }) }, "unverified"],
    ["unparsable checkedAt", { provider: provider({ checkedAt: "not-a-date" }) }, "unverified"],
    ["missing instance", { provider: undefined }, "not_configured"],
    ["disabled instance", { provider: provider({ enabled: false }) }, "not_configured"],
    ["failed check", { provider: provider({ status: "error" }) }, "error"],
  ] as const)("%s → %s now", (_name, patch, level) => {
    expect(harness(patch).current.level).toBe(level);
  });

  it("verifies a waiting run only while its provider turn has not ended", () => {
    const waiting = thread("waiting");
    expect(harness({ thread: waiting }).current).toMatchObject({
      level: "verified",
      summary: "OpenClaw (acpRegistry) is waiting for input in a turn now.",
    });
    expect(
      harness({
        thread: { ...waiting, latestRun: { ...waiting.latestRun!, turnEnded: true } },
      }).current.level,
    ).toBe("unverified");
  });

  it("stays unverified when a running runtime has a lingering lastError", () => {
    const running = thread("running");
    expect(
      harness({
        thread: { ...running, runtime: { ...running.runtime!, lastError: "previous failure" } },
      }).current.level,
    ).toBe("unverified");
  });

  it("treats checkedAt at exactly the 10-minute boundary as fresh and 1ms older as stale", () => {
    const exactBoundary = "2026-11-18T09:50:00.000Z";
    const oneMsPast = "2026-11-18T09:49:59.999Z";
    expect(NOW - Date.parse(exactBoundary)).toBe(PROVIDER_CHECK_STALE_MS);
    expect(NOW - Date.parse(oneMsPast)).toBe(PROVIDER_CHECK_STALE_MS + 1);
    expect(harness({ provider: provider({ checkedAt: exactBoundary }) }).current.level).toBe(
      "verified",
    );
    expect(harness({ provider: provider({ checkedAt: oneMsPast }) }).current.level).toBe(
      "unverified",
    );
  });

  it.each(["queued", "starting"] as const)(
    "stays unverified when runtime is running but latestRun reports %s",
    (latestRunStatus) => {
      const running = thread("running");
      const status = harness({
        thread: {
          ...running,
          latestRun: { ...running.latestRun!, status: latestRunStatus },
        },
      });
      expect(status.current).toMatchObject({
        level: "unverified",
        summary: `The latest run record reports ${latestRunStatus}.`,
      });
    },
  );

  it("a chat that never ran has no execution history", () => {
    const status = harness({
      thread: { ...thread("idle"), latestRun: null, runtime: null, providerInstanceHistory: [] },
    });
    expect(status.lastExecution.summary).toBe("No run has been observed for this chat.");
    expect(status.current.level).toBe("unverified");
  });
});

function discovery(
  entire: Partial<SourceControlDiscoveryResult["sourceControlProviders"][number]> | null,
): SourceControlDiscoveryResult {
  return {
    versionControlSystems: [],
    sourceControlProviders: entire
      ? [
          {
            kind: SourceControlProviderKind.make("entire"),
            label: "Entire",
            status: "available",
            version: Option.some("0.9.0"),
            installHint: "Install the Entire CLI",
            detail: Option.none(),
            auth: {
              status: "authenticated",
              account: Option.some("me"),
              host: Option.none(),
              detail: Option.none(),
            },
            ...entire,
          },
        ]
      : [],
  };
}

describe("entireTrailStatus", () => {
  it.each([
    ["offline", { connection: reconnecting }, "disconnected"],
    ["still checking", { discovery: null }, "unverified"],
    ["check failed", { error: "timed out" }, "unverified"],
    ["host absent", { discovery: discovery(null) }, "not_configured"],
    ["CLI missing", { discovery: discovery({ status: "missing" }) }, "not_configured"],
    [
      "signed out",
      {
        discovery: discovery({
          auth: {
            status: "unauthenticated",
            account: Option.none(),
            host: Option.none(),
            detail: Option.none(),
          },
        }),
      },
      "not_configured",
    ],
    ["signed in", {}, "configured"],
  ] as const)("%s → %s", (_name, patch, level) => {
    const status = entireTrailStatus({
      connection: connected,
      discovery: discovery({}),
      error: null,
      ...patch,
    });
    expect(status.level).toBe(level);
  });

  it("a CLI sign-in claims neither server reachability nor per-run trail capture", () => {
    const status = entireTrailStatus({
      connection: connected,
      discovery: discovery({}),
      error: null,
    });
    expect(status.summary).toBe("Entire CLI reports a signed-in account.");
    expect(status.evidence).toContain(
      "Entire server reachability and per-run trail capture are not checked here.",
    );
  });
});

describe("entireTrailHandoffLabel", () => {
  const fields = { branch: "feature", commit: "abc123", updatedAt: "2026-11-27T12:00:00.000Z" };

  it.each<[ThreadEntireTrailHandoff | null | undefined, string | null]>([
    [undefined, null],
    [null, null],
    [{ ...fields, status: "requested" }, "Handing off feature to an Entire Trail"],
    [{ ...fields, status: "started" }, "Handed off feature to Entire; Trail not yet confirmed"],
    [
      { ...fields, status: "verified", trailId: "trail-123", trailNumber: 123 },
      "Handed off to Entire Trail #123",
    ],
    [
      { ...fields, status: "failed", reason: "Read-back failed" },
      "Entire handoff failed: Read-back failed",
    ],
  ])("renders the persisted handoff label for %j", (handoff, label) => {
    expect(entireTrailHandoffLabel(handoff)).toBe(label);
  });
});
