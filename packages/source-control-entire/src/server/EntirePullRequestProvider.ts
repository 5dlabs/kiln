/**
 * Entire's trails as T3 change requests, through its HTTP API. One repository's change on a trail
 * is the change request; the trail is its parent, which supplies the title and description and
 * lists the other repositories' changes.
 */
import * as Duration from "effect/Duration";
import {
  type PullRequestCapabilities,
  type PullRequestListState,
  SourceControlProviderKind,
} from "@t3tools/contracts";
import {
  type ProviderRepositoryRef,
  type PullRequestProviderApi,
  PullRequestProviderError,
} from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Buildkite from "./Buildkite.ts";
import * as EntireApi from "./EntireApi.ts";
import {
  diffStats,
  entireApprovalComments,
  EntireApprovalListSchema,
  entireChangeUrl,
  EntireChangeListSchema,
  EntireChangeSchema,
  EntireChangeUpdateSchema,
  entireChecks,
  entireCommits,
  EntireDiscussionListSchema,
  type EntireGates,
  EntireGatesSchema,
  entireOverviewThreads,
  entireReviewThreads,
  entirePipeline,
  entireReviewers,
  entireState,
  entireAttentionTargets,
  entireUnresolvedCount,
  EntireTimelineSchema,
  EntireTrailListSchema,
  EntireTrailSchema,
  entireViewerPermissions,
  toChangeRequestParent,
  toProviderChangeRequest,
} from "./entireChanges.ts";

const KIND = SourceControlProviderKind.make("entire");
const PAGE_SIZE = 100;
// Open changes read again for checks and comments; more than this leaves the rest unflagged.
const ATTENTION_LIMIT = 30;
const ATTENTION_TTL = Duration.seconds(60);
const ATTENTION_CACHE_LIMIT = 500;

const CAPABILITIES: PullRequestCapabilities = {
  diff: true,
  comment: true,
  actions: ["merge", "ready", "draft", "close", "reopen"],
  // Entire merges a change with a merge commit and offers no other method.
  mergeMethods: ["merge"],
  search: true,
  reactions: false,
  // Review comments on lines are agent findings in Entire, which T3 does not write.
  review: {
    inlineComment: false,
    reply: true,
    resolve: true,
    verdicts: ["comment", "approve", "request-changes"],
  },
  reviewers: { request: false, listCandidates: false },
};

const fail = (operation: string) => (error: EntireApi.EntireApiError) =>
  new PullRequestProviderError({
    provider: KIND,
    operation,
    reason: error.reason === "invalid-response" ? "failed" : error.reason,
    ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
    detail: error.detail,
    cause: error,
  });

const unsupported = (operation: string, detail: string) =>
  Effect.fail(
    new PullRequestProviderError({ provider: KIND, operation, reason: "failed", detail }),
  );

/** The statuses of Entire's that make up one of T3's list states; a draft is an open change. */
function statusFilter(state: PullRequestListState): string | null {
  return state === "all" ? null : state === "open" ? "open,draft" : state;
}

