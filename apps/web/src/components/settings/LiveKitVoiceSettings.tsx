import {
  AuthSettingsWriteScope,
  isSecretReference,
  LiveKitProjectUrl,
  type EnvironmentId,
  type SecretReference,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentScope } from "../../state/session";
import { useVoiceConversation } from "../../speech/voiceConversation";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Switch } from "../ui/switch";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { SettingsRow } from "./settingsLayout";

const validProjectUrl = Schema.is(LiveKitProjectUrl);

function isSavedSecret(value: string | SecretReference): boolean {
  return isSecretReference(value) || value !== "";
}

export function LiveKitVoiceSettings({
  environmentId,
  supported,
  runtimeSupported = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly supported: boolean;
  readonly runtimeSupported?: boolean;
}) {
  const config = useEnvironmentSettings(environmentId, (settings) => settings.liveKitVoice);
  const update = useUpdateEnvironmentSettings(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const writable = supported && canWrite;
  const sources = useSecretSources(environmentId);
  const snapshot = useVoiceConversation();
  const [invalidUrl, setInvalidUrl] = useState<string | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState<string | SecretReference>(
    isSecretReference(config.apiKey) ? config.apiKey : "",
  );
  const [apiSecretDraft, setApiSecretDraft] = useState<string | SecretReference>(
    isSecretReference(config.apiSecret) ? config.apiSecret : "",
  );

  const projectUrlIsRef = isSecretReference(config.projectUrl);
  const projectUrlSaved = isSavedSecret(config.projectUrl);
  const apiKeySaved = isSavedSecret(config.apiKey);
  const apiSecretSaved = isSavedSecret(config.apiSecret);
  const hasAnyConfig = Boolean(projectUrlSaved || apiKeySaved || apiSecretSaved);
  const configured = Boolean(projectUrlSaved && apiKeySaved && apiSecretSaved);
  const liveKitActive =
    snapshot?.environmentId === environmentId && snapshot.realtimeTransport === "livekit";
  const liveKitConnected = liveKitActive && snapshot.phase === "live";
  const liveKitConnecting = liveKitActive && snapshot.phase === "connecting";
  const liveKitError =
    snapshot?.environmentId === environmentId && snapshot.realtimeTransport === "livekit"
      ? snapshot.error
      : null;

  const connectionStatus = !runtimeSupported
    ? "Runtime not ready"
    : liveKitError
      ? "Error"
      : liveKitConnected
        ? "Connected"
        : liveKitConnecting
          ? "Connecting"
          : config.enabled && configured
            ? "Ready"
            : "Idle";

  const statusDetail = !supported
    ? "Relaunch T3 Dev to load the settings server before saving."
    : !runtimeSupported
      ? "Relaunch T3 Dev to load the LiveKit Realtime runtime."
      : liveKitError
        ? liveKitError.message
        : liveKitConnected
          ? "Realtime voice is routed through LiveKit on this environment."
          : config.enabled && configured
            ? "LiveKit + ElevenLabs is the default Realtime voice path. Start Realtime in any chat to connect."
            : config.enabled && hasAnyConfig
              ? "LiveKit is selected, but required settings are missing. Direct fallback is disabled."
              : config.enabled
                ? "Add your project URL, API key, and API secret to route Realtime voice through LiveKit by default."
                : configured
                  ? "LiveKit routing is off. Turn it back on to make LiveKit + ElevenLabs the default instead of direct ElevenLabs."
                  : "LiveKit routing is off. Add credentials and turn it on to route Realtime voice through LiveKit.";

  return (
    <div id="livekit-voice-section">
      <SettingsRow
        title="LiveKit Realtime"
        description="Default Realtime voice transport once configured. Routes voice audio through your hosted LiveKit Cloud project with ElevenLabs; turn off to use direct ElevenLabs instead."
        control={
          <div className="flex flex-col items-end gap-2 text-right text-sm">
            <Switch
              aria-label="Use LiveKit Realtime"
              checked={config.enabled}
              disabled={!writable}
              onCheckedChange={(enabled) => update({ liveKitVoice: { enabled } })}
            />
            <div>
              <p>Configuration · {configured ? "Configured" : "Not configured"}</p>
              <p>Connection · {connectionStatus}</p>
              <p className="text-muted-foreground">{statusDetail}</p>
            </div>
          </div>
        }
      />
      <SettingsRow
        title="LiveKit project URL"
        description="Use the secure WebSocket URL shown in the LiveKit Cloud project, or link a secret reference."
        control={
          projectUrlIsRef ? (
            <div className="flex min-w-0 max-w-80 items-start gap-1.5">
              <SecretSourceInput
                aria-label="LiveKit project URL"
                size="sm"
                value={config.projectUrl}
                sources={sources}
                configured={false}
                disabled={!writable}
                onCommit={(next) => {
                  const projectUrl = next.trim().replace(/\/$/, "");
                  if (projectUrl !== "" && !validProjectUrl(projectUrl)) {
                    setInvalidUrl(next);
                    return;
                  }
                  setInvalidUrl(null);
                  update({ liveKitVoice: { projectUrl } });
                }}
                onSecretChange={(secret) => {
                  setInvalidUrl(null);
                  update({ liveKitVoice: { projectUrl: secret ?? "" } });
                }}
              />
              <Button
                type="button"
                size="xs"
                variant="ghost-destructive"
                aria-label="Remove LiveKit project URL"
                disabled={!writable}
                onClick={() => {
                  setInvalidUrl(null);
                  update({ liveKitVoice: { projectUrl: "" } });
                }}
              >
                Remove
              </Button>
            </div>
          ) : (
            <div>
              <DraftInput
                size="sm"
                aria-label="LiveKit project URL"
                aria-invalid={invalidUrl !== null}
                value={
                  invalidUrl ?? (typeof config.projectUrl === "string" ? config.projectUrl : "")
                }
                placeholder="wss://project.livekit.cloud"
                spellCheck={false}
                disabled={!writable}
                onCommit={(value) => {
                  const projectUrl = value.trim().replace(/\/$/, "");
                  if (projectUrl !== "" && !validProjectUrl(projectUrl)) {
                    setInvalidUrl(value);
                    return;
                  }
                  setInvalidUrl(null);
                  if (projectUrl !== config.projectUrl) update({ liveKitVoice: { projectUrl } });
                }}
              />
              {invalidUrl !== null ? (
                <p className="text-2xs text-destructive">
                  Enter a LiveKit Cloud URL such as wss://project.livekit.cloud.
                </p>
              ) : null}
            </div>
          )
        }
      />
      {(
        [
          {
            field: "apiKey" as const,
            label: "LiveKit API key",
            saved: apiKeySaved,
            draft: apiKeyDraft,
            setDraft: setApiKeyDraft,
          },
          {
            field: "apiSecret" as const,
            label: "LiveKit API secret",
            saved: apiSecretSaved,
            draft: apiSecretDraft,
            setDraft: setApiSecretDraft,
          },
        ] as const
      ).map(({ field, label, saved, draft, setDraft }) => {
        const storedValue = config[field];
        const isRef = isSecretReference(storedValue);
        return (
          <SettingsRow
            key={field}
            title={label}
            description="Saved on this environment and never shown again, or linked to a secret source in Settings → Secrets."
            control={
              <div className="flex min-w-0 max-w-80 items-start gap-1.5">
                <SecretSourceInput
                  aria-label={label}
                  size="sm"
                  value={isRef ? storedValue : draft}
                  sources={sources}
                  configured={saved && !isRef}
                  disabled={!writable}
                  onCommit={(next) => {
                    setDraft("");
                    if (next.trim()) update({ liveKitVoice: { [field]: next.trim() } });
                  }}
                  onSecretChange={(secret) => {
                    setDraft(secret ?? "");
                    update({ liveKitVoice: { [field]: secret ?? "" } });
                  }}
                />
                {saved ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-destructive"
                    aria-label={`Remove ${label}`}
                    disabled={!writable}
                    onClick={() => {
                      setDraft("");
                      update({ liveKitVoice: { [field]: "" } });
                    }}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
            }
          />
        );
      })}
    </div>
  );
}
