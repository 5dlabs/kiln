/**
 * What the `entire` CLI prints with `--json`, and how it reads as T3's change requests. Entire
 * calls the CLI's output its stable interface and its HTTP API internal, so only the CLI is read.
 */
import { type ChangeRequest, SourceControlProviderKind } from "@t3tools/contracts";
import { decodeJsonResult } from "@t3tools/shared/schemaJson";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  ENTIRE_WEB_BASE_URL,
  type EntireRepository,
  parseChangeRequestUrl,
} from "../shared/definition.ts";

const EntireAuthStatusSchema = Schema.Struct({
  logged_in: Schema.Boolean,
  user: Schema.optional(Schema.NullOr(Schema.String)),
  display_name: Schema.optional(Schema.NullOr(Schema.String)),
});

/** The signed-in account of `entire auth status --json`: null signed out, undefined unreadable. */
export function entireAccount(stdout: string): string | null | undefined {
  const decoded = decodeJsonResult(EntireAuthStatusSchema)(stdout);
  if (Result.isFailure(decoded)) return undefined;
  const { logged_in, display_name, user } = decoded.success;
  return logged_in ? display_name?.trim() || user?.trim() || "" : null;
}

const EntireChangeSchema = Schema.Struct({
  /** The repository's name; the CLI can leave it out for the change it reached the trail by. */
  repository: Schema.optional(Schema.String),
  branch: Schema.String,
  /** Absent from a server too old to report it. */
  base: Schema.optional(Schema.String),
  number: Schema.Number,
  title: Schema.optional(Schema.String),
  status: Schema.String,
  updatedAt: Schema.optional(Schema.String),
  current: Schema.optional(Schema.Boolean),
  mergeability: Schema.optional(
    Schema.NullOr(Schema.Struct({ head_sha: Schema.optional(Schema.NullOr(Schema.String)) })),
  ),
});
type EntireChange = typeof EntireChangeSchema.Type;

/** A project trail as `entire trail show --json` prints it. Only the fields this package reads. */
export const EntireTrailSchema = Schema.Struct({
  title: Schema.optional(Schema.String),
  changes: Schema.optional(Schema.NullOr(Schema.Array(EntireChangeSchema))),
});
export type EntireTrail = typeof EntireTrailSchema.Type;

export const EntireRepositoryViewSchema = Schema.Struct({
  path: Schema.optional(Schema.String),
  placements: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          cloneUrl: Schema.optional(Schema.String),
          role: Schema.optional(Schema.String),
        }),
      ),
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

/**
 * The trail's change in `repository` that `select` names. A trail spans repositories and each
 * numbers its changes separately, so a number or branch only means something within one.
 */
export function selectEntireChange(
  trail: EntireTrail,
  repository: EntireRepository,
  select: { readonly number?: number | null; readonly branch?: string | null },
): EntireChange | null {
  const name = repository.name.toLowerCase();
  const matches = (trail.changes ?? []).filter(
    (change) =>
      (change.repository === undefined ||
        change.repository.length === 0 ||
        change.repository.split("/").at(-1)?.toLowerCase() === name) &&
      (select.number != null ? change.number === select.number : change.branch === select.branch),
  );
  return matches.find((change) => change.current) ?? matches[0] ?? null;
}

const timestamp = (value: string | undefined) => {
  const parsed = value ? DateTime.make(value) : Option.none();
  return Option.map(parsed, DateTime.toUtc);
};

/** Null when the change cannot be shown: no title, or no base and no `fallbackBase` to assume. */
export function toEntireChangeRequest(input: {
  readonly change: EntireChange;
  readonly trail: EntireTrail;
  readonly repository: EntireRepository;
  readonly fallbackBase: string | null;
}): ChangeRequest | null {
  const { change, repository } = input;
  const title = change.title?.trim() || input.trail.title?.trim();
  const base = change.base?.trim() || input.fallbackBase;
  const headSha = change.mergeability?.head_sha?.trim();
  if (!title || !base || !Number.isSafeInteger(change.number) || change.number <= 0) return null;
  return {
    provider: SourceControlProviderKind.make("entire"),
    number: change.number,
    title,
    url: `${ENTIRE_WEB_BASE_URL}/${repository.path}/trails/${change.number}`,
    baseRefName: base,
    headRefName: change.branch,
    ...(headSha ? { headSha } : {}),
    state: change.status === "merged" ? "merged" : change.status === "closed" ? "closed" : "open",
    ...(change.status === "draft" ? { isDraft: true } : {}),
    updatedAt: timestamp(change.updatedAt),
  };
}
