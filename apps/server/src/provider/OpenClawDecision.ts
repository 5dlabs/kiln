// @effect-diagnostics nodeBuiltinImport:off -- OpenClaw owns CLI authentication at this subprocess boundary.
import * as NodeChildProcess from "node:child_process";
import {
  OpenClawDecisionCatalog,
  OpenClawDecisionError,
  OpenClawDecisionInput,
  OpenClawDecisionModel,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

const CatalogResponse = Schema.Struct({
  models: Schema.Array(Schema.Unknown),
  decisionModels: Schema.optional(Schema.Array(OpenClawDecisionModel)),
});
const ConfigResponse = Schema.Struct({
  config: Schema.Struct({
    agents: Schema.optional(
      Schema.Struct({
        defaults: Schema.optional(
          Schema.Struct({
            decisionModel: Schema.optional(Schema.String),
          }),
        ),
      }),
    ),
  }),
});
const ModelsListParams = Schema.Struct({
  preparedOnly: Schema.Boolean,
  view: Schema.Literal("all"),
  includeDefaultModels: Schema.Boolean,
});
const encodeModelsListParams = Schema.encodeSync(Schema.fromJsonString(ModelsListParams));
const decodeUnknownJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeOpenClawDecisionInput = Schema.decodeEffect(OpenClawDecisionInput);
const decodeCatalogResponse = Schema.decodeUnknownEffect(CatalogResponse);
const decodeConfigResponse = Schema.decodeUnknownEffect(ConfigResponse);
const isOpenClawDecisionError = Schema.is(OpenClawDecisionError);

export class OpenClawDecision extends Context.Service<
  OpenClawDecision,
  {
    readonly read: (
      input: typeof OpenClawDecisionInput.Type,
    ) => Effect.Effect<OpenClawDecisionCatalog, OpenClawDecisionError>;
  }
>()("t3/provider/OpenClawDecision") {}

const make = Effect.gen(function* () {
  const environment = yield* HostProcess.Environment;
  const lock = yield* Semaphore.make(1);
  const call = Effect.fn("OpenClawDecision.call")(function* (
    profile: string,
    method: "models.list" | "config.get",
  ) {
    const args = ["--profile", profile, "gateway", "call", method, "--json", "--timeout", "10000"];
    if (method === "models.list") {
      // preparedOnly prevents native provider inventory acquisition, unlike an ordinary catalog read.
      args.push(
        "--params",
        encodeModelsListParams({ preparedOnly: true, view: "all", includeDefaultModels: false }),
      );
    }
    const output = yield* Effect.tryPromise({
      try: (signal) =>
        new Promise<string>((resolve, reject) => {
          NodeChildProcess.execFile(
            environment.T3CODE_OPENCLAW_CLI ?? "openclaw",
            args,
            {
              env: environment,
              signal,
              timeout: 15_000,
              maxBuffer: 4 * 1024 * 1024,
              encoding: "utf8",
              windowsHide: true,
            },
            (error, stdout) => {
              // Never retain CLI errors or stderr: they may contain resolved authentication material.
              if (error) reject(new OpenClawDecisionError({ reason: "unavailable" }));
              else resolve(stdout);
            },
          );
        }),
      catch: () => new OpenClawDecisionError({ reason: "unavailable" }),
    });
    return yield* decodeUnknownJson(output).pipe(
      Effect.mapError(() => new OpenClawDecisionError({ reason: "invalid-response" })),
    );
  });
  const read = Effect.fn("OpenClawDecision.read")(function* (
    input: typeof OpenClawDecisionInput.Type,
  ) {
    const { profile } = yield* decodeOpenClawDecisionInput(input).pipe(
      Effect.mapError(() => new OpenClawDecisionError({ reason: "unavailable" })),
    );
    const catalog = yield* call(profile, "models.list").pipe(
      Effect.flatMap(decodeCatalogResponse),
      Effect.mapError((error) =>
        isOpenClawDecisionError(error)
          ? error
          : new OpenClawDecisionError({ reason: "invalid-response" }),
      ),
    );
    const config = yield* call(profile, "config.get").pipe(
      Effect.flatMap(decodeConfigResponse),
      Effect.mapError((error) =>
        isOpenClawDecisionError(error)
          ? error
          : new OpenClawDecisionError({ reason: "invalid-response" }),
      ),
    );
    return {
      decisionModel: config.config.agents?.defaults?.decisionModel || null,
      decisionModels: (catalog.decisionModels ?? []).map(({ provider, id, name, pluginId }) => ({
        provider,
        id,
        name,
        pluginId,
      })),
    };
  }, lock.withPermits(1));
  return OpenClawDecision.of({ read });
});

export const layer = Layer.effect(OpenClawDecision, make);
