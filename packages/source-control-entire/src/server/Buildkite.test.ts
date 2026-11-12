import { describe, expect, it } from "vite-plus/test";

import { withBuildkiteJobs } from "./Buildkite.ts";
import { buildkiteBuildRef, entirePipeline } from "./entireChanges.ts";

const HEAD = "509e3d4027f3a44205a9710c2a8ea4f210c7ccfb";
const OTHER = "ec6b916c2dde674e284d7f7933939ea08fbb0d7f";

// Gates as recorded from Entire's API for a real change; the check run is constructed.
const pipeline = entirePipeline({
  head_sha: HEAD,
  gates: [
    {
      gate_key: "approvals",
      blocking: true,
      status: "skipped",
      state: "disabled",
      rationale: "No reviewers have approved this trail",
      evaluated_at_sha: HEAD,
    },
    { gate_key: "checks", blocking: true, status: "failed", rationale: "1 check failed" },
    { gate_key: "up_to_date", blocking: true, status: "passed", evaluated_at_sha: OTHER },
    { gate_key: "findings", blocking: false, status: "running" },
  ],
  checks: {
    availability: "available",
    runs: [
      {
        name: "acme/t3code",
        status: "completed",
        conclusion: "success",
        details_url: "https://buildkite.com/acme/t3code/builds/218",
        started_at: "2026-11-12T18:00:00Z",
        completed_at: "2026-11-12T18:00:42Z",
      },
    ],
  },
});
const [build] = pipeline.builds;

describe("entirePipeline", () => {
  it("reads a turned-off gate as off, never as passing or blocking", () => {
    expect(pipeline.gates).toEqual([
      {
        key: "approvals",
        state: "off",
        blocking: false,
        detail: "No reviewers have approved this trail",
        stale: false,
      },
      { key: "checks", state: "failed", blocking: true, detail: "1 check failed", stale: false },
      // Evaluated on an older head than the change's.
      { key: "up_to_date", state: "passed", blocking: true, detail: null, stale: true },
      // A status this version does not know is pending, not passed.
      { key: "findings", state: "pending", blocking: false, detail: null, stale: false },
    ]);
  });

  it("leaves a build's commit unverified until the CI system confirms it", () => {
    expect(build).toMatchObject({
      system: "Buildkite",
      name: "acme/t3code",
      status: "success",
      number: 218,
      durationMs: 42_000,
      commit: "unverified",
      jobs: [],
      jobsSource: "none",
    });
    expect(pipeline.buildsDetail).toBeNull();
  });

  it("says why there are no builds instead of listing none", () => {
    const detail = (availability: string) =>
      entirePipeline({ head_sha: HEAD, checks: { availability, runs: [] } }).buildsDetail;
    expect(detail("not_applicable")).toContain("No CI is connected");
    expect(detail("unavailable")).toContain("could not read");
    expect(detail("available")).toContain("No CI build has reported");
  });

  it("reads only Buildkite build links as Buildkite builds", () => {
    expect(buildkiteBuildRef("https://buildkite.com/acme/t3code/builds/218#job")).toEqual({
      organization: "acme",
      pipeline: "t3code",
      number: 218,
    });
    expect(buildkiteBuildRef("https://buildkite.com.evil.test/acme/t3code/builds/218")).toBeNull();
    expect(buildkiteBuildRef("https://buildkite.com/acme/t3code")).toBeNull();
  });
});

describe("withBuildkiteJobs", () => {
  const buildkite = {
    commit: HEAD,
    state: "failed",
    started_at: "2026-11-12T18:00:00Z",
    finished_at: "2026-11-12T18:01:10Z",
    jobs: [
      {
        id: "j1",
        type: "script",
        name: "Test",
        state: "passed",
        web_url: "https://buildkite.com/acme/t3code/builds/218#j1",
        started_at: "2026-11-12T18:00:00Z",
        finished_at: "2026-11-12T18:00:28Z",
      },
      { id: "w", type: "waiter" },
      { id: "j2", type: "script", name: "Build", state: "failed" },
      { id: "j3", type: "script", name: "Lint", state: "failed", soft_failed: true },
      { id: "j4", type: "script", name: "Publish", state: "waiting_failed" },
    ],
  };

  it("takes status and jobs from Buildkite once it confirms the commit", () => {
    const described = withBuildkiteJobs(build!, buildkite, HEAD);
    expect(described).toMatchObject({
      // Entire said success; Buildkite, which ran it, says failed.
      status: "failure",
      commit: "verified",
      durationMs: 70_000,
      jobsSource: "ci",
    });
    expect(described.jobs.map((job) => [job.name, job.status, job.durationMs])).toEqual([
      ["Test", "success", 28_000],
      ["Build", "failure", null],
      ["Lint", "neutral", null],
      // A state this version does not know never reads as passed.
      ["Publish", "pending", null],
    ]);
  });

  it("shows no jobs for a build of another commit", () => {
    expect(withBuildkiteJobs(build!, { ...buildkite, commit: OTHER }, HEAD)).toMatchObject({
      status: "success",
      commit: "mismatched",
      jobs: [],
      jobsDetail: expect.stringContaining("ec6b916"),
    });
  });

  it("stays unverified while Buildkite has not resolved the commit", () => {
    expect(withBuildkiteJobs(build!, { ...buildkite, commit: "HEAD" }, HEAD)).toBe(build);
  });
});
