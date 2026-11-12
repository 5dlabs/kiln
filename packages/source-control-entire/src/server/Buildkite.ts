/**
 * Entire reports a Buildkite build as one check with a link. The jobs behind it, and which commit
 * the build really ran, are Buildkite's to say: this reads them from its REST API with the `bk`
 * CLI's token, from `bk auth login --scopes read_only`.
 */
import type {
  PullRequestBuild,
  PullRequestBuildJob,
  PullRequestCheckStatus,
} from "@t3tools/contracts";
import { decodeJsonResult } from "@t3tools/shared/schemaJson";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { buildkiteBuildRef } from "./entireChanges.ts";

const API_BASE_URL = "https://api.buildkite.com/v2";
const TIMEOUT_MS = 15_000;
const TOKEN_TTL_MS = 5 * 60_000;
const MISSING_TOKEN_TTL_MS = 30_000;

const NOT_CONNECTED =
  "Sign in to Buildkite on the server to see jobs: install the Buildkite CLI and run `bk auth login --scopes read_only`.";

const optional = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));

/** A build as `GET /organizations/{org}/pipelines/{pipeline}/builds/{number}` answers. */
export const BuildkiteBuildSchema = Schema.Struct({
  commit: Schema.String,
  state: Schema.String,
  started_at: optional(Schema.String),
  finished_at: optional(Schema.String),
  jobs: optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        /** Only `script` jobs run anything; waits, blocks and triggers are pipeline structure. */
        type: Schema.String,
        name: optional(Schema.String),
        state: optional(Schema.String),
        web_url: optional(Schema.String),
        started_at: optional(Schema.String),
        finished_at: optional(Schema.String),
        soft_failed: optional(Schema.Boolean),
      }),
    ),
  ),
});
type BuildkiteBuild = typeof BuildkiteBuildSchema.Type;

function status(state: string | null | undefined, softFailed = false): PullRequestCheckStatus {
  switch (state) {
    case "passed":
      return "success";
    case "failed":
    case "broken":
    case "timed_out":
    case "expired":
      return softFailed ? "neutral" : "failure";
    case "canceled":
    case "canceling":
      return "cancelled";
    case "skipped":
    case "not_run":
      return "skipped";
    case "blocked":
      return "action-required";
    default:
      return "pending";
  }
}

function elapsedMs(start: string | null | undefined, end: string | null | undefined) {
  const elapsed = start && end ? Date.parse(end) - Date.parse(start) : Number.NaN;
  return Number.isFinite(elapsed) && elapsed >= 0 ? Math.round(elapsed) : null;
}

/**
 * `build` as Buildkite describes it. A build of another commit keeps Entire's own status and
 * shows no jobs: they would be evidence about a different commit.
 */
export function withBuildkiteJobs(
  build: PullRequestBuild,
  buildkite: BuildkiteBuild,
  headSha: string | null,
): PullRequestBuild {
  const commit = buildkite.commit.trim().toLowerCase();
  // Buildkite records `HEAD` for a build started without a commit until the agent resolves it.
  if (headSha === null || !/^[0-9a-f]{40,64}$/u.test(commit)) return build;
  if (commit !== headSha.toLowerCase())
    return {
      ...build,
      commit: "mismatched",
      jobs: [],
      jobsSource: "none",
      jobsDetail: `Buildkite ran this build on ${commit.slice(0, 7)}, not this change's head ${headSha.slice(0, 7)}.`,
    };
  const jobs = (buildkite.jobs ?? []).flatMap((job): ReadonlyArray<PullRequestBuildJob> => {
    const name = job.name?.trim();
    return job.type !== "script" || !name
      ? []
      : [
          {
            id: job.id,
            name,
            status: status(job.state, job.soft_failed === true),
            durationMs: elapsedMs(job.started_at, job.finished_at),
            url: job.web_url?.trim() || build.url,
          },
        ];
  });
  return {
    ...build,
    status: status(buildkite.state),
    durationMs: elapsedMs(buildkite.started_at, buildkite.finished_at) ?? build.durationMs,
    commit: "verified",
    jobs,
    jobsSource: "ci",
    jobsDetail: null,
  };
}

