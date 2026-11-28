import * as Schema from "effect/Schema";

export const OPENCLAW_DECISION_PROFILE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export const OpenClawDecisionProfile = Schema.String.check(
  Schema.isPattern(OPENCLAW_DECISION_PROFILE_PATTERN),
);

export const OpenClawDecisionInput = Schema.Struct({
  profile: OpenClawDecisionProfile,
});

export const OpenClawDecisionModel = Schema.Struct({
  provider: Schema.String,
  id: Schema.String,
  name: Schema.String,
  pluginId: Schema.String,
});
export type OpenClawDecisionModel = typeof OpenClawDecisionModel.Type;

export const OpenClawDecisionReloadMode = Schema.Literals([
  "hybrid",
  "hot",
  "off",
  "restart",
  "unknown",
]);
export type OpenClawDecisionReloadMode = typeof OpenClawDecisionReloadMode.Type;

export const OpenClawDecisionWriteBlockedReason = Schema.Literals([
  "unsupported-runtime",
  "restart-policy",
  "managed-policy",
]);
export type OpenClawDecisionWriteBlockedReason = typeof OpenClawDecisionWriteBlockedReason.Type;

export const OpenClawDecisionApplyState = Schema.Literals([
  "applied",
  "saved-restart-required",
  "saved-unverified-apply",
]);
export type OpenClawDecisionApplyState = typeof OpenClawDecisionApplyState.Type;

export const OpenClawDecisionCatalog = Schema.Struct({
  profile: OpenClawDecisionProfile,
  decisionModel: Schema.NullOr(Schema.String),
  decisionModels: Schema.Array(OpenClawDecisionModel),
  configHash: Schema.NullOr(Schema.String),
  catalogFingerprint: Schema.String,
  profileFingerprint: Schema.String,
  reloadMode: OpenClawDecisionReloadMode,
  pendingRestart: Schema.Boolean,
  writable: Schema.Boolean,
  writeBlockedReason: Schema.NullOr(OpenClawDecisionWriteBlockedReason),
});
export type OpenClawDecisionCatalog = typeof OpenClawDecisionCatalog.Type;

export const OpenClawDecisionWriteInput = Schema.Struct({
  profile: OpenClawDecisionProfile,
  expectedProfile: OpenClawDecisionProfile,
  decisionModel: Schema.NullOr(Schema.String),
  baseHash: Schema.String.check(Schema.isMinLength(1)),
  catalogFingerprint: Schema.String.check(Schema.isMinLength(1)),
  profileFingerprint: Schema.String.check(Schema.isMinLength(1)),
});
export type OpenClawDecisionWriteInput = typeof OpenClawDecisionWriteInput.Type;

export const OpenClawDecisionWriteResult = Schema.Struct({
  catalog: OpenClawDecisionCatalog,
  applyState: OpenClawDecisionApplyState,
});
export type OpenClawDecisionWriteResult = typeof OpenClawDecisionWriteResult.Type;

export const OpenClawDecisionErrorReason = Schema.Literals([
  "unavailable",
  "invalid-response",
  "unauthorized",
  "wrong-profile",
  "stale-config",
  "stale-catalog",
  "invalid-model",
  "unsupported-runtime",
  "restart-policy",
  "save-failed",
  "post-save-unverified",
]);
export type OpenClawDecisionErrorReason = typeof OpenClawDecisionErrorReason.Type;

export class OpenClawDecisionError extends Schema.TaggedError<OpenClawDecisionError>()(
  "OpenClawDecisionError",
  { reason: OpenClawDecisionErrorReason },
) {
  override get message(): string {
    switch (this.reason) {
      case "unavailable":
        return "Cannot reach the OpenClaw gateway. Check the CLI, profile, gateway connection, and operator authentication on this environment.";
      case "invalid-response":
        return "The OpenClaw gateway returned an unsupported Decision catalog or configuration.";
      case "unauthorized":
        return "Not authorized to access or update this OpenClaw gateway profile. Check T3 provider permissions and gateway operator write access.";
      case "wrong-profile":
        return "The targeted OpenClaw gateway profile does not match the loaded snapshot. Reload the intended profile before saving.";
      case "stale-config":
        return "The gateway profile configuration changed since it was last read. Reload the profile and review the current setting before saving.";
      case "stale-catalog":
        return "The gateway Decision model catalog changed since it was last read. Reload the profile before saving.";
      case "invalid-model":
        return "The selected model is not an exact Decision model published by this gateway profile.";
      case "unsupported-runtime":
        return "This OpenClaw gateway runtime does not support safe Decision model updates (requires valid config, config hash concurrency checks, and config.patch).";
      case "restart-policy":
        return "This gateway profile is configured with gateway.reload.mode=restart. T3 will not silently restart the gateway; update the profile directly or adjust its reload policy first.";
      case "save-failed":
        return "Could not save the Decision model to the OpenClaw gateway. Reload the profile to confirm its current state before retrying.";
      case "post-save-unverified":
        return "The gateway accepted the save request, but readback could not confirm the updated Decision model. Reload the profile to verify its current state.";
    }
  }
}
