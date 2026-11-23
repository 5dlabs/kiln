import * as Schema from "effect/Schema";
import { ProviderInstanceId, type ProviderInstanceConfig } from "./providerInstance.ts";
import { SecretReference } from "./secretReference.ts";

export const OpenClawCredentialProvider = Schema.Literals(["openrouter", "baseten"]);
export type OpenClawCredentialProvider = typeof OpenClawCredentialProvider.Type;

export const OpenClawCredentialInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  provider: OpenClawCredentialProvider,
  action: Schema.Union([
    Schema.Struct({ type: Schema.Literal("status") }),
    Schema.Struct({
      type: Schema.Literal("save"),
      value: Schema.RedactedFromValue(Schema.String),
    }),
    Schema.Struct({ type: Schema.Literal("import"), reference: SecretReference }),
  ]),
});
export type OpenClawCredentialInput = typeof OpenClawCredentialInput.Type;

export const OpenClawCredentialStatus = Schema.Struct({
  staged: Schema.NullOr(
    Schema.Struct({
      source: Schema.Literals(["manual", "one-password"]),
      referenceId: Schema.String,
    }),
  ),
  gatewayConfigured: Schema.Literal("unknown"),
  verified: Schema.Literal(false),
});

export class OpenClawCredentialError extends Schema.TaggedError<OpenClawCredentialError>()(
  "OpenClawCredentialError",
  {
    reason: Schema.Literals(["instance", "unavailable", "already-staged", "import", "invalid"]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "instance":
        return "This provider instance is unavailable for OpenClaw credential management.";
      case "unavailable":
        return "The OpenClaw Keychain store is unavailable. Check its status before trying again.";
      case "already-staged":
        return "A credential is already staged. Replacement requires a coordinated Gateway cutover.";
      case "import":
        return "The selected 1Password item could not be imported.";
      case "invalid":
        return "Enter a valid API key.";
    }
  }
}

export function isOpenClawProviderInstance(
  instanceId: ProviderInstanceId,
  instance: ProviderInstanceConfig | undefined,
): boolean {
  if (instance?.driver !== "acpRegistry") return false;
  if (instanceId === "acpRegistry_openclaw") return true;
  const config = instance.config;
  if (config === null || typeof config !== "object") return false;
  if ("source" in config && config.source === "local") {
    const commandPath = "commandPath" in config ? config.commandPath : undefined;
    return (
      typeof commandPath === "string" &&
      commandPath
        .split(/[\\/]/)
        .pop()
        ?.toLowerCase()
        .replace(/\.(exe|cmd)$/, "") === "openclaw"
    );
  }
  return "agentId" in config && config.agentId === "openclaw";
}
