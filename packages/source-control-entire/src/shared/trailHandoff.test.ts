import { describe, expect, it } from "vite-plus/test";
import {
  buildTrailHandoffBody,
  checkpointUploadGate,
  trailHandoffLabel,
  trailHandoffState,
  type TrailHandoffPackage,
} from "./trailHandoff.ts";

const branch = "t3/superbot";
const commit = "abc123";

const handoff: TrailHandoffPackage = {
  artifacts: [
    { kind: "specification", title: "Voice", markdown: "Spec text" },
    { kind: "acceptance_criteria", title: "Gates", markdown: "- passes" },
    { kind: "image", title: "Mock", path: "docs/mock.png", committed: true },
    { kind: "image", title: "Draft", path: "/tmp/draft.png", committed: false },
  ],
  history: [
    { threadId: "t1", title: "Plan", extract: { markdown: "PUBLIC-EXTRACT", audience: "public" } },
    {
      threadId: "t2",
      title: "Team",
      extract: { markdown: "TEAM-EXTRACT", audience: "private_repository_readers" },
    },
    {
      threadId: "t3",
      title: "SECRET-SESSION-TITLE",
      extract: { markdown: "SECRET-HISTORY", audience: "none" },
    },
  ],
  memory: [
    { id: "m1", scope: "shared", audience: "public", markdown: "PUBLIC-MEMORY" },
    { id: "m2", scope: "shared", audience: "private_repository_readers", markdown: "TEAM-MEMORY" },
    { id: "m3", scope: "shared", audience: "none", markdown: "SECRET-UNCLEARED" },
    { id: "m4", scope: "private", audience: "public", markdown: "SECRET-PRIVATE" },
    { id: "m5", scope: "agent_local", audience: "public", markdown: "SECRET-LOCAL" },
  ],
};

describe("buildTrailHandoffBody", () => {
  it.each([
    ["public", false],
    ["unknown", false],
    ["private", true],
  ] as const)("%s repository: team-cleared context included = %s", (visibility, team) => {
    const body = buildTrailHandoffBody({ branch, commit, visibility, handoff });
    for (const kept of [
      "Spec text",
      "- passes",
      "`docs/mock.png` at `abc123`",
      "PUBLIC-EXTRACT",
      "PUBLIC-MEMORY",
      "`t2`",
      "`t3`",
    ])
      expect(body.markdown).toContain(kept);
    expect(body.markdown).not.toMatch(/SECRET|draft\.png/);
    expect(body.markdown.includes("TEAM-EXTRACT")).toBe(team);
    expect(body.markdown.includes("Planning session: Team")).toBe(team);
    expect(body.markdown.includes("TEAM-MEMORY")).toBe(team);
    expect(body.withheld).toHaveLength(team ? 3 : 4);
  });
});

describe("checkpointUploadGate", () => {
  const safe = {
    enabled: true,
    checkpointPushDisabled: true,
    checkpointPushPolicy: "manual",
    checkpointSyncRemote: "origin",
  } as const;
  it.each([
    ["unknown posture", null, false],
    ["checkout not set up", { ...safe, enabled: false }, true],
    ["manual and disabled, same remote", safe, true],
    [
      "manual and disabled, other destination",
      { ...safe, checkpointSyncRemote: "checkpoints" },
      true,
    ],
    ["destination unknown", { ...safe, checkpointSyncRemote: undefined }, false],
    ["automatic policy", { ...safe, checkpointPushPolicy: "automatic" }, false],
    ["policy unknown", { ...safe, checkpointPushPolicy: undefined }, false],
    ["push not disabled", { ...safe, checkpointPushDisabled: false }, false],
    [
      "automatic to another destination",
      {
        ...safe,
        checkpointPushDisabled: false,
        checkpointPushPolicy: "automatic",
        checkpointSyncRemote: "checkpoints",
      },
      false,
    ],
  ] as const)("%s → allowed %s", (_name, posture, allowed) => {
    expect(checkpointUploadGate({ posture, pushRemote: "origin" }).allowed).toBe(allowed);
  });

  it("names a mismatched destination instead of hiding it", () => {
    expect(
      checkpointUploadGate({
        posture: { ...safe, checkpointSyncRemote: "checkpoints" },
        pushRemote: "origin",
      }).reason,
    ).toBe("Checkpoints stay local; a manual push would send them to checkpoints, not origin.");
  });
});

describe("trailHandoffState", () => {
  const readBack = { branch, headSha: commit, trail: { id: "trail-9", number: 9 } };
  it.each([
    ["no CLI result yet", { cli: null, readBack: null }, "requested"],
    ["CLI failed", { cli: { ok: false, detail: "not signed in" }, readBack: null }, "failed"],
    ["CLI ok, not read back", { cli: { ok: true }, readBack: null }, "started"],
    ["read back matches", { cli: { ok: true }, readBack }, "verified"],
    ["no Trail", { cli: { ok: true }, readBack: { ...readBack, trail: undefined } }, "failed"],
    ["other branch", { cli: { ok: true }, readBack: { ...readBack, branch: "main" } }, "failed"],
    ["other commit", { cli: { ok: true }, readBack: { ...readBack, headSha: "def456" } }, "failed"],
    [
      "unknown commit",
      { cli: { ok: true }, readBack: { ...readBack, headSha: undefined } },
      "failed",
    ],
  ] as const)("%s → %s", (_name, patch, status) => {
    expect(trailHandoffState({ branch, commit, ...patch }).status).toBe(status);
  });

  it("labels only a read-back Trail as handed off to a numbered Trail", () => {
    expect(
      trailHandoffLabel(trailHandoffState({ branch, commit, cli: { ok: true }, readBack })),
    ).toBe("Handed off to Entire Trail #9");
    expect(
      trailHandoffLabel(trailHandoffState({ branch, commit, cli: { ok: true }, readBack: null })),
    ).toBe("Handed off t3/superbot to Entire; Trail not yet confirmed");
  });
});
