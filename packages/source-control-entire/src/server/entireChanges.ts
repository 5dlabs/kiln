/**
 * Entire's API responses, read as T3's change requests. One repository's branch on a trail is a
 * "change", numbered within that repository: it is the change request, and the trail its parent.
 * Fields a change cannot be shown without are required, so a changed API fails to decode.
 */
import {
  type ChangeRequest,
  type PullRequestActor,
  type PullRequestBuild,
  type PullRequestCheck,
  type PullRequestCheckStatus,
  type PullRequestChecksState,
  type PullRequestComment,
  type PullRequestCommit,
  type PullRequestOverviewThread,
  type PullRequestReviewThread,
  type PullRequestPipeline,
  type PullRequestState,
  type PullRequestViewerPermissions,
  SourceControlProviderKind,
} from "@t3tools/contracts";
import { decodeJsonResult } from "@t3tools/shared/schemaJson";
import type {
  ProviderChangeRequest,
  ProviderChangeRequestParent,
} from "@t3tools/source-control-core/server/PullRequestProvider";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  ENTIRE_WEB_BASE_URL,
  type EntireRepository,
  parseChangeRequestUrl,
} from "../shared/definition.ts";

const optional = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));

const EntireAuthStatusSchema = Schema.Struct({
  logged_in: Schema.Boolean,
  user: optional(Schema.String),
  display_name: optional(Schema.String),
});

/** The signed-in account of `entire auth status --json`: null signed out, undefined unreadable. */
export function entireAccount(stdout: string): string | null | undefined {
  const decoded = decodeJsonResult(EntireAuthStatusSchema)(stdout);
  if (Result.isFailure(decoded)) return undefined;
  const { logged_in, display_name, user } = decoded.success;
  return logged_in ? display_name?.trim() || user?.trim() || "" : null;
}

export const EntireRepositoryViewSchema = Schema.Struct({
  placements: optional(
    Schema.Array(
      Schema.Struct({ cloneUrl: optional(Schema.String), role: optional(Schema.String) }),
    ),
  ),
});

/** The primary cluster's clone URL, else any cluster's. */
export function entireCloneUrl(view: typeof EntireRepositoryViewSchema.Type): string | null {
  const placements = (view.placements ?? []).filter((placement) => placement.cloneUrl);
  return (
    (placements.find((placement) => placement.role === "primary") ?? placements[0])?.cloneUrl ??
    null
  );
}

const IdentitySchema = Schema.Struct({
  kind: optional(Schema.String),
  display_name: optional(Schema.String),
  avatar_url: optional(Schema.String),
});

const AuthorSchema = Schema.Struct({
  login: optional(Schema.String),
  identity: optional(IdentitySchema),
});

function actor(author: typeof AuthorSchema.Type | null | undefined): PullRequestActor | null {
  const login = author?.login?.trim();
  if (!login) return null;
  return {
    login,
    name: author?.identity?.display_name?.trim() || null,
    avatarUrl: author?.identity?.avatar_url?.trim() || null,
    ...(author?.identity?.kind && author.identity.kind !== "account" ? { isBot: true } : {}),
  };
}

const ReviewerSchema = Schema.Struct({
  login: Schema.String,
  status: Schema.String,
  identity: optional(IdentitySchema),
});

const ParentReferenceSchema = Schema.Struct({
  id: Schema.String,
  number: Schema.Number,
  host: Schema.String,
  project: Schema.String,
  url: optional(Schema.String),
});

const changeFields = {
  number: Schema.Number,
  title: Schema.String,
  status: Schema.String,
  /** Null once the branch is unlinked or deleted. */
  branch: optional(Schema.String),
  original_branch: optional(Schema.String),
  base: Schema.String,
  author: optional(AuthorSchema),
  reviewers: optional(Schema.Array(ReviewerSchema)),
  ready_for_review: optional(Schema.Boolean),
  created_at: Schema.String,
  updated_at: Schema.String,
  merged_at: optional(Schema.String),
  parent: optional(ParentReferenceSchema),
};

const ActionSchema = Schema.Struct({ state: Schema.String, reason: optional(Schema.String) });

