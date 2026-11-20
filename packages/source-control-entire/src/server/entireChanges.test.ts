import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { parseEntireRepositoryPath } from "../shared/definition.ts";

import { classifyEntireResponse, decodeEntireResponse, entireApiBaseUrl } from "./EntireApi.ts";
import {
  diffStats,
  entireAccount,
  entireApprovalComments,
  entireChangeReference,
  EntireChangeSchema,
  entireChecks,
  entireChecksState,
  entireCloneUrl,
  entireCommits,
  EntireDiscussionListSchema,
  entireOverviewThreads,
  entireReviewThreads,
  entireAttentionTargets,
  entireUnresolvedCount,
  EntireTrailSchema,
  entireViewerPermissions,
  toChangeRequest,
  toChangeRequestParent,
  toProviderChangeRequest,
} from "./entireChanges.ts";

const repository = parseEntireRepositoryPath("et/acme/web")!;
const REPO_ID = "01REPOWEB";

// Recorded from Entire's API for a real trail, with the account's identity replaced.
const CHANGE_RESPONSE = JSON.stringify({
  $schema: "https://aws-us-east-2.api.entire.io/api/v1/schemas/TrailDetailResponse.json",
  id: "01CHANGE",
  number: 1,
  url: "https://entire.com/et/acme/web/trails/1",
  title: "probe/change-one",
  status: "open",
  branch: "probe/change-one",
  original_branch: "probe/change-one",
  base: "main",
  author: {
    id: "01ACCOUNT",
    login: "octo",
    identity: { kind: "account", display_name: "Octo Cat", avatar_url: "https://a.test/octo.png" },
  },
  reviewers: [],
  ready_for_review: false,
  has_code_changes: true,
  created_at: "2026-11-12T17:55:03.752Z",
  updated_at: "2026-11-12T17:55:19.172Z",
  merged_at: null,
  parent: {
    id: "01TRAIL",
    number: 12,
    project_id: "01PROJECT",
    host: "et",
    project: "acme",
    url: "https://entire.com/et/acme/-/trails/12",
  },
  actions: {
    approve: { state: "unavailable", reason: "approvals_disabled" },
    merge: { state: "enabled", reason: null },
    update_branch: { state: "unavailable", reason: "branch_up_to_date" },
  },
  mergeability: {
    mergeable: true,
    behind_by: 0,
    conflict_status: "clean",
    head_sha: "509e3d4027f3a44205a9710c2a8ea4f210c7ccfb",
    checks: { availability: "not_applicable", runs: [] },
  },
  head_sha: "509e3d4027f3a44205a9710c2a8ea4f210c7ccfb",
});

const TRAIL_RESPONSE = JSON.stringify({
  id: "01TRAIL",
  number: 12,
  url: "https://entire.com/et/acme/-/trails/12",
  title: "Probe: greet trails",
  body: "Disposable trail.",
  status: "open",
  author: { login: "octo", displayName: "Octo Cat", avatarUrl: null },
  createdAt: "2026-11-12T17:55:03.591Z",
  changes: [
    {
      id: "01CHANGE",
      repositoryId: REPO_ID,
      repository: "web",
      branch: "probe/change-one",
      base: "main",
      number: 1,
      title: "probe/change-one",
      status: "open",
      updatedAt: "2026-11-12T17:55:19.172Z",
      mergeability: { conflict_status: "clean" },
    },
    {
      id: "01OTHER",
      repositoryId: "01REPOAPI",
      repository: "api",
      branch: "probe/api",
      base: "main",
      number: 1,
      title: "API side",
      status: "merged",
    },
  ],
});

const decode = <S extends Parameters<typeof decodeEntireResponse>[2]>(
  name: string,
  schema: S,
  body: string,
) => {
  const decoded = decodeEntireResponse("test", name, schema, body);
  if (Result.isFailure(decoded)) throw decoded.failure;
  return decoded.success;
};

const change = decode("TrailDetailResponse", EntireChangeSchema, CHANGE_RESPONSE);
const trail = decode("TrailResponse", EntireTrailSchema, TRAIL_RESPONSE);

