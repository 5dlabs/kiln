import { SourceControlProviderError, SourceControlProviderKind } from "@t3tools/contracts";
import { decodeJsonResult } from "@t3tools/shared/schemaJson";
import {
  providerAuth,
  type SourceControlCliDiscoverySpec,
} from "@t3tools/source-control-core/server/discovery";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  ENTIRE_WEB_BASE_URL,
  ENTIRE_WEB_HOST,
  type EntireRepository,
  parseEntireRemote,
  parseEntireRepositoryPath,
} from "../shared/definition.ts";

import {
  entireAccount,
  entireChangeReference,
  entireCloneUrl,
  EntireRepositoryViewSchema,
  EntireTrailSchema,
  selectEntireChange,
  toEntireChangeRequest,
} from "./entireTrails.ts";

const ENTIRE_COMMAND = "entire";
const KIND = SourceControlProviderKind.make("entire");
const DEFAULT_TIMEOUT_MS = 30_000;
/** `entire repo create` waits for the repository to be provisioned before it answers. */
const CREATE_REPOSITORY_WAIT = "2m";
const CREATE_REPOSITORY_TIMEOUT_MS = 150_000;
const MAX_OUTPUT_BYTES = 8_000_000;
const UNAUTHENTICATED_DETAIL = "Entire CLI is not signed in. Run `entire login` and retry.";
/** What `entire trail show` says of a branch or number that has no trail, which is an answer. */
const NO_TRAIL = /no discoverable project trail|no trail .*found|no change .* found/iu;

