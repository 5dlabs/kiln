import * as Schema from "effect/Schema";

export const OpenClawDecisionInput = Schema.Struct({
  profile: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)),
});

export const OpenClawDecisionModel = Schema.Struct({
  provider: Schema.String,
  id: Schema.String,
  name: Schema.String,
  pluginId: Schema.String,
});

export const OpenClawDecisionCatalog = Schema.Struct({
  decisionModel: Schema.NullOr(Schema.String),
  decisionModels: Schema.Array(OpenClawDecisionModel),
});
export type OpenClawDecisionCatalog = typeof OpenClawDecisionCatalog.Type;

export class OpenClawDecisionError extends Schema.TaggedError<OpenClawDecisionError>()(
  "OpenClawDecisionError",
  { reason: Schema.Literals(["unavailable", "invalid-response"]) },
) {
  override get message(): string {
    return this.reason === "unavailable"
      ? "Cannot read the OpenClaw gateway. Check the CLI, profile, gateway connection and operator authentication on this environment."
      : "The OpenClaw gateway returned an unsupported Decision catalog or configuration.";
  }
}