describe("Entire API responses", () => {
  it("reads a change titled by its trail, and no draft where readiness is not tracked", () => {
    expect(
      toProviderChangeRequest({
        change,
        repository,
        trailTitle: trail.title,
        mergeability: change.mergeability,
      }),
    ).toMatchObject({
      number: 1,
      title: "Probe: greet trails",
      url: "https://entire.com/et/acme/web/trails/1",
      author: { login: "octo", name: "Octo Cat" },
      headBranch: "probe/change-one",
      baseBranch: "main",
      state: "open",
      // The recorded repository has no approval gate, so `ready_for_review: false` says nothing.
      isDraft: false,
      mergeability: "mergeable",
      checksState: null,
    });
    expect(toChangeRequest({ change, repository, trailTitle: null })).toMatchObject({
      provider: "entire",
      title: "probe/change-one",
      headSha: "509e3d4027f3a44205a9710c2a8ea4f210c7ccfb",
    });
    expect(
      toProviderChangeRequest({
        change: { ...change, actions: { approve: { state: "enabled" } } },
        repository,
      }).isDraft,
    ).toBe(true);
  });

  it("fails by name when Entire drops a field a change cannot be shown without", () => {
    const { base: _base, ...withoutBase } = JSON.parse(CHANGE_RESPONSE);
    const decoded = decodeEntireResponse(
      "getChangeRequest",
      "TrailDetailResponse",
      EntireChangeSchema,
      JSON.stringify(withoutBase),
    );
    expect(Result.isFailure(decoded) && decoded.failure).toMatchObject({
      reason: "invalid-response",
      detail: expect.stringContaining("TrailDetailResponse"),
    });
    expect(
      Result.isFailure(
        decodeEntireResponse("list", "TrailsListResponse", EntireChangeSchema, "<html>"),
      ),
    ).toBe(true);
  });

  it.each([
    [401, "unauthenticated", "entire login"],
    [403, "forbidden", "No access to this repository"],
    [404, "not-found", "Trail not found"],
    [429, "rate-limited", "rate limit"],
    [500, "failed", "HTTP 500"],
  ] as const)("reads HTTP %i as %s", (status, reason, detail) => {
    const error = classifyEntireResponse({
      operation: "getChangeRequest",
      status,
      body:
        status === 404
          ? '{"code":"not_found","detail":"Trail not found","status":404}'
          : status === 403
            ? '{"error":"No access to this repository"}'
            : "",
      retryAfter: status === 429 ? "30" : undefined,
      now: 1_000,
    });
    expect(error.reason).toBe(reason);
    expect(error.detail).toContain(detail);
    expect(error.retryAt).toBe(status === 429 ? 31_000 : undefined);
  });

  it("offers only what Entire says the viewer may do", () => {
    expect(entireViewerPermissions(change)).toMatchObject({
      actions: ["merge", "close"],
      // Approvals are turned off for this repository.
      verdicts: [],
    });
    expect(
      entireViewerPermissions({
        ...change,
        ready_for_review: true,
        actions: {
          merge: { state: "unavailable", reason: "gates_blocking" },
          approve: { state: "enabled" },
        },
      }),
    ).toMatchObject({ actions: ["draft", "close"], verdicts: ["approve", "request-changes"] });
    expect(entireViewerPermissions({ ...change, status: "merged" }).actions).toEqual([]);
    expect(entireViewerPermissions({ ...change, status: "closed" }).actions).toEqual(["reopen"]);
  });
});

describe("trails and their changes", () => {
  it("keeps the trail's number apart from each repository's change number", () => {
    expect(toChangeRequestParent({ trail, repository, repoId: REPO_ID, number: 1 })).toEqual({
      number: 12,
      title: "Probe: greet trails",
      url: "https://entire.com/et/acme/-/trails/12",
      changes: [
        {
          repository: "et/acme/web",
          number: 1,
          title: "Probe: greet trails",
          state: "open",
          url: "https://entire.com/et/acme/web/trails/1",
          current: true,
        },
        {
          // Another repository's change 1 is not this one.
          repository: "et/acme/api",
          number: 1,
          title: "API side",
          state: "merged",
          url: "https://entire.com/et/acme/api/trails/1",
          current: false,
        },
      ],
    });
  });
});