class EntireCliError extends Schema.TaggedError<EntireCliError>()("EntireCliError", {
  operation: Schema.String,
  reason: Schema.Literals(["missing-tool", "unauthenticated", "not-found", "failed"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

const isEntireCliError = Schema.is(EntireCliError);

export const discovery = {
  type: "cli",
  kind: KIND,
  label: "Entire",
  executable: ENTIRE_COMMAND,
  versionArgs: ["--version"],
  authArgs: ["auth", "status", "--json"],
  parseAuth: (input) => {
    const account = entireAccount(input.stdout);
    if (account === undefined) return providerAuth({ status: "unknown" });
    return account === null
      ? providerAuth({
          status: "unauthenticated",
          detail: "Run `entire login` to sign in to Entire.",
        })
      : providerAuth({ status: "authenticated", account, host: ENTIRE_WEB_HOST });
  },
  installHint: "Install the Entire CLI from https://docs.entire.io, then run `entire login`.",
} satisfies SourceControlCliDiscoverySpec;

function failure(operation: string, stderr: string): EntireCliError {
  const firstLine = stderr
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0)
    ?.replace(/^Error:\s*/u, "");
  const reason = /not (?:logged|signed) in|entire login|unauthenticated|unauthorized/iu.test(stderr)
    ? "unauthenticated"
    : NO_TRAIL.test(stderr) || /\bnot found\b/iu.test(stderr)
      ? "not-found"
      : "failed";
  return new EntireCliError({
    operation,
    reason,
    detail:
      reason === "unauthenticated"
        ? UNAUTHENTICATED_DETAIL
        : (firstLine ?? "Entire CLI command failed."),
  });
}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { git, process } = yield* SourceControlHost.SourceControlHost;

  const execute = Effect.fn("EntireSourceControlProvider.execute")(function* (input: {
    readonly cwd: string;
    readonly operation: string;
    readonly args: ReadonlyArray<string>;
    readonly timeoutMs?: number;
  }) {
    const result = yield* process
      .run({
        operation: `Entire.${input.operation}`,
        command: ENTIRE_COMMAND,
        args: input.args,
        cwd: input.cwd,
        env: { NO_COLOR: "1" },
        allowNonZeroExit: true,
        timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        maxOutputBytes: MAX_OUTPUT_BYTES,
        outputMode: "error",
      })
      .pipe(
        Effect.mapError((cause) => {
          const missing =
            cause._tag === "VcsProcessSpawnError" &&
            cause.cause instanceof PlatformError.PlatformError &&
            cause.cause.reason._tag === "NotFound";
          return new EntireCliError({
            operation: input.operation,
            reason: missing ? "missing-tool" : "failed",
            detail: missing
              ? "Entire CLI (`entire`) is required but not available on PATH."
              : "Entire CLI could not be run.",
            cause,
          });
        }),
      );
    if (result.exitCode !== 0) return yield* failure(input.operation, result.stderr);
    return result.stdout;
  });

  const executeJson = <S extends Schema.Codec<unknown, unknown, never, never>>(
    input: Parameters<typeof execute>[0],
    schema: S,
  ) =>
    execute(input).pipe(
      Effect.flatMap((stdout) => {
        const decoded = decodeJsonResult(schema)(stdout);
        return Result.isSuccess(decoded)
          ? Effect.succeed(decoded.success)
          : Effect.fail(
              new EntireCliError({
                operation: input.operation,
                reason: "failed",
                detail: "Entire CLI returned output this version cannot read.",
                cause: decoded.failure,
              }),
            );
      }),
    );

  const remoteOf = Effect.fn("EntireSourceControlProvider.remoteOf")(function* (input: {
    readonly cwd: string;
    readonly context?: SourceControlProvider.SourceControlProviderContext;
  }) {
    if (input.context) return input.context;
    const remoteName = yield* git.resolvePrimaryRemoteName(input.cwd);
    return {
      remoteName,
      remoteUrl: (yield* git.readConfigValue(input.cwd, `remote.${remoteName}.url`)) ?? "",
    };
  });

  /** The checkout's Entire repository, and the remote that names it. */
  const resolveRepository = Effect.fn("EntireSourceControlProvider.resolveRepository")(function* (
    input: Parameters<typeof remoteOf>[0],
    operation: string,
  ) {
    const remote = yield* remoteOf(input).pipe(Effect.orElseSucceed(() => null));
    const repository = remote === null ? null : parseEntireRemote(remote.remoteUrl);
    if (remote === null || repository === null)
      return yield* new EntireCliError({
        operation,
        reason: "not-found",
        detail: "This checkout has no Entire remote.",
      });
    return { repository, remoteName: remote.remoteName };
  });

  /** Named explicitly so the CLI never falls back to a remote called `origin`. */
  const repositoryArgs = (repository: EntireRepository) => [
    "--project",
    `${repository.forge}/${repository.project}`,
    "--repo",
    repository.path,
  ];

  /** The remote's default branch as the last fetch left it, which costs no request. */
  const remoteDefaultBranch = (cwd: string, remoteName: string) =>
    git
      .execute({
        operation: "Entire.remoteDefaultBranch",
        cwd,
        args: ["symbolic-ref", "--short", `refs/remotes/${remoteName}/HEAD`],
      })
      .pipe(
        Effect.map((result) => {
          const ref = result.stdout.trim();
          const branch = ref.startsWith(`${remoteName}/`) ? ref.slice(remoteName.length + 1) : ref;
          return result.exitCode === 0 && branch.length > 0 ? branch : null;
        }),
        Effect.orElseSucceed(() => null),
      );

  /** Null when the branch or number has no trail. */
  const readChange = Effect.fn("EntireSourceControlProvider.readChange")(function* (input: {
    readonly cwd: string;
    readonly operation: string;
    readonly repository: EntireRepository;
    readonly remoteName: string;
    readonly select: { readonly number: number } | { readonly branch: string };
  }) {
    const { repository, select } = input;
    const trail = yield* executeJson(
      {
        cwd: input.cwd,
        operation: input.operation,
        args: [
          "trail",
          "show",
          ...repositoryArgs(repository),
          ...("number" in select
            ? [`${repository.name}/${select.number}`]
            : ["--branch", select.branch]),
          "--json",
        ],
      },
      EntireTrailSchema,
    ).pipe(
      Effect.catchIf(
        (error) => error.reason === "not-found",
        () => Effect.succeed(null),
      ),
    );
    const change = trail === null ? null : selectEntireChange(trail, repository, select);
    if (trail === null || change === null) return null;
    return toEntireChangeRequest({
      change,
      trail,
      repository,
      fallbackBase:
        change.base === undefined || change.base.trim().length === 0
          ? yield* remoteDefaultBranch(input.cwd, input.remoteName)
          : null,
    });
  });

  const viewRepository = (cwd: string, repository: EntireRepository, operation: string) =>
    executeJson(
      { cwd, operation, args: ["repo", "view", `/${repository.path}`, "--json"] },
      EntireRepositoryViewSchema,
    ).pipe(
      Effect.flatMap((view) => {
        const url = entireCloneUrl(view);
        return url === null
          ? Effect.fail(
              new EntireCliError({
                operation,
                reason: "not-found",
                detail: `Entire reports no clone URL for ${repository.path} yet.`,
              }),
            )
          : // Entire remotes use its own git transport, which stands in for both protocols.
            Effect.succeed({ nameWithOwner: repository.path, url, sshUrl: url });
      }),
    );

  /** `project/name`, or the `et/project/name` path Entire prints. */
  const requestedRepository = (value: string, operation: string) => {
    const trimmed = value.trim().replace(/^\/+/u, "");
    const repository = parseEntireRepositoryPath(
      trimmed.split("/").length === 2 ? `et/${trimmed}` : trimmed,
    );
    return repository === null
      ? Effect.fail(
          new EntireCliError({
            operation,
            reason: "failed",
            detail: "Specify an Entire repository as project/name.",
          }),
        )
      : Effect.succeed(repository);
  };

  const mapError = (
    operation: string,
    cwd: string,
    extra?: { readonly repository?: string; readonly reference?: string },
  ) =>
    Effect.mapError(
      (cause: unknown) =>
        new SourceControlProviderError({
          provider: KIND,
          operation,
          cwd,
          command: ENTIRE_COMMAND,
          ...(extra?.repository
            ? {
                repository: SourceControlProvider.transportSafeSourceControlErrorValue(
                  extra.repository,
                ),
              }
            : {}),
          ...(extra?.reference
            ? {
                reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                  extra.reference,
                ),
              }
            : {}),
          detail: isEntireCliError(cause) ? cause.detail : "Entire operation failed.",
          cause,
        }),
    );

  return SourceControlProvider.SourceControlProvider.of({
    kind: KIND,

    /** Entire's pages live on entire.io, not on the cluster the remote names. */
    refineRepositoryIdentity: Effect.fn("EntireSourceControlProvider.refineRepositoryIdentity")(
      ({ identity }) => {
        const repository =
          identity.provider === KIND ? parseEntireRemote(identity.locator.remoteUrl) : null;
        return Effect.succeed(
          repository === null
            ? identity
            : { ...identity, webUrl: `${ENTIRE_WEB_BASE_URL}/${repository.path}` },
        );
      },
    ),

    listChangeRequests: Effect.fn("EntireSourceControlProvider.listChangeRequests")(
      function* (input) {
        const resolved = yield* resolveRepository(input, "listChangeRequests");
        // A branch is on at most one trail, so its change is the whole answer.
        const change = yield* readChange({
          cwd: input.cwd,
          operation: "listChangeRequests",
          ...resolved,
          select: { branch: SourceControlProvider.sourceBranch(input) },
        });
        return change !== null && (input.state === "all" || change.state === input.state)
          ? [change]
          : [];
      },
      (effect, input) =>
        effect.pipe(mapError("listChangeRequests", input.cwd, { reference: input.headSelector })),
    ),

    getChangeRequest: Effect.fn("EntireSourceControlProvider.getChangeRequest")(
      function* (input) {
        const resolved = yield* resolveRepository(input, "getChangeRequest");
        const reference = entireChangeReference(input.reference);
        const inThisRepository =
          reference.repository === null ||
          reference.repository === resolved.repository.path.toLowerCase();
        const select =
          reference.number !== null
            ? { number: reference.number }
            : reference.branch !== null
              ? { branch: reference.branch }
              : null;
        const change =
          select === null || !inThisRepository
            ? null
            : yield* readChange({
                cwd: input.cwd,
                operation: "getChangeRequest",
                ...resolved,
                select,
              });
        if (change === null)
          return yield* new EntireCliError({
            operation: "getChangeRequest",
            reason: "not-found",
            detail: inThisRepository
              ? `No trail found for ${input.reference.trim()} in ${resolved.repository.path}.`
              : `That trail is in ${reference.repository}, not this checkout's ${resolved.repository.path}.`,
          });
        return change;
      },
      (effect, input) =>
        effect.pipe(mapError("getChangeRequest", input.cwd, { reference: input.reference })),
    ),

    createChangeRequest: Effect.fn("EntireSourceControlProvider.createChangeRequest")(
      function* (input) {
        const { repository } = yield* resolveRepository(input, "createChangeRequest");
        const body = yield* fs.readFileString(input.bodyFile);
        // With `--repo` the CLI links the branch T3 already pushed instead of publishing one.
        yield* execute({
          cwd: input.cwd,
          operation: "createChangeRequest",
          args: [
            "trail",
            "create",
            ...repositoryArgs(repository),
            `--branch=${SourceControlProvider.sourceBranch(input)}`,
            `--base=${input.target?.refName ?? input.baseRefName}`,
            `--title=${input.title}`,
            `--body=${body}`,
            "--json",
          ],
        });
      },
      (effect, input) =>
        effect.pipe(mapError("createChangeRequest", input.cwd, { reference: input.headSelector })),
    ),

    getRepositoryCloneUrls: Effect.fn("EntireSourceControlProvider.getRepositoryCloneUrls")(
      function* (input) {
        const repository = yield* requestedRepository(input.repository, "getRepositoryCloneUrls");
        return yield* viewRepository(input.cwd, repository, "getRepositoryCloneUrls");
      },
      (effect, input) =>
        effect.pipe(
          mapError("getRepositoryCloneUrls", input.cwd, { repository: input.repository }),
        ),
    ),

    createRepository: Effect.fn("EntireSourceControlProvider.createRepository")(
      function* (input) {
        const repository = yield* requestedRepository(input.repository, "createRepository");
        if (repository.forge !== "et")
          return yield* new EntireCliError({
            operation: "createRepository",
            reason: "failed",
            detail: "Entire creates repositories it hosts. Specify one as project/name.",
          });
        yield* execute({
          cwd: input.cwd,
          operation: "createRepository",
          timeoutMs: CREATE_REPOSITORY_TIMEOUT_MS,
          args: [
            "repo",
            "create",
            repository.name,
            "--project",
            repository.project,
            "--visibility",
            input.visibility,
            "--wait-timeout",
            CREATE_REPOSITORY_WAIT,
            "--json",
          ],
        });
        return yield* viewRepository(input.cwd, repository, "createRepository");
      },
      (effect, input) =>
        effect.pipe(mapError("createRepository", input.cwd, { repository: input.repository })),
    ),

    getDefaultBranch: Effect.fn("EntireSourceControlProvider.getDefaultBranch")(
      function* (input) {
        const { remoteName } = yield* resolveRepository(input, "getDefaultBranch");
        return yield* remoteDefaultBranch(input.cwd, remoteName);
      },
      (effect, input) => effect.pipe(mapError("getDefaultBranch", input.cwd)),
    ),

    checkoutChangeRequest: Effect.fn("EntireSourceControlProvider.checkoutChangeRequest")(
      function* (input) {
        const { repository } = yield* resolveRepository(input, "checkoutChangeRequest");
        const reference = entireChangeReference(input.reference);
        if (reference.repository !== null && reference.repository !== repository.path.toLowerCase())
          return yield* new EntireCliError({
            operation: "checkoutChangeRequest",
            reason: "not-found",
            detail: `That trail is in ${reference.repository}, not this checkout's ${repository.path}.`,
          });
        if (reference.number === null && reference.branch === null)
          return yield* new EntireCliError({
            operation: "checkoutChangeRequest",
            reason: "not-found",
            detail: "Specify a trail number, branch, or Entire trail URL.",
          });
        // The CLI looks the trail up against the remote named `origin` and takes no `--repo` here.
        yield* execute({
          cwd: input.cwd,
          operation: "checkoutChangeRequest",
          args: [
            "trail",
            "checkout",
            ...(input.force ? ["--force"] : []),
            ...(reference.number !== null
              ? [`${repository.name}/${reference.number}`]
              : [`--branch=${reference.branch}`]),
          ],
        });
      },
      (effect, input) =>
        effect.pipe(mapError("checkoutChangeRequest", input.cwd, { reference: input.reference })),
    ),
  });
});
