import { SourceControlProviderError, SourceControlProviderKind } from "@t3tools/contracts";
import { decodeJsonResult } from "@t3tools/shared/schemaJson";
import {
  providerAuth,
  type SourceControlCliDiscoverySpec,
} from "@t3tools/source-control-core/server/discovery";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  ENTIRE_WEB_BASE_URL,
  ENTIRE_WEB_HOST,
  type EntireRepository,
  parseEntireRemote,
  parseEntireRepositoryPath,
} from "../shared/definition.ts";

import * as EntireApi from "./EntireApi.ts";
import {
  entireAccount,
  entireChangeReference,
  entireCloneUrl,
  EntireChangeListSchema,
  EntireChangeSchema,
  EntireRepositoryViewSchema,
  entireState,
  EntireTrailSchema,
  toChangeRequest,
} from "./entireChanges.ts";

const KIND = SourceControlProviderKind.make("entire");
/** `entire repo create` waits for the repository to be provisioned before it answers. */
const CREATE_REPOSITORY_WAIT = "2m";
const CREATE_REPOSITORY_TIMEOUT_MS = 150_000;
const PAGE_SIZE = 100;
/** Entire's list takes no branch filter, so a branch's change is looked for this many pages deep. */
const MAX_BRANCH_PAGES = 5;

const isEntireApiError = Schema.is(EntireApi.EntireApiError);