const CheckRunSchema = Schema.Struct({
  name: Schema.String,
  status: Schema.String,
  conclusion: optional(Schema.String),
  details_url: optional(Schema.String),
  app_name: optional(Schema.String),
  started_at: optional(Schema.String),
  completed_at: optional(Schema.String),
  steps: optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        status: Schema.String,
        conclusion: optional(Schema.String),
      }),
    ),
  ),
});

const MergeabilitySchema = Schema.Struct({
  mergeable: optional(Schema.Boolean),
  behind_by: optional(Schema.Number),
  conflict_status: optional(Schema.String),
  head_sha: optional(Schema.String),
  checks: optional(
    Schema.Struct({
      availability: optional(Schema.String),
      runs: optional(Schema.Array(CheckRunSchema)),
    }),
  ),
});

/** `TrailMergeabilityResponse`: the change's merge gates, which its detail leaves out. */
export const EntireGatesSchema = Schema.Struct({
  ...MergeabilitySchema.fields,
  gates: optional(
    Schema.Array(
      Schema.Struct({
        gate_key: Schema.String,
        blocking: optional(Schema.Boolean),
        status: Schema.String,
        state: optional(Schema.String),
        rationale: optional(Schema.String),
        stale_reason: optional(Schema.String),
        head_sha: optional(Schema.String),
        evaluated_at_sha: optional(Schema.String),
      }),
    ),
  ),
});
export type EntireGates = typeof EntireGatesSchema.Type;

/** `TrailDetailResponse`: one repository's change. */
export const EntireChangeSchema = Schema.Struct({
  ...changeFields,
  head_sha: optional(Schema.String),
  actions: optional(
    Schema.Struct({
      approve: optional(ActionSchema),
      merge: optional(ActionSchema),
      update_branch: optional(ActionSchema),
    }),
  ),
  mergeability: optional(MergeabilitySchema),
});
export type EntireChange = typeof EntireChangeSchema.Type;

/** `TrailsListResponse`: a repository's changes. */
export const EntireChangeListSchema = Schema.Struct({
  items: Schema.Array(Schema.Struct(changeFields)),
});

const SiblingChangeSchema = Schema.Struct({
  repository: optional(Schema.String),
  repositoryId: optional(Schema.String),
  number: Schema.Number,
  title: optional(Schema.String),
  status: Schema.String,
  branch: optional(Schema.String),
  base: optional(Schema.String),
  createdAt: optional(Schema.String),
  updatedAt: optional(Schema.String),
  mergeability: optional(Schema.Struct({ conflict_status: optional(Schema.String) })),
});

const ProjectAuthorSchema = Schema.Struct({
  login: optional(Schema.String),
  displayName: optional(Schema.String),
  avatarUrl: optional(Schema.String),
});

/** `TrailResponse`: a project trail, the parent of its repositories' changes. */
export const EntireTrailSchema = Schema.Struct({
  id: Schema.String,
  number: Schema.Number,
  url: optional(Schema.String),
  title: Schema.String,
  body: optional(Schema.String),
  status: optional(Schema.String),
  author: optional(ProjectAuthorSchema),
  createdAt: optional(Schema.String),
  lastActivityAt: optional(Schema.String),
  changes: optional(Schema.Array(SiblingChangeSchema)),
});
export type EntireTrail = typeof EntireTrailSchema.Type;

/** `ProjectTrailsListResponse`. */
export const EntireTrailListSchema = Schema.Struct({
  items: optional(Schema.Array(EntireTrailSchema)),
  nextPageToken: optional(Schema.String),
});

const TimelineActorSchema = Schema.Struct({
  login: optional(Schema.String),
  identity: optional(IdentitySchema),
});

/** `TrailTimelineResponse`. */
export const EntireTimelineSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.String,
      occurredAt: optional(Schema.String),
      title: optional(Schema.String),
      commitSha: optional(Schema.String),
      additions: optional(Schema.Number),
      deletions: optional(Schema.Number),
      actor: optional(TimelineActorSchema),
    }),
  ),
  incomplete: optional(Schema.Boolean),
  nextPageToken: optional(Schema.String),
});

const MessageFields = {
  id: Schema.String,
  author: optional(Schema.String),
  body: Schema.String,
  created_at: Schema.String,
  identity: optional(IdentitySchema),
};

