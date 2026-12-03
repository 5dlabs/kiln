import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { ThreadEntireTrailHandoff } from "./entireTrailHandoff.ts";

const decode = Schema.decodeUnknownSync(ThreadEntireTrailHandoff);
const fields = {
  branch: "feature",
  commit: "abc123",
  updatedAt: "2026-11-27T12:00:00.000Z",
};

describe("ThreadEntireTrailHandoff", () => {
  it.each([
    { ...fields, status: "requested" },
    { ...fields, status: "started" },
    { ...fields, status: "verified", trailId: "trail-123", trailNumber: 123 },
    { ...fields, status: "failed", reason: "Read-back failed" },
  ])("decodes a $status record", (handoff) => {
    expect(decode(handoff)).toEqual(handoff);
  });

  it.each([
    { ...fields, status: "verified" },
    { ...fields, status: "verified", trailId: "trail-123", trailNumber: "123" },
    { ...fields, status: "failed" },
    { ...fields, status: "unknown" },
  ])("rejects an invalid $status record", (handoff) => {
    expect(() => decode(handoff)).toThrow();
  });
});