describe("activity", () => {
  it("reads commits oldest first and skips other timeline events", () => {
    expect(
      entireCommits({
        items: [
          {
            id: "commit-b",
            kind: "commit",
            occurredAt: "2026-11-12T18:00:00.000Z",
            title: "second",
            commitSha: "bbb",
            additions: 3,
            deletions: 1,
          },
          { id: "trail-created-1", kind: "trail_created", occurredAt: "2026-11-12T17:00:00.000Z" },
          {
            id: "commit-a",
            kind: "commit",
            occurredAt: "2026-11-12T17:30:00.000Z",
            title: "first",
            commitSha: "aaa",
          },
        ],
      }).map((commit) => commit.oid),
    ).toEqual(["aaa", "bbb"]);
  });

  it("reads only the first open changes of a listing again for checks and comments", () => {
    const changes = [
      { number: 1, status: "merged" },
      { number: 2, status: "open" },
      { number: 3, status: "closed" },
      { number: 4, status: "open" },
      { number: 5, status: "open" },
    ];
    // Closed and merged changes neither get read nor use up the cap.
    expect([...entireAttentionTargets(changes, 2)]).toEqual([2, 4]);
    expect([...entireAttentionTargets(changes, 30)]).toEqual([2, 4, 5]);
  });

  it("reads agent review findings as review threads on the lines they name", () => {
    // Shaped like Entire's TrailDiscussionsListResponseBody for a trail with agent findings.
    const discussions = decode(
      "TrailDiscussionsListResponseBody",
      EntireDiscussionListSchema,
      JSON.stringify({
        items: [
          {
            id: "finding-open",
            kind: "code_review",
            resolved: false,
            message_count: 0,
            created_at: "2026-11-13T14:22:24.373Z",
            review_comment: {
              id: "rc-open",
              body: "Cut the docstring to one line.",
              severity: "low",
              confidence: 0.5,
              status: "open",
              stale_outcome: "current",
              actor_display_name: "Entire review",
              location: { file_path: ".dagger/main.dang", start_line: 14, end_line: 19 },
            },
          },
          {
            id: "finding-dismissed",
            kind: "code_review",
            resolved: false,
            review_comment: {
              id: "rc-dismissed",
              body: "Rename this.",
              status: "dismissed",
              location: { file_path: "src/a.ts", start_line: 3 },
            },
          },
          {
            id: "finding-stale",
            kind: "code_review",
            resolved: false,
            review_comment: {
              id: "rc-stale",
              body: "Handle the error.",
              status: "open",
              stale_outcome: "stale",
              location: { file_path: "src/b.ts", start_line: null, end_line: null },
            },
          },
          {
            id: "finding-new-status",
            kind: "code_review",
            resolved: false,
            review_comment: {
              id: "rc-new",
              body: "Check the timeout.",
              status: "awaiting_author",
              location: { file_path: "src/c.ts", start_line: 7 },
            },
          },
          {
            id: "finding-no-body",
            kind: "code_review",
            resolved: false,
            review_comment: { id: null, body: null, status: "open" },
          },
          {
            id: "finding-unlocated",
            kind: "code_review",
            resolved: false,
            review_comment: { id: "rc-whole", body: "Add a changelog entry.", status: "open" },
          },
          {
            id: "talk",
            kind: "general",
            resolved: false,
            review_comment: null,
            messages: [
              { id: "m1", author: "octo", body: "Ship it?", created_at: "2026-11-13T15:00:00Z" },
            ],
          },
        ],
      }),
    );
    const url = "https://entire.com/et/acme/web/trails/1";
    const threads = entireReviewThreads(discussions, url);
    expect(
      threads.map((t) => [t.id, t.path, t.line, t.isResolved, t.isOutdated, t.canResolve]),
    ).toEqual([
      ["finding-open", ".dagger/main.dang", 19, false, false, true],
      // Entire closed it, and reopening the discussion would not reopen it.
      ["finding-dismissed", "src/a.ts", 3, true, false, false],
      ["finding-stale", "src/b.ts", null, false, true, true],
      // A status this mapping does not know stays open.
      ["finding-new-status", "src/c.ts", 7, false, false, true],
    ]);
    expect(threads[0]!.comments).toEqual([
      {
        id: "rc-open",
        author: { login: "Entire review", name: null, avatarUrl: null },
        body: "**low** severity · 50% confidence\n\nCut the docstring to one line.",
        createdAt: "2026-11-13T14:22:24.373Z",
        url,
      },
    ]);
    // Open, stale and unknown-status findings, the unlocated finding and the discussion count;
    // the dismissed finding and the one with no text do not.
    expect(entireUnresolvedCount(discussions)).toBe(5);
    expect(entireOverviewThreads(discussions, url).map((t) => [t.id, t.comments[0]?.body])).toEqual(
      [
        ["finding-unlocated", "Add a changelog entry."],
        ["talk", "Ship it?"],
      ],
    );
  });

  it("reads a discussion as one thread and an approval as a review", () => {
    const [thread] = entireOverviewThreads(
      {
        items: [
          {
            id: "d1",
            resolved: true,
            messages: [
              {
                id: "m1",
                author: "octo",
                body: "Rollout plan?",
                created_at: "2026-11-12T18:00:00Z",
                replies: [
                  {
                    id: "m2",
                    author: "hubot",
                    body: "Friday.",
                    created_at: "2026-11-12T18:05:00Z",
                  },
                ],
              },
            ],
          },
          { id: "empty", resolved: false, messages: [] },
        ],
      },
      "https://entire.com/et/acme/web/trails/1",
    );
    expect(thread).toMatchObject({ id: "d1", isResolved: true, path: null, line: null });
    expect(thread?.comments.map((comment) => comment.id)).toEqual(["m1", "m2"]);
    expect(
      entireApprovalComments(
        {
          approvals: [
            { id: "a1", author: "octo", event: "approve", created_at: "2026-11-12T19:00:00Z" },
            { id: "a2", author: "hubot", event: "request_changes", body: "Fix it" },
          ],
        },
        "https://entire.com/et/acme/web/trails/1",
      ).map((comment) => comment.reviewState),
    ).toEqual(["APPROVED", "CHANGES_REQUESTED"]);
  });

  it("reads check runs and their overall state", () => {
    const checks = entireChecks({
      checks: {
        runs: [
          {
            name: "buildkite/monorepo",
            status: "completed",
            conclusion: "success",
            details_url: "https://buildkite.com/acme/monorepo/builds/42",
            app_name: "Buildkite",
          },
          { name: "dagger-check", status: "in_progress" },
        ],
      },
    });
    expect(checks).toEqual([
      {
        name: "buildkite/monorepo",
        status: "success",
        description: "Buildkite",
        url: "https://buildkite.com/acme/monorepo/builds/42",
      },
      { name: "dagger-check", status: "pending", description: null, url: null },
    ]);
    expect(entireChecksState(checks)).toBe("pending");
    expect(entireChecksState([])).toBeNull();
    expect(
      entireChecksState(
        entireChecks({
          checks: { runs: [{ name: "x", status: "completed", conclusion: "failure" }] },
        }),
      ),
    ).toBe("failing");
  });

  it("totals a unified diff", () => {
    expect(
      diffStats(
        [
          "diff --git a/NOTES.md b/NOTES.md",
          "new file mode 100644",
          "--- /dev/null",
          "+++ b/NOTES.md",
          "@@ -0,0 +1 @@",
          "+notes",
          "diff --git a/greeting.ts b/greeting.ts",
          "--- a/greeting.ts",
          "+++ b/greeting.ts",
          "@@ -1 +1,2 @@",
          '-export const greeting = "hello";',
          '+export const greeting = "hello, trails";',
          '+export const farewell = "bye";',
        ].join("\n"),
      ),
    ).toEqual({ additions: 3, deletions: 1, changedFiles: 2 });
  });
});