/** An agent review finding: its recommendation, how sure the agent is, and where it applies. */
const ReviewCommentSchema = Schema.Struct({
  id: optional(Schema.String),
  body: optional(Schema.String),
  severity: optional(Schema.String),
  confidence: optional(Schema.Number),
  status: optional(Schema.String),
  stale_outcome: optional(Schema.String),
  actor_display_name: optional(Schema.String),
  created_at: optional(Schema.String),
  location: optional(
    Schema.Struct({
      file_path: optional(Schema.String),
      start_line: optional(Schema.Number),
      end_line: optional(Schema.Number),
    }),
  ),
});

/** `TrailDiscussionsListResponseBody`, read with its messages. */
export const EntireDiscussionListSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      resolved: Schema.Boolean,
      created_at: optional(Schema.String),
      review_comment: optional(Schema.NullOr(ReviewCommentSchema)),
      message_count: optional(Schema.Number),
      messages: optional(
        Schema.Array(
          Schema.Struct({
            ...MessageFields,
            replies: optional(Schema.Array(Schema.Struct(MessageFields))),
          }),
        ),
      ),
    }),
  ),
  next_cursor: optional(Schema.String),
});

/** `TrailApprovalsResponse`. */
export const EntireApprovalListSchema = Schema.Struct({
  approvals: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      author: optional(Schema.String),
      event: Schema.String,
      body: optional(Schema.String),
      created_at: optional(Schema.String),
      createdAt: optional(Schema.String),
    }),
  ),
});

export interface EntireChangeReference {
  /** Set when the reference is a URL, which names its repository. */
  readonly repository: string | null;
  readonly number: number | null;
  readonly branch: string | null;
}

