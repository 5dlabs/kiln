/**
 * Reads go to Entire's HTTP API with the `entire` CLI's session token: a request takes about
 * 0.3s where spawning the CLI takes most of a second. Entire calls these endpoints internal, so
 * every response is decoded against the fields T3 reads and a mismatch fails by name instead of
 * passing for an empty answer.
 */
import { decodeJsonResult } from "@t3tools/shared/schemaJson";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import { retryAtFromHeader } from "@t3tools/source-control-core/server/SourceControlRateLimit";
import type { SourceControlProviderContext } from "@t3tools/source-control-core/server/SourceControlProvider";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  type EntireRepository,
  parseEntireRemote,
  parseEntireRepositoryPath,
} from "../shared/definition.ts";

export const ENTIRE_COMMAND = "entire";

const DEFAULT_TIMEOUT_MS = 30_000;
const MISSING_TOKEN_TTL_MS = 10_000;
const SESSION_TTL_MS = 5 * 60_000;
const MAX_RESPONSE_BYTES = 8_000_000;
const UNAUTHENTICATED_DETAIL = "Entire CLI is not signed in. Run `entire login` and retry.";

export class EntireApiError extends Schema.TaggedError<EntireApiError>()("EntireApiError", {
  operation: Schema.String,
  reason: Schema.Literals([
    "missing-tool",
    "unauthenticated",
    "forbidden",
    "rate-limited",
    "not-found",
    "invalid-response",
    "failed",
  ]),
  detail: Schema.String,
  httpStatus: Schema.optional(Schema.Int),
  /** When a rate-limited request may be sent again, in epoch milliseconds. */
  retryAt: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {}

/** Entire's error bodies: a problem document, or the older `{error}`. */
const ErrorBodySchema = Schema.Struct({
  detail: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  error: Schema.optional(Schema.NullOr(Schema.String)),
});

function errorBodyMessage(body: string): string | null {
  const decoded = decodeJsonResult(ErrorBodySchema)(body);
  if (Result.isFailure(decoded)) return null;
  const { detail, error, title } = decoded.success;
  return detail?.trim() || error?.trim() || title?.trim() || null;
}

export function classifyEntireResponse(input: {
  readonly operation: string;
  readonly status: number;
  readonly body: string;
  readonly retryAfter: string | undefined;
  readonly now: number;
}): EntireApiError {
  const reason: EntireApiError["reason"] =
    input.status === 401
      ? "unauthenticated"
      : input.status === 403
        ? "forbidden"
        : input.status === 429
          ? "rate-limited"
          : input.status === 404
            ? "not-found"
            : "failed";
  const retryAt =
    reason === "rate-limited" ? retryAtFromHeader(input.retryAfter, input.now) : undefined;
  return new EntireApiError({
    operation: input.operation,
    reason,
    httpStatus: input.status,
    ...(retryAt === undefined ? {} : { retryAt }),
    detail:
      reason === "unauthenticated"
        ? UNAUTHENTICATED_DETAIL
        : reason === "rate-limited"
          ? "Entire API rate limit exceeded."
          : (errorBodyMessage(input.body) ?? `Entire request failed (HTTP ${input.status}).`),
  });
}

/** `schemaName` is Entire's own name for the response, so a changed API is reported by it. */
export function decodeEntireResponse<S extends Schema.Codec<unknown, unknown, never, never>>(
  operation: string,
  schemaName: string,
  schema: S,
  body: string,
): Result.Result<S["Type"], EntireApiError> {
  const decoded = decodeJsonResult(schema)(body.trim().length === 0 ? "{}" : body);
  return Result.isSuccess(decoded)
    ? Result.succeed(decoded.success)
    : Result.fail(
        new EntireApiError({
          operation,
          reason: "invalid-response",
          detail: `Entire's API answered with a ${schemaName} this version of T3 Code cannot read. Entire may have changed it; update T3 Code.`,
          cause: decoded.failure,
        }),
      );
}

function cliFailure(operation: string, stderr: string): EntireApiError {
  const firstLine = stderr
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0)
    ?.replace(/^Error:\s*/u, "");
  const reason = /not (?:logged|signed) in|entire login|unauthenticated|unauthorized/iu.test(stderr)
    ? "unauthenticated"
    : /\bnot found\b|no trail|no change/iu.test(stderr)
      ? "not-found"
      : "failed";
  return new EntireApiError({
    operation,
    reason,
    detail:
      reason === "unauthenticated"
        ? UNAUTHENTICATED_DETAIL
        : (firstLine ?? "Entire CLI command failed."),
  });
}

/** The API cell that serves a cluster: `aws-us-east-2.entire.io` is `aws-us-east-2.api.entire.io`. */
export function entireApiBaseUrl(cluster: string): string | null {
  const slug = /^([a-z0-9-]+)\.entire\.io$/u.exec(cluster.toLowerCase())?.[1];
  return slug ? `https://${slug}.api.entire.io/api/v1` : null;
}

const ResolveResponseSchema = Schema.Struct({ repoId: Schema.String });
const RepositorySchema = Schema.Struct({
  owning_project_id: Schema.String,
  default_branch: Schema.optional(Schema.NullOr(Schema.String)),
});
const MeSchema = Schema.Struct({ handle: Schema.String, account_id: Schema.String });

export interface EntireTarget {
  readonly repository: EntireRepository;
  /** The API cell's base URL, through `/api/v1`. */
  readonly baseUrl: string;
  readonly repoId: string;
  readonly projectId: string;
  readonly defaultBranch: string | null;
  /** The checkout's remote that names an Entire cluster. */
  readonly remoteName: string;
}

interface EntireRequest {
  readonly operation: string;
  readonly baseUrl: string;
  /** Below the base URL, query included. */
  readonly path: string;
  readonly cwd: string;
  readonly method?: "GET" | "POST" | "PATCH";
  readonly body?: unknown;
}

export class EntireApi extends Context.Service<
  EntireApi,
  {
    /** Runs `entire …args`, for what only the CLI does: signing in, checkout, and creating. */
    readonly execute: (input: {
      readonly cwd: string;
      readonly operation: string;
      readonly args: ReadonlyArray<string>;
      readonly timeoutMs?: number;
    }) => Effect.Effect<string, EntireApiError>;
    readonly json: <S extends Schema.Codec<unknown, unknown, never, never>>(
      request: EntireRequest,
      schemaName: string,
      schema: S,
    ) => Effect.Effect<S["Type"], EntireApiError>;
    readonly text: (request: EntireRequest) => Effect.Effect<string, EntireApiError>;
    /**
     * Where `repository` (`et/project/name`, or the checkout's own when absent) is served. The
     * checkout's remote names the cluster, so another repository is looked up on the same one.
     */
    readonly target: (input: {
      readonly cwd: string;
      readonly operation: string;
      readonly context?: SourceControlProviderContext;
      readonly repository?: string;
    }) => Effect.Effect<EntireTarget, EntireApiError>;
    readonly viewer: (
      cwd: string,
    ) => Effect.Effect<{ readonly handle: string; readonly accountId: string }, EntireApiError>;
  }
>()("@t3tools/source-control-entire/server/EntireApi") {}

const make = Effect.gen(function* () {
  const { git, process } = yield* SourceControlHost.SourceControlHost;
  const httpClient = yield* HttpClient.HttpClient;

  const execute: EntireApi["Service"]["execute"] = Effect.fn("EntireApi.execute")(
    function* (input) {
      const result = yield* process
        .run({
          operation: `Entire.${input.operation}`,
          command: ENTIRE_COMMAND,
          args: input.args,
          cwd: input.cwd,
          env: { NO_COLOR: "1" },
          allowNonZeroExit: true,
          timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxOutputBytes: MAX_RESPONSE_BYTES,
          outputMode: "error",
        })
        .pipe(
          Effect.mapError((cause) => {
            const missing =
              cause._tag === "VcsProcessSpawnError" &&
              cause.cause instanceof PlatformError.PlatformError &&
              cause.cause.reason._tag === "NotFound";
            return new EntireApiError({
              operation: input.operation,
              reason: missing ? "missing-tool" : "failed",
              detail: missing
                ? "Entire CLI (`entire`) is required but not available on PATH."
                : "Entire CLI could not be run.",
              cause,
            });
          }),
        );
      if (result.exitCode !== 0) return yield* cliFailure(input.operation, result.stderr);
      return result.stdout;
    },
  );

  // One read at a time, so a burst on a cold server spawns the CLI once; a failed read is shared
  // for a few seconds so a burst while signed out does not queue one process per request.
  const tokenLock = yield* Semaphore.make(1);
  let token: Result.Result<Redacted.Redacted<string>, EntireApiError> | null = null;
  let tokenExpiresAt = 0;
  const currentToken = (cwd: string) =>
    tokenLock.withPermits(1)(
      Effect.gen(function* () {
        if (token !== null && tokenExpiresAt > (yield* Clock.currentTimeMillis))
          return yield* Effect.fromResult(token);
        token = yield* execute({ cwd, operation: "authToken", args: ["auth", "token"] }).pipe(
          Effect.flatMap((stdout) =>
            stdout.trim().length === 0
              ? Effect.fail(
                  new EntireApiError({
                    operation: "authToken",
                    reason: "unauthenticated",
                    detail: UNAUTHENTICATED_DETAIL,
                  }),
                )
              : Effect.succeed(Redacted.make(stdout.trim())),
          ),
          Effect.result,
        );
        tokenExpiresAt =
          (yield* Clock.currentTimeMillis) +
          (Result.isSuccess(token) ? SESSION_TTL_MS : MISSING_TOKEN_TTL_MS);
        return yield* Effect.fromResult(token);
      }),
    );
  const forgetToken = (refused: Redacted.Redacted<string>) =>
    tokenLock.withPermits(1)(
      Effect.sync(() => {
        // A late 401 from an old request must not discard another request's fresh token.
        if (token !== null && Result.isSuccess(token) && token.success === refused) token = null;
      }),
    );

  const send = (input: EntireRequest, bearer: string) => {
    const request = HttpClientRequest.make(input.method ?? "GET")(
      `${input.baseUrl}${input.path}`,
    ).pipe(HttpClientRequest.bearerToken(bearer), HttpClientRequest.acceptJson);
    return httpClient
      .execute(
        input.body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, input.body),
      )
      .pipe(
        Effect.flatMap((response) =>
          response.text.pipe(Effect.map((body) => ({ response, body }))),
        ),
        Effect.timeout(DEFAULT_TIMEOUT_MS),
        Effect.mapError(
          (cause) =>
            new EntireApiError({
              operation: input.operation,
              reason: "failed",
              detail: "Could not reach Entire.",
              cause,
            }),
        ),
      );
  };

  const text: EntireApi["Service"]["text"] = Effect.fn("EntireApi.request")(function* (input) {
    const bearer = yield* currentToken(input.cwd);
    let exchange = yield* send(input, Redacted.value(bearer));
    // A refused token may have been rotated by `entire login`; read it again once.
    if (exchange.response.status === 401) {
      yield* forgetToken(bearer);
      exchange = yield* send(input, Redacted.value(yield* currentToken(input.cwd)));
    }
    const { status, headers } = exchange.response;
    if (status < 200 || status >= 300)
      return yield* classifyEntireResponse({
        operation: input.operation,
        status,
        body: exchange.body,
        retryAfter: headers["retry-after"],
        now: yield* Clock.currentTimeMillis,
      });
    if (exchange.body.length > MAX_RESPONSE_BYTES)
      return yield* new EntireApiError({
        operation: input.operation,
        reason: "failed",
        detail: "Entire sent a response too large to read.",
      });
    return exchange.body;
  });

  const json: EntireApi["Service"]["json"] = (input, schemaName, schema) =>
    text(input).pipe(
      Effect.flatMap((body) =>
        Effect.fromResult(decodeEntireResponse(input.operation, schemaName, schema, body)),
      ),
    );

  // A repository's id and project never change, so both are read once per server.
  const targets = new Map<string, Omit<EntireTarget, "remoteName">>();

  const target: EntireApi["Service"]["target"] = Effect.fn("EntireApi.target")(function* (input) {
    const noRemote = new EntireApiError({
      operation: input.operation,
      reason: "not-found",
      detail: "This checkout has no Entire remote.",
    });
    const remote =
      input.context ??
      (yield* git.resolvePrimaryRemoteName(input.cwd).pipe(
        Effect.flatMap((remoteName) =>
          git
            .readConfigValue(input.cwd, `remote.${remoteName}.url`)
            .pipe(Effect.map((remoteUrl) => ({ remoteName, remoteUrl: remoteUrl ?? "" }))),
        ),
        Effect.mapError(() => noRemote),
      ));
    const own = parseEntireRemote(remote.remoteUrl);
    const baseUrl = own === null ? null : entireApiBaseUrl(own.cluster);
    if (own === null || baseUrl === null) return yield* noRemote;
    const requested =
      input.repository === undefined ? own : parseEntireRepositoryPath(input.repository);
    if (requested === null)
      return yield* new EntireApiError({
        operation: input.operation,
        reason: "not-found",
        detail: `${input.repository} is not an Entire repository path.`,
      });
    // T3 lower-cases repository paths it keys by; the remote keeps the spelling Entire knows.
    const repository =
      requested.path.toLowerCase() === own.path.toLowerCase()
        ? own
        : { ...requested, cluster: own.cluster };
    const key = `${baseUrl}\n${repository.path.toLowerCase()}`;
    const known = targets.get(key);
    if (known !== undefined) return { ...known, remoteName: remote.remoteName };
    const request = { cwd: input.cwd, operation: input.operation, baseUrl };
    const { repoId } = yield* json(
      {
        ...request,
        path: `/git/repos/resolve?repoPath=${encodeURIComponent(`/${repository.path}`)}`,
      },
      "ResolveResponse",
      ResolveResponseSchema,
    );
    const metadata = yield* json(
      { ...request, path: `/repos/${encodeURIComponent(repoId)}` },
      "RepoListItem",
      RepositorySchema,
    );
    const resolved = {
      repository,
      baseUrl,
      repoId,
      projectId: metadata.owning_project_id,
      defaultBranch: metadata.default_branch?.trim() || null,
    };
    targets.set(key, resolved);
    return { ...resolved, remoteName: remote.remoteName };
  });

  let viewerRead: { readonly handle: string; readonly accountId: string } | null = null;
  let viewerExpiresAt = 0;
  const viewer: EntireApi["Service"]["viewer"] = Effect.fn("EntireApi.viewer")(function* (cwd) {
    if (viewerRead !== null && viewerExpiresAt > (yield* Clock.currentTimeMillis))
      return viewerRead;
    const { baseUrl } = yield* target({ cwd, operation: "viewer" });
    const me = yield* json(
      { cwd, operation: "viewer", baseUrl, path: "/experimental/me" },
      "MeOutputBody",
      MeSchema,
    );
    viewerRead = { handle: me.handle, accountId: me.account_id };
    viewerExpiresAt = (yield* Clock.currentTimeMillis) + SESSION_TTL_MS;
    return viewerRead;
  });

  return EntireApi.of({ execute, json, text, target, viewer });
});

export const layer = Layer.effect(EntireApi, make);