describe("CLI and addressing", () => {
  it("names the signed-in account and tells signed out from unreadable", () => {
    expect(entireAccount('{"logged_in":true,"user":"github:octo","display_name":"Octo"}')).toBe(
      "Octo",
    );
    expect(entireAccount('{"logged_in":false}')).toBeNull();
    expect(entireAccount("Not logged in")).toBeUndefined();
  });

  it("reads a number, a selector, a URL, or a branch as a change reference", () => {
    expect(entireChangeReference("7")).toMatchObject({ number: 7, branch: null });
    expect(entireChangeReference("web/7")).toMatchObject({ number: 7, branch: null });
    expect(entireChangeReference("https://entire.com/et/Acme/Web/trails/7")).toEqual({
      repository: "et/acme/web",
      number: 7,
      branch: null,
    });
    expect(entireChangeReference("feature/importer")).toMatchObject({
      number: null,
      branch: "feature/importer",
    });
    expect(entireChangeReference("https://github.com/acme/web/pull/7")).toEqual({
      repository: null,
      number: null,
      branch: null,
    });
  });

  it("derives a cluster's API cell and prefers the primary cluster's clone URL", () => {
    expect(entireApiBaseUrl("aws-us-east-2.entire.io")).toBe(
      "https://aws-us-east-2.api.entire.io/api/v1",
    );
    expect(entireApiBaseUrl("entire.io.evil.test")).toBeNull();
    expect(
      entireCloneUrl({
        placements: [
          { cloneUrl: "entire://aws-eu-central-1.entire.io/et/acme/web", role: "replica" },
          { cloneUrl: "entire://aws-us-east-2.entire.io/et/acme/web", role: "primary" },
        ],
      }),
    ).toBe("entire://aws-us-east-2.entire.io/et/acme/web");
  });
});