export const make = Effect.gen(function* () {
  const api = yield* EntireApi.EntireApi;
  const buildkite = yield* Buildkite.make;

  const locate = (input: ProviderRepositoryRef, operation: string) =>
    api.target({ cwd: input.cwd, operation, repository: input.repository });

  const changePath = (repoId: string, number: number) =>
    `/repos/${encodeURIComponent(repoId)}/trails/${number}`;

  const readChange = Effect.fn("EntirePullRequestProvider.readChange")(function* (
    input: ProviderRepositoryRef & { readonly number: number },
    operation: string,
  ) {
    const target = yield* locate(input, operation);
    const change = yield* api.json(
      {
        cwd: input.cwd,
        operation,
        baseUrl: target.baseUrl,
        path: changePath(target.repoId, input.number),
      },
      "TrailDetailResponse",
      EntireChangeSchema,
    );
    return { target, change };
  });

  /** Null when the change names no trail, or the trail is not this viewer's to read. */
  const readTrail = (
    input: { readonly cwd: string },
    target: EntireApi.EntireTarget,
    parent: (typeof EntireChangeSchema.Type)["parent"],
    operation: string,
  ) =>
    parent == null
      ? Effect.succeed(null)
      : api
          .json(
            {
              cwd: input.cwd,
              operation,
              baseUrl: target.baseUrl,
              path: `/${encodeURIComponent(parent.host)}/${encodeURIComponent(parent.project)}/trails/${encodeURIComponent(parent.id)}`,
            },
            "TrailResponse",
            EntireTrailSchema,
          )
          .pipe(
            Effect.catchIf(
              (error) => error.reason === "not-found" || error.reason === "forbidden",
              () => Effect.succeed(null),
            ),
          );

  /** Null for a change with no gates left to read, as a merged or closed one may have. */
  const readGates = (
    input: ProviderRepositoryRef & { readonly number: number },
    target: EntireApi.EntireTarget,
  ): Effect.Effect<EntireGates | null, EntireApi.EntireApiError> =>
    api
      .json(
        {
          cwd: input.cwd,
          operation: "getChangeRequest",
          baseUrl: target.baseUrl,
          path: `${changePath(target.repoId, input.number)}/mergeability`,
        },
        "TrailMergeabilityResponse",
        EntireGatesSchema,
      )
      .pipe(
        Effect.catchIf(
          (error) => error.reason === "not-found",
          () => Effect.succeed(null),
        ),
      );

  // The page lists a repository up to three times at once (all, authored, reviewing), and lists
  // again on refresh. Sharing one read per change version for a minute keeps that to one read,
  // while a CI result that does not touch the change still shows within the minute.
  const attentionCache = new Map<
    string,
    Effect.Effect<{
      readonly mergeability: (typeof EntireChangeSchema.Type)["mergeability"] | undefined;
      readonly unresolved: number | undefined;
    }>
  >();
  const cachedAttention = Effect.fn("EntirePullRequestProvider.cachedAttention")(function* (
    input: { readonly cwd: string },
    target: EntireApi.EntireTarget,
    change: { readonly number: number; readonly updated_at: string },
  ) {
    const key = `${target.repoId} ${change.number} ${change.updated_at}`;
    const known = attentionCache.get(key);
    if (known !== undefined) return yield* known;
    if (attentionCache.size >= ATTENTION_CACHE_LIMIT) attentionCache.clear();
    const read = yield* Effect.cachedWithTTL(
      readAttention(input, target, change.number),
      ATTENTION_TTL,
    );
    attentionCache.set(key, read);
    return yield* read;
  });

  /** Checks, conflicts and open comments for a listed change; null fields when unread. */
  const readAttention = (
    input: { readonly cwd: string },
    target: EntireApi.EntireTarget,
    number: number,
  ) =>
    Effect.all(
      [
        api
          .json(
            {
              cwd: input.cwd,
              operation: "readChangeAttention",
              baseUrl: target.baseUrl,
              path: changePath(target.repoId, number),
            },
            "TrailDetailResponse",
            EntireChangeSchema,
          )
          .pipe(
            Effect.map((change) => change.mergeability),
            Effect.orElseSucceed(() => undefined),
          ),
        api
          .json(
            {
              cwd: input.cwd,
              operation: "readChangeAttention",
              baseUrl: target.baseUrl,
              path: `${changePath(target.repoId, number)}/discussions?include_messages=true&per_page=100`,
            },
            "TrailDiscussionsListResponseBody",
            EntireDiscussionListSchema,
          )
          .pipe(
            Effect.map(entireUnresolvedCount),
            Effect.orElseSucceed(() => undefined),
          ),
      ],
      { concurrency: 2 },
    ).pipe(Effect.map(([mergeability, unresolved]) => ({ mergeability, unresolved })));

  /**
   * The change's own diff: against where it left its base, not the base's tip, so commits the
   * base gained since are not shown as the change undoing them.
   */
  const readDiff = Effect.fn("EntirePullRequestProvider.readDiff")(function* (input: {
    readonly cwd: string;
    readonly operation: string;
    readonly target: EntireApi.EntireTarget;
    readonly base: string;
    readonly head: string;
  }) {
    const repo = `/git/repos/${encodeURIComponent(input.target.repoId)}`;
    const request = { cwd: input.cwd, operation: input.operation, baseUrl: input.target.baseUrl };
    const mergeBase = yield* api.json(
      {
        ...request,
        path: `${repo}/merge-base?commitA=${encodeURIComponent(input.base)}&commitB=${encodeURIComponent(input.head)}`,
      },
      "MergeBaseResponse",
      Schema.Struct({ mergeBaseSHA: Schema.optional(Schema.NullOr(Schema.String)) }),
    );
    return yield* api.text({
      ...request,
      path: `${repo}/diff?base=${encodeURIComponent(mergeBase.mergeBaseSHA?.trim() || input.base)}&head=${encodeURIComponent(input.head)}`,
    });
  });

  const write = (
    input: ProviderRepositoryRef & { readonly number: number },
    operation: string,
    request: {
      readonly method: "POST" | "PATCH";
      readonly suffix: string;
      readonly body: unknown;
    },
  ) =>
    locate(input, operation).pipe(
      Effect.flatMap((target) =>
        api.text({
          cwd: input.cwd,
          operation,
          baseUrl: target.baseUrl,
          method: request.method,
          path: `${changePath(target.repoId, input.number)}${request.suffix}`,
          body: request.body,
        }),
      ),
      Effect.asVoid,
      Effect.mapError(fail(operation)),
    );

  const update = (input: ProviderRepositoryRef & { readonly number: number }, body: unknown) =>
    locate(input, "runAction").pipe(
      Effect.flatMap((target) =>
        api.json(
          {
            cwd: input.cwd,
            operation: "runAction",
            baseUrl: target.baseUrl,
            method: "PATCH",
            path: changePath(target.repoId, input.number),
            body,
          },
          "TrailUpdateResponseBody",
          EntireChangeUpdateSchema,
        ),
      ),
      Effect.mapError(fail("runAction")),
    );

  return {
    kind: KIND,
    capabilities: CAPABILITIES,
    unavailableRequirement: {
      missing: "Install the Entire CLI on the server and run `entire login`.",
      unauthenticated: "Run `entire login` on the server to sign in to Entire again.",
    },

    getViewer: (input) =>
      api.viewer(input.cwd).pipe(
        Effect.map((viewer) => viewer.handle),
        Effect.mapError(fail("getViewer")),
      ),

    listChangeRequests: Effect.fn("EntirePullRequestProvider.listChangeRequests")(
      function* (input) {
        const target = yield* locate(input, "listChangeRequests");
        const request = {
          cwd: input.cwd,
          operation: "listChangeRequests",
          baseUrl: target.baseUrl,
        };
        const limit = Math.min(Math.max(input.limit, 1), PAGE_SIZE);
        const status = statusFilter(input.state);
        const query = new URLSearchParams({ per_page: String(limit) });
        if (status !== null) query.set("status", status);
        // Entire filters authors by account, not by the login T3 knows the viewer as.
        if (input.involvement === "authored")
          query.set("author", (yield* api.viewer(input.cwd)).accountId);
        if (input.query?.trim()) query.set("q", input.query.trim());
        if (input.cursor?.resumeAfter) query.set("cursor", input.cursor.resumeAfter);
        const trailQuery = new URLSearchParams({
          projectId: target.projectId,
          repoId: target.repoId,
          pageSize: String(PAGE_SIZE),
          sort: "updated",
        });
        // The repository's list has each change's review state but titles a change after its
        // branch; the project's list has the trail titles. Titles are decoration, so a failure
        // to read them leaves the changes listed under their own.
        const [changes, trails] = yield* Effect.all(
          [
            api.json(
              {
                ...request,
                path: `/repos/${encodeURIComponent(target.repoId)}/trails?${query}`,
              },
              "TrailsListResponse",
              Schema.Struct({
                ...EntireChangeListSchema.fields,
                next_cursor: Schema.optional(Schema.NullOr(Schema.String)),
              }),
            ),
            api
              .json(
                { ...request, path: `/trails?${trailQuery}` },
                "ProjectTrailsListResponse",
                EntireTrailListSchema,
              )
              .pipe(
                Effect.map((page) => page.items ?? []),
                Effect.orElseSucceed(() => []),
              ),
          ],
          { concurrency: 2 },
        );
        const titles = new Map(trails.map((trail) => [trail.id, trail.title]));
        const listed = changes.items.filter(
          (change) =>
            input.involvement !== "reviewing" ||
            (change.reviewers ?? []).some((reviewer) => reviewer.login === input.viewer),
        );
        // The list carries no checks, conflicts or comments, so an open change is read once more
        // for them. They only flag a change that needs attention: a failed read leaves it plain.
        const enrich = entireAttentionTargets(listed, ATTENTION_LIMIT);
        const items = yield* Effect.forEach(
          listed,
          (change) =>
            Effect.gen(function* () {
              const attention = enrich.has(change.number)
                ? yield* cachedAttention(input, target, change)
                : null;
              return {
                ...toProviderChangeRequest({
                  change,
                  repository: target.repository,
                  trailTitle: change.parent ? titles.get(change.parent.id) : null,
                  mergeability: attention?.mergeability,
                }),
                ...(attention?.unresolved === undefined
                  ? {}
                  : { unresolvedCommentCount: attention.unresolved }),
              };
            }),
          { concurrency: 4 },
        );
        const next = changes.next_cursor?.trim();
        return {
          items,
          truncated: Boolean(next),
          continues: Boolean(next),
          ...(next ? { resumeAfter: next } : {}),
        };
      },
      Effect.mapError(fail("listChangeRequests")),
    ),

    getChangeRequest: Effect.fn("EntirePullRequestProvider.getChangeRequest")(
      function* (input) {
        const { target, change } = yield* readChange(input, "getChangeRequest");
        const head = change.head_sha?.trim() || change.mergeability?.head_sha?.trim() || null;
        const [trail, stats, gates] = yield* Effect.all(
          [
            readTrail(input, target, change.parent, "getChangeRequest"),
            head === null
              ? Effect.succeed(null)
              : readDiff({
                  cwd: input.cwd,
                  operation: "getChangeRequest",
                  target,
                  base: change.base,
                  head,
                }).pipe(
                  Effect.map(diffStats),
                  // Counts are decoration; the Code tab reports a diff that cannot be read.
                  Effect.orElseSucceed(() => null),
                ),
            readGates(input, target),
          ],
          { concurrency: 3 },
        );
        const pipeline = gates === null ? null : entirePipeline(gates);
        const state = entireState(change.status);
        const behindBy = change.mergeability?.behind_by;
        return {
          ...toProviderChangeRequest({
            change,
            repository: target.repository,
            trailTitle: trail?.title,
            mergeability: change.mergeability,
            ...(stats === null ? {} : { stats }),
          }),
          headSha: head,
          body: trail?.body ?? "",
          changedFiles: stats?.changedFiles ?? 0,
          mergedAt: change.merged_at ?? null,
          closedAt: state === "closed" ? change.updated_at : null,
          reviewers: entireReviewers(change),
          checks: entireChecks(change.mergeability),
          mergeCapabilities: { merge: true, squash: false, rebase: false },
          viewerPermissions: entireViewerPermissions(change),
          ...(behindBy == null
            ? {}
            : {
                behindBy: Math.max(0, behindBy),
                baseComparison: behindBy > 0 ? ("behind" as const) : ("up-to-date" as const),
              }),
          ...(pipeline === null
            ? {}
            : {
                pipeline: {
                  ...pipeline,
                  builds: yield* buildkite.describe({
                    cwd: input.cwd,
                    builds: pipeline.builds,
                    headSha: pipeline.headSha,
                  }),
                },
              }),
          ...(trail === null
            ? {}
            : {
                parent: toChangeRequestParent({
                  trail,
                  repository: target.repository,
                  repoId: target.repoId,
                  number: change.number,
                }),
              }),
        };
      },
      Effect.mapError(fail("getChangeRequest")),
    ),

    getChangeRequestActivity: Effect.fn("EntirePullRequestProvider.getChangeRequestActivity")(
      function* (input) {
        const target = yield* locate(input, "getChangeRequestActivity");
        const request = {
          cwd: input.cwd,
          operation: "getChangeRequestActivity",
          baseUrl: target.baseUrl,
        };
        const path = changePath(target.repoId, input.number);
        const [timeline, discussions, approvals] = yield* Effect.all(
          [
            api.json(
              { ...request, path: `${path}/timeline` },
              "TrailTimelineResponse",
              EntireTimelineSchema,
            ),
            api.json(
              { ...request, path: `${path}/discussions?include_messages=true&per_page=100` },
              "TrailDiscussionsListResponseBody",
              EntireDiscussionListSchema,
            ),
            api.json(
              { ...request, path: `${path}/approvals` },
              "TrailApprovalsResponse",
              EntireApprovalListSchema,
            ),
          ],
          { concurrency: 3 },
        );
        const url = entireChangeUrl(target.repository, input.number);
        const comments = entireApprovalComments(approvals, url);
        const overviewThreads = entireOverviewThreads(discussions, url);
        const reviewThreads = entireReviewThreads(discussions, url);
        return {
          comments,
          commentCount:
            comments.length +
            [...overviewThreads, ...reviewThreads].reduce(
              (count, thread) => count + thread.comments.length,
              0,
            ),
          commentsTruncated: Boolean(discussions.next_cursor),
          reviewThreads,
          overviewThreads,
          commits: entireCommits(timeline),
        };
      },
      Effect.mapError(fail("getChangeRequestActivity")),
    ),

    getViewerPermissions: (input) =>
      readChange(input, "getViewerPermissions").pipe(
        Effect.map(({ change }) => entireViewerPermissions(change)),
        Effect.mapError(fail("getViewerPermissions")),
      ),

    getDiff: Effect.fn("EntirePullRequestProvider.getDiff")(
      function* (input) {
        const { target, change } = yield* readChange(input, "getDiff");
        const head = change.head_sha?.trim() || change.mergeability?.head_sha?.trim();
        if (!head)
          return yield* new EntireApi.EntireApiError({
            operation: "getDiff",
            reason: "not-found",
            detail: "Entire reports no head commit for this change, so it has no diff to show.",
          });
        const patch = yield* input.commit
          ? api.text({
              cwd: input.cwd,
              operation: "getDiff",
              baseUrl: target.baseUrl,
              path: `/git/repos/${encodeURIComponent(target.repoId)}/diff?base=${encodeURIComponent(`${input.commit}^`)}&head=${encodeURIComponent(input.commit)}`,
            })
          : readDiff({
              cwd: input.cwd,
              operation: "getDiff",
              target,
              base: change.base,
              head,
            });
        return { patch, truncated: false, nextCursor: null };
      },
      Effect.mapError(fail("getDiff")),
    ),

    runAction: Effect.fn("EntirePullRequestProvider.runAction")(function* (input) {
      switch (input.action) {
        case "merge": {
          // Entire refuses the merge if the head moved since the reader last saw it.
          const { change } = yield* readChange(input, "runAction").pipe(
            Effect.mapError(fail("runAction")),
          );
          const head = change.head_sha?.trim() || change.mergeability?.head_sha?.trim();
          return yield* write(input, "runAction", {
            method: "POST",
            suffix: "/merge",
            body: head ? { expectedHeadSha: head } : {},
          });
        }
        case "ready":
        case "draft": {
          const ready = input.action === "ready";
          const { trail } = yield* update(input, { ready_for_review: ready });
          // Entire answers 200 to a request it then ignores, so the answer is what is trusted.
          if (trail.ready_for_review !== ready)
            return yield* unsupported(
              "runAction",
              ready
                ? "Entire did not mark this trail ready. It tracks readiness only for repositories with an approval gate."
                : "Entire did not return this trail to draft. It tracks readiness only for repositories with an approval gate.",
            );
          return;
        }
        case "close":
        case "reopen": {
          const closed = input.action === "close";
          const { trail } = yield* update(input, { status: closed ? "closed" : "open" });
          if ((entireState(trail.status) === "closed") !== closed)
            return yield* unsupported(
              "runAction",
              `Entire accepted the request but the trail is still ${trail.status}.`,
            );
          return;
        }
        default:
          return yield* unsupported("runAction", `Entire trails do not support ${input.action}.`);
      }
    }),

    comment: (input) =>
      write(input, "comment", {
        method: "POST",
        suffix: "/discussions",
        body: { body: input.body },
      }),

    submitReview: (input) => {
      if (input.comments.length > 0)
        return unsupported(
          "submitReview",
          "Entire trails take no line comments from T3 Code yet. Remove them, or comment on the trail.",
        );
      return input.verdict === "comment"
        ? write(input, "submitReview", {
            method: "POST",
            suffix: "/discussions",
            body: { body: input.body },
          })
        : write(input, "submitReview", {
            method: "POST",
            suffix: "/approvals",
            body: {
              event: input.verdict === "approve" ? "approve" : "request_changes",
              ...(input.body.trim().length > 0 ? { body: input.body } : {}),
            },
          });
    },

    listReviewerCandidates: () => Effect.succeed({ candidates: [], truncated: false }),

    setReviewerRequest: () =>
      unsupported("setReviewerRequest", "Request reviewers for an Entire trail on entire.com."),

    replyToThread: (input) =>
      write(input, "replyToThread", {
        method: "POST",
        suffix: `/discussions/${encodeURIComponent(input.threadId)}/messages`,
        body: { body: input.body },
      }),

    setReaction: () => unsupported("setReaction", "Entire trails have no reactions."),

    setThreadResolution: (input) =>
      write(input, "setThreadResolution", {
        method: "PATCH",
        suffix: `/discussions/${encodeURIComponent(input.threadId)}`,
        body: { resolved: input.resolved },
      }),
  } satisfies PullRequestProviderApi;
});