export const discovery = {
  type: "cli",
  kind: KIND,
  label: "Entire",
  executable: EntireApi.ENTIRE_COMMAND,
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

const ChangePageSchema = Schema.Struct({
  ...EntireChangeListSchema.fields,
  next_cursor: Schema.optional(Schema.NullOr(Schema.String)),
});

export const make = Effect.gen(function* () {
  const api = yield* EntireApi.EntireApi;
  const fs = yield* FileSystem.FileSystem;

  const changesPath = (target: EntireApi.EntireTarget) =>
    `/repos/${encodeURIComponent(target.repoId)}/trails`;

  /** The trail's title, which names a change still titled after its branch. Null if unreadable. */
  const trailTitle = (
    cwd: string,
    target: EntireApi.EntireTarget,
    parent: (typeof EntireChangeSchema.Type)["parent"],
    operation: string,
  ) =>
    parent == null
      ? Effect.succeed(null)
      : api
          .json(
            {
              cwd,
              operation,
              baseUrl: target.baseUrl,
              path: `/${encodeURIComponent(parent.host)}/${encodeURIComponent(parent.project)}/trails/${encodeURIComponent(parent.id)}`,
            },
            "TrailResponse",
            EntireTrailSchema,
          )
          .pipe(
            Effect.map((trail) => trail.title),
            Effect.orElseSucceed(() => null),
          );

  const changeOnBranch = Effect.fn("EntireSourceControlProvider.changeOnBranch")(function* (input: {
    readonly cwd: string;
    readonly operation: string;
    readonly target: EntireApi.EntireTarget;
    readonly branch: string;
    readonly state: "open" | "closed" | "merged" | "all";
  }) {
    const { target } = input;
    let cursor: string | null = null;
    for (let page = 0; page < MAX_BRANCH_PAGES; page += 1) {
      const query = new URLSearchParams({ per_page: String(PAGE_SIZE) });
      if (input.state !== "all")
        query.set("status", input.state === "open" ? "open,draft" : input.state);
      if (cursor !== null) query.set("cursor", cursor);
      const changes: typeof ChangePageSchema.Type = yield* api.json(
        {
          cwd: input.cwd,
          operation: input.operation,
          baseUrl: target.baseUrl,
          path: `${changesPath(target)}?${query}`,
        },
        "TrailsListResponse",
        ChangePageSchema,
      );
      const change = changes.items.find((item) => item.branch === input.branch);
      if (change !== undefined)
        return toChangeRequest({
          change,
          repository: target.repository,
          trailTitle: yield* trailTitle(input.cwd, target, change.parent, input.operation),
        });
      cursor = changes.next_cursor?.trim() || null;
      if (cursor === null) break;
    }
    return null;
  });

  const viewRepository = (cwd: string, repository: EntireRepository, operation: string) =>
    api.execute({ cwd, operation, args: ["repo", "view", `/${repository.path}`, "--json"] }).pipe(
      Effect.flatMap((stdout) => {
        const view = decodeJsonResult(EntireRepositoryViewSchema)(stdout);
        const url = Result.isSuccess(view) ? entireCloneUrl(view.success) : null;
        return url === null
          ? Effect.fail(
              new EntireApi.EntireApiError({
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
          new EntireApi.EntireApiError({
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
          command: EntireApi.ENTIRE_COMMAND,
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
          detail: isEntireApiError(cause) ? cause.detail : "Entire operation failed.",
          cause,
        }),
    );

  return SourceControlProvider.SourceControlProvider.of({
    kind: KIND,

    /** Entire's pages live on entire.com, not on the cluster the remote names. */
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
        const target = yield* api.target({ ...input, operation: "listChangeRequests" });
        // A branch is linked to at most one change, so that change is the whole answer.
        const change = yield* changeOnBranch({
          cwd: input.cwd,
          operation: "listChangeRequests",
          target,
          branch: SourceControlProvider.sourceBranch(input),
          state: input.state,
        });
        return change === null ? [] : [change];
      },
      (effect, input) =>
        effect.pipe(mapError("listChangeRequests", input.cwd, { reference: input.headSelector })),
    ),

    getChangeRequest: Effect.fn("EntireSourceControlProvider.getChangeRequest")(
      function* (input) {
        const target = yield* api.target({ ...input, operation: "getChangeRequest" });
        const reference = entireChangeReference(input.reference);
        const notFound = (detail: string) =>
          new EntireApi.EntireApiError({
            operation: "getChangeRequest",
            reason: "not-found",
            detail,
          });
        if (
          reference.repository !== null &&
          reference.repository !== target.repository.path.toLowerCase()
        )
          return yield* notFound(
            `That trail is in ${reference.repository}, not this checkout's ${target.repository.path}.`,
          );
        if (reference.number === null) {
          const change =
            reference.branch === null
              ? null
              : yield* changeOnBranch({
                  cwd: input.cwd,
                  operation: "getChangeRequest",
                  target,
                  branch: reference.branch,
                  state: "all",
                });
          if (change === null)
            return yield* notFound(
              `No trail found for ${input.reference.trim()} in ${target.repository.path}.`,
            );
          return change;
        }
        const detail = yield* api.json(
          {
            cwd: input.cwd,
            operation: "getChangeRequest",
            baseUrl: target.baseUrl,
            path: `${changesPath(target)}/${reference.number}`,
          },
          "TrailDetailResponse",
          EntireChangeSchema,
        );
        const change = toChangeRequest({
          change: detail,
          repository: target.repository,
          trailTitle: yield* trailTitle(input.cwd, target, detail.parent, "getChangeRequest"),
        });
        if (change === null)
          return yield* notFound(
            `Trail ${reference.number} in ${target.repository.path} is ${entireState(detail.status)} and no longer has a branch.`,
          );
        return change;
      },
      (effect, input) =>
        effect.pipe(mapError("getChangeRequest", input.cwd, { reference: input.reference })),
    ),

    createChangeRequest: Effect.fn("EntireSourceControlProvider.createChangeRequest")(
      function* (input) {
        const { repository } = yield* api.target({ ...input, operation: "createChangeRequest" });
        const body = yield* fs.readFileString(input.bodyFile);
        // Creating is the CLI's: it makes the project trail, links the branch as its change, and
        // sets the description in one step. With `--repo` it links the branch T3 already pushed
        // and never falls back to a remote called `origin`.
        yield* api.execute({
          cwd: input.cwd,
          operation: "createChangeRequest",
          args: [
            "trail",
            "create",
            "--project",
            `${repository.forge}/${repository.project}`,
            "--repo",
            repository.path,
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
          return yield* new EntireApi.EntireApiError({
            operation: "createRepository",
            reason: "failed",
            detail: "Entire creates repositories it hosts. Specify one as project/name.",
          });
        yield* api.execute({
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
        return (yield* api.target({ ...input, operation: "getDefaultBranch" })).defaultBranch;
      },
      (effect, input) => effect.pipe(mapError("getDefaultBranch", input.cwd)),
    ),

    checkoutChangeRequest: Effect.fn("EntireSourceControlProvider.checkoutChangeRequest")(
      function* (input) {
        const { repository } = yield* api.target({ ...input, operation: "checkoutChangeRequest" });
        const reference = entireChangeReference(input.reference);
        const refuse = (detail: string) =>
          new EntireApi.EntireApiError({
            operation: "checkoutChangeRequest",
            reason: "not-found",
            detail,
          });
        if (reference.repository !== null && reference.repository !== repository.path.toLowerCase())
          return yield* refuse(
            `That trail is in ${reference.repository}, not this checkout's ${repository.path}.`,
          );
        if (reference.number === null && reference.branch === null)
          return yield* refuse("Specify a trail number, branch, or Entire trail URL.");
        // Checking out changes the working tree, which is the CLI's to do. It looks the trail up
        // against the remote named `origin` and takes no `--repo` here.
        yield* api.execute({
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