export const make = Effect.gen(function* () {
  const { process } = yield* SourceControlHost.SourceControlHost;
  const httpClient = yield* HttpClient.HttpClient;

  let token: Redacted.Redacted<string> | null = null;
  let tokenExpiresAt = 0;
  /** Null when the server has no Buildkite sign-in. */
  const currentToken = Effect.fn("Buildkite.token")(function* (cwd: string) {
    const now = yield* Clock.currentTimeMillis;
    if (tokenExpiresAt > now) return token;
    // The CLI itself prefers `BUILDKITE_API_TOKEN` over its stored login.
    const read = yield* process
      .run({
        operation: "Buildkite.authToken",
        command: "bk",
        args: ["auth", "token"],
        cwd,
        allowNonZeroExit: true,
        timeoutMs: TIMEOUT_MS,
      })
      .pipe(
        Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : "")),
        Effect.orElseSucceed(() => ""),
      );
    token = read ? Redacted.make(read) : null;
    tokenExpiresAt = now + (token === null ? MISSING_TOKEN_TTL_MS : TOKEN_TTL_MS);
    return token;
  });

  /** Adds each Buildkite build's jobs, or says why they cannot be read. Never fails. */
  const describe = Effect.fn("Buildkite.describe")(function* (input: {
    readonly cwd: string;
    readonly builds: ReadonlyArray<PullRequestBuild>;
    readonly headSha: string | null;
  }) {
    if (!input.builds.some((build) => buildkiteBuildRef(build.url) !== null)) return input.builds;
    const bearer = yield* currentToken(input.cwd);
    return yield* Effect.forEach(
      input.builds,
      (build) => {
        const ref = buildkiteBuildRef(build.url);
        if (ref === null) return Effect.succeed(build);
        if (bearer === null)
          return Effect.succeed({
            ...build,
            jobsSource: "not-connected" as const,
            jobsDetail: NOT_CONNECTED,
          });
        const unreachable = (jobsDetail: string): PullRequestBuild => ({
          ...build,
          jobsSource: "unreachable",
          jobsDetail,
        });
        return httpClient
          .execute(
            HttpClientRequest.get(
              `${API_BASE_URL}/organizations/${encodeURIComponent(ref.organization)}/pipelines/${encodeURIComponent(ref.pipeline)}/builds/${ref.number}`,
            ).pipe(
              HttpClientRequest.bearerToken(Redacted.value(bearer)),
              HttpClientRequest.acceptJson,
            ),
          )
          .pipe(
            Effect.flatMap((response) =>
              response.text.pipe(Effect.map((body) => ({ status: response.status, body }))),
            ),
            Effect.timeout(TIMEOUT_MS),
            Effect.map(({ status: httpStatus, body }) => {
              if (httpStatus === 401) {
                tokenExpiresAt = 0;
                return unreachable(
                  "Buildkite refused the server's sign-in. Run `bk auth login --scopes read_only` again.",
                );
              }
              if (httpStatus === 403 || httpStatus === 404)
                return unreachable(
                  `The server's Buildkite sign-in cannot read ${ref.organization}/${ref.pipeline}. It needs the read_builds scope and access to that organization.`,
                );
              if (httpStatus < 200 || httpStatus >= 300)
                return unreachable(`Buildkite answered HTTP ${httpStatus}.`);
              const decoded = decodeJsonResult(BuildkiteBuildSchema)(body);
              return Result.isSuccess(decoded)
                ? withBuildkiteJobs(build, decoded.success, input.headSha)
                : unreachable(
                    "Buildkite answered with a build this version of T3 Code cannot read.",
                  );
            }),
            Effect.orElseSucceed(() => unreachable("Could not reach Buildkite.")),
          );
      },
      { concurrency: 4 },
    );
  });

  return { describe };
});