/** A change's number, its `<repo>/<number>` selector, its URL, or the branch it is on. */
export function entireChangeReference(reference: string): EntireChangeReference {
  const trimmed = reference.trim();
  if (URL.canParse(trimmed) && /^https?:/iu.test(trimmed)) {
    // Another host's URL must not resolve to the same number here.
    const link = parseChangeRequestUrl(new URL(trimmed));
    return { repository: link?.repository ?? null, number: link?.number ?? null, branch: null };
  }
  const number = Number(/^(?:#|[^/\s]+\/)?(\d+)$/u.exec(trimmed)?.[1]);
  return Number.isSafeInteger(number) && number > 0
    ? { repository: null, number, branch: null }
    : { repository: null, number: null, branch: trimmed.length > 0 ? trimmed : null };
}

const UNKNOWN_TIME = "1970-01-01T00:00:00.000Z";

export function entireChangeUrl(repository: EntireRepository, number: number): string {
  return `${ENTIRE_WEB_BASE_URL}/${repository.path}/trails/${number}`;
}

export function entireState(status: string): PullRequestState {
  return status === "merged" ? "merged" : status === "closed" ? "closed" : "open";
}

/**
 * Entire tracks readiness only where a repository has an approval gate. Elsewhere it reports
 * every change as not ready and ignores a request to change that, so a change there is no draft.
 * A response that does not say (a list row, or an older server) is taken as tracked.
 */
type ReadinessActions =
  | {
      readonly approve?:
        | { readonly state?: string; readonly reason?: string | null | undefined }
        | null
        | undefined;
    }
  | null
  | undefined;

function tracksReadiness(change: { readonly actions?: ReadinessActions }): boolean {
  return change.actions?.approve?.reason !== "approvals_disabled";
}

function isDraft(change: {
  readonly status: string;
  readonly ready_for_review?: boolean | null | undefined;
  readonly actions?: ReadinessActions;
}) {
  return (
    change.status === "draft" ||
    (entireState(change.status) === "open" &&
      change.ready_for_review === false &&
      change.actions != null &&
      tracksReadiness(change))
  );
}

/**
 * A change opened from a branch is titled after the branch until someone renames it, while the
 * intent is on its trail, so the trail's title is what names it then.
 */
function entireChangeTitle(
  change: {
    readonly title?: string | null | undefined;
    readonly branch?: string | null | undefined;
  },
  trailTitle: string | null | undefined,
): string {
  const title = change.title?.trim() ?? "";
  const named = title.length > 0 && title !== change.branch?.trim();
  return (named ? title : trailTitle?.trim() || title) || "Untitled trail";
}

type ChangeFields = Schema.Struct.Type<typeof changeFields> & {
  readonly actions?: ReadinessActions;
};

/** `TrailUpdateResponseBody`: the change as Entire left it, which may not be as it was asked. */
export const EntireChangeUpdateSchema = Schema.Struct({
  trail: Schema.Struct({
    status: Schema.String,
    ready_for_review: optional(Schema.Boolean),
  }),
});

export function toProviderChangeRequest(input: {
  readonly change: ChangeFields;
  readonly repository: EntireRepository;
  readonly trailTitle?: string | null | undefined;
  readonly mergeability?: typeof MergeabilitySchema.Type | null | undefined;
  readonly stats?: { readonly additions: number; readonly deletions: number };
}): ProviderChangeRequest {
  const { change } = input;
  const reviewers = change.reviewers ?? [];
  const state = entireState(change.status);
  const conflict = input.mergeability?.conflict_status;
  return {
    number: change.number,
    title: entireChangeTitle(change, input.trailTitle),
    url: entireChangeUrl(input.repository, change.number),
    author: actor(change.author),
    headBranch: change.branch?.trim() || change.original_branch?.trim() || "(branch removed)",
    baseBranch: change.base,
    state,
    isDraft: isDraft(change),
    mergeability:
      conflict === "conflicting" ? "conflicting" : conflict === "clean" ? "mergeable" : "unknown",
    additions: input.stats?.additions ?? 0,
    deletions: input.stats?.deletions ?? 0,
    createdAt: change.created_at,
    mergedAt: change.merged_at ?? null,
    updatedAt: change.updated_at,
    reviewRequestLogins: reviewers
      .filter((reviewer) => reviewer.status === "pending")
      .map((reviewer) => reviewer.login),
    labels: [],
    reviewDecision: reviewers.some((reviewer) => reviewer.status === "changes_requested")
      ? "changes-requested"
      : reviewers.some((reviewer) => reviewer.status === "approved")
        ? "approved"
        : null,
    checksState: entireChecksState(entireChecks(input.mergeability)),
  };
}

export function entireReviewers(change: EntireChange): ReadonlyArray<PullRequestActor> {
  return (change.reviewers ?? []).flatMap((reviewer) => actor(reviewer) ?? []);
}

/** The trail a change belongs to, with every repository's change on it. */
export function toChangeRequestParent(input: {
  readonly trail: EntireTrail;
  readonly repository: EntireRepository;
  readonly repoId: string;
  readonly number: number;
}): ProviderChangeRequestParent {
  const { trail, repository } = input;
  return {
    number: trail.number,
    title: trail.title,
    url: trail.url?.trim() || null,
    changes: (trail.changes ?? []).map((change) => {
      const name = change.repository?.trim() || null;
      const sameRepository = change.repositoryId
        ? change.repositoryId === input.repoId
        : name?.toLowerCase() === repository.name.toLowerCase();
      const path = sameRepository
        ? repository.path
        : name
          ? `${repository.forge}/${repository.project}/${name}`
          : null;
      return {
        repository: path,
        number: change.number,
        title: entireChangeTitle(change, trail.title),
        state: entireState(change.status),
        url: path ? `${ENTIRE_WEB_BASE_URL}/${path}/trails/${change.number}` : null,
        current: sameRepository && change.number === input.number,
      };
    }),
  };
}

export function toChangeRequest(input: {
  readonly change: ChangeFields & { readonly head_sha?: string | null | undefined };
  readonly repository: EntireRepository;
  readonly trailTitle?: string | null | undefined;
}): ChangeRequest | null {
  const { change } = input;
  const branch = change.branch?.trim();
  const updatedAt = DateTime.make(change.updated_at);
  if (!branch || !Number.isSafeInteger(change.number) || change.number <= 0) return null;
  return {
    provider: SourceControlProviderKind.make("entire"),
    number: change.number,
    title: entireChangeTitle(change, input.trailTitle),
    url: entireChangeUrl(input.repository, change.number),
    baseRefName: change.base,
    headRefName: branch,
    ...(change.head_sha ? { headSha: change.head_sha } : {}),
    state: entireState(change.status),
    ...(isDraft(change) ? { isDraft: true } : {}),
    mergedAt: change.merged_at ?? null,
    updatedAt: Option.map(updatedAt, DateTime.toUtc),
  };
}

function checkStatus(run: {
  readonly status: string;
  readonly conclusion?: string | null | undefined;
}): PullRequestCheckStatus {
  if (run.status !== "completed") return "pending";
  switch (run.conclusion) {
    case "success":
      return "success";
    case "skipped":
      return "skipped";
    case "neutral":
      return "neutral";
    case "cancelled":
      return "cancelled";
    case "action_required":
      return "action-required";
    default:
      return "failure";
  }
}

function elapsedMs(start: string | null | undefined, end: string | null | undefined) {
  const elapsed = start && end ? Date.parse(end) - Date.parse(start) : Number.NaN;
  return Number.isFinite(elapsed) && elapsed >= 0 ? Math.round(elapsed) : null;
}

const BUILDKITE_BUILD = /^https:\/\/buildkite\.com\/([^/]+)\/([^/]+)\/builds\/(\d+)(?:[/?#]|$)/u;

/** The Buildkite build a check's details link names. */
export function buildkiteBuildRef(url: string | null | undefined) {
  const [, organization, pipeline, number] = BUILDKITE_BUILD.exec(url?.trim() ?? "") ?? [];
  return organization && pipeline && number
    ? { organization, pipeline, number: Number(number) }
    : null;
}

/**
 * Gates and builds for the head commit, as Entire reports them. A build's commit is unverified
 * here: Entire says the check is on this head, and only the CI system can confirm what it built.
 */
export function entirePipeline(gates: EntireGates): PullRequestPipeline {
  const headSha = gates.head_sha?.trim() || null;
  const runs = gates.checks?.runs ?? [];
  const availability = gates.checks?.availability;
  return {
    headSha,
    gates: (gates.gates ?? []).map((gate) => {
      const off = gate.state === "disabled";
      const evaluated = gate.evaluated_at_sha?.trim();
      return {
        key: gate.gate_key,
        state: off
          ? "off"
          : gate.status === "passed" || gate.status === "skipped"
            ? "passed"
            : gate.status === "failed"
              ? "failed"
              : "pending",
        blocking: !off && gate.blocking !== false,
        detail: gate.rationale?.trim() || gate.stale_reason?.trim() || null,
        stale:
          Boolean(gate.stale_reason?.trim()) ||
          (Boolean(evaluated) && headSha !== null && evaluated !== headSha),
      };
    }),
    buildsDetail:
      runs.length > 0
        ? null
        : availability === "unavailable"
          ? "Entire could not read this commit's CI results."
          : availability === "not_applicable"
            ? "No CI is connected to this repository on Entire."
            : "No CI build has reported for this commit yet.",
    builds: runs.flatMap((run): ReadonlyArray<PullRequestBuild> => {
      const name = run.name.trim();
      if (name.length === 0) return [];
      const url = run.details_url?.trim() || null;
      const buildkite = buildkiteBuildRef(url);
      const steps = run.steps ?? [];
      return [
        {
          system: buildkite ? "Buildkite" : run.app_name?.trim() || "CI",
          name,
          status: checkStatus(run),
          url,
          ...(buildkite ? { number: buildkite.number } : {}),
          durationMs: elapsedMs(run.started_at, run.completed_at),
          commit: "unverified",
          jobs: steps.flatMap((step) =>
            step.name.trim().length === 0
              ? []
              : [
                  {
                    id: step.id || step.name,
                    name: step.name.trim(),
                    status: checkStatus(step),
                    durationMs: null,
                    url,
                  },
                ],
          ),
          jobsSource: steps.length > 0 ? "host" : "none",
          jobsDetail: null,
        },
      ];
    }),
  };
}

export function entireChecks(
  mergeability: typeof MergeabilitySchema.Type | null | undefined,
): ReadonlyArray<PullRequestCheck> {
  return (mergeability?.checks?.runs ?? []).flatMap((run) => {
    const name = run.name.trim();
    return name.length === 0
      ? []
      : [
          {
            name,
            status: checkStatus(run),
            description: run.app_name?.trim() || null,
            url: run.details_url?.trim() || null,
          },
        ];
  });
}

export function entireChecksState(
  checks: ReadonlyArray<PullRequestCheck>,
): PullRequestChecksState | null {
  if (checks.length === 0) return null;
  if (checks.some((check) => check.status === "failure" || check.status === "cancelled"))
    return "failing";
  return checks.some((check) => check.status === "pending" || check.status === "action-required")
    ? "pending"
    : "passing";
}

/**
 * What Entire says this viewer may do to the change right now. An action it does not report is
 * left to Entire to refuse, since an older server reports none.
 */
export function entireViewerPermissions(change: EntireChange): PullRequestViewerPermissions {
  const state = entireState(change.status);
  const enabled = (action: typeof ActionSchema.Type | null | undefined) =>
    action == null || action.state === "enabled";
  const approvals = change.actions?.approve;
  return {
    actions:
      state === "merged"
        ? []
        : state === "closed"
          ? ["reopen"]
          : [
              ...(enabled(change.actions?.merge) ? (["merge"] as const) : []),
              ...(tracksReadiness(change)
                ? [isDraft(change) ? ("ready" as const) : ("draft" as const)]
                : []),
              "close" as const,
            ],
    comment: true,
    resolve: true,
    verdicts: state === "open" && enabled(approvals) ? ["approve", "request-changes"] : [],
    requestReviewers: false,
  };
}

/** Line counts and files of a unified diff, which is the only place Entire totals a change. */
export function diffStats(patch: string): {
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
} {
  let additions = 0;
  let deletions = 0;
  let changedFiles = 0;
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      changedFiles += 1;
      inHunk = false;
    } else if (line.startsWith("@@")) inHunk = true;
    else if (!inHunk) continue;
    else if (line.startsWith("+")) additions += 1;
    else if (line.startsWith("-")) deletions += 1;
  }
  return { additions, deletions, changedFiles };
}

export function entireCommits(
  timeline: typeof EntireTimelineSchema.Type,
): ReadonlyArray<PullRequestCommit> {
  return timeline.items
    .flatMap((item): ReadonlyArray<PullRequestCommit> => {
      const oid = item.commitSha?.trim();
      if (item.kind !== "commit" || !oid) return [];
      const author = actor(item.actor);
      return [
        {
          oid,
          messageHeadline: item.title ?? "",
          committedDate: item.occurredAt ?? UNKNOWN_TIME,
          ...(item.additions == null ? {} : { additions: Math.max(0, item.additions) }),
          ...(item.deletions == null ? {} : { deletions: Math.max(0, item.deletions) }),
          ...(author === null ? {} : { authors: [author] }),
        },
      ];
    })
    .toSorted((left, right) => left.committedDate.localeCompare(right.committedDate));
}

type EntireDiscussion = (typeof EntireDiscussionListSchema.Type)["items"][number];

// Sorts a comment with no date first instead of leaving its order undefined.
const EPOCH = "1970-01-01T00:00:00.000Z";

// Statuses Entire's agent review uses to close a finding. Any other status, including one this
// list does not know yet, leaves it open so it is shown and can be fixed.
const FINDING_CLOSED: ReadonlySet<string> = new Set([
  "resolved",
  "dismissed",
  "fixed",
  "no_longer_applies",
  "decided_by_person",
]);

/** A finding's recommendation, led by its severity and confidence so a reader can weigh it. */
function findingBody(finding: NonNullable<EntireDiscussion["review_comment"]>): string {
  const severity = finding.severity?.trim();
  const confidence =
    typeof finding.confidence === "number"
      ? `${Math.round(finding.confidence * 100)}% confidence`
      : null;
  const lead = [severity ? `**${severity}** severity` : null, confidence]
    .filter((part) => part !== null)
    .join(" · ");
  const body = finding.body ?? "";
  return lead.length === 0 ? body : `${lead}\n\n${body}`;
}

/** The finding that opens a discussion, if any, then every message and reply. */
function discussionComments(discussion: EntireDiscussion, changeUrl: string) {
  const finding = discussion.review_comment;
  const opening =
    finding && finding.body?.trim()
      ? [
          {
            id: finding.id?.trim() || `${discussion.id}:finding`,
            // Not flagged as a bot: findings are the review itself, which the bot filter would hide.
            author: {
              login: finding.actor_display_name?.trim() || "Entire review",
              name: null,
              avatarUrl: null,
            },
            body: findingBody(finding),
            createdAt: finding.created_at ?? discussion.created_at ?? EPOCH,
            url: changeUrl,
          },
        ]
      : [];
  return [
    ...opening,
    ...(discussion.messages ?? []).flatMap((message) =>
      [message, ...(message.replies ?? [])].map((entry) => {
        const login = entry.author?.trim();
        return {
          id: entry.id,
          author: login ? actor({ login, identity: entry.identity }) : null,
          body: entry.body,
          createdAt: entry.created_at,
          url: changeUrl,
        };
      }),
    ),
  ];
}

function findingClosed(discussion: EntireDiscussion): boolean {
  const status = discussion.review_comment?.status?.trim();
  return status !== undefined && FINDING_CLOSED.has(status);
}

/** A finding the agent closed counts as resolved, as does a resolved discussion. */
function discussionResolved(discussion: EntireDiscussion): boolean {
  return discussion.resolved || findingClosed(discussion);
}

function findingPath(discussion: EntireDiscussion): string | null {
  return discussion.review_comment?.location?.file_path?.trim() || null;
}

/** The first `limit` open changes of a listing, which are read again for checks and comments. */
export function entireAttentionTargets(
  changes: ReadonlyArray<{ readonly number: number; readonly status: string }>,
  limit: number,
): ReadonlySet<number> {
  return new Set(
    changes
      .filter((change) => entireState(change.status) === "open")
      .slice(0, limit)
      .map((change) => change.number),
  );
}

/** Discussions and findings still open, counted as the Comments tab shows them. */
export function entireUnresolvedCount(discussions: typeof EntireDiscussionListSchema.Type): number {
  return discussions.items.filter(
    (discussion) =>
      !discussionResolved(discussion) && discussionComments(discussion, "").length > 0,
  ).length;
}

/** A discussion with no file of its own is a thread on the whole change. */
export function entireOverviewThreads(
  discussions: typeof EntireDiscussionListSchema.Type,
  changeUrl: string,
): ReadonlyArray<PullRequestOverviewThread> {
  return discussions.items.flatMap((discussion): ReadonlyArray<PullRequestOverviewThread> => {
    if (findingPath(discussion) !== null) return [];
    const comments = discussionComments(discussion, changeUrl);
    return comments.length === 0
      ? []
      : [
          {
            id: discussion.id,
            path: null,
            line: null,
            side: "right",
            isResolved: discussionResolved(discussion),
            isOutdated: false,
            comments,
            canResolve: !findingClosed(discussion),
          },
        ];
  });
}

/** Agent review findings on a file, as review threads on the lines they name. */
export function entireReviewThreads(
  discussions: typeof EntireDiscussionListSchema.Type,
  changeUrl: string,
): ReadonlyArray<PullRequestReviewThread> {
  return discussions.items.flatMap((discussion): ReadonlyArray<PullRequestReviewThread> => {
    const path = findingPath(discussion);
    if (path === null) return [];
    const comments = discussionComments(discussion, changeUrl);
    if (comments.length === 0) return [];
    const location = discussion.review_comment?.location;
    const line = location?.end_line ?? location?.start_line;
    const stale = discussion.review_comment?.stale_outcome?.trim();
    return [
      {
        id: discussion.id,
        path,
        line: typeof line === "number" && Number.isInteger(line) && line > 0 ? line : null,
        side: "right",
        isResolved: discussionResolved(discussion),
        isOutdated: Boolean(stale) && stale !== "current",
        comments,
        // Reopening a discussion does not reopen a finding Entire closed, so do not offer it.
        canResolve: !findingClosed(discussion),
      },
    ];
  });
}

/** Approval decisions, which T3 shows as reviews in the timeline. */
export function entireApprovalComments(
  approvals: typeof EntireApprovalListSchema.Type,
  changeUrl: string,
): ReadonlyArray<PullRequestComment> {
  return approvals.approvals.map((approval) => {
    const login = approval.author?.trim();
    return {
      id: approval.id,
      kind: "review",
      author: login ? { login, name: null, avatarUrl: null } : null,
      body: approval.body ?? "",
      createdAt: approval.created_at ?? approval.createdAt ?? UNKNOWN_TIME,
      url: changeUrl,
      path: null,
      reviewState: approval.event === "approve" ? "APPROVED" : "CHANGES_REQUESTED",
    };
  });
}
