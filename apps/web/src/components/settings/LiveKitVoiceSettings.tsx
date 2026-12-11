import {
  AuthSettingsWriteScope,
  GEMINI_LIVE_VOICES,
  isSecretReference,
  isValidGeminiLiveApiKey,
  isValidGeminiLiveVoice,
  LiveKitProjectUrl,
  type EnvironmentId,
  type GeminiLiveVoiceSetting,
  type SecretReference,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentScope } from "../../state/session";
import { setRealtimeVoiceGeminiVoice, useVoiceConversation } from "../../speech/voiceConversation";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { SettingsRow } from "./settingsLayout";

const DEFAULT_GEMINI_VOICE_VALUE = "__default__";

const validProjectUrl = Schema.is(LiveKitProjectUrl);

function isSavedSecret(value: string | SecretReference): boolean {
  return isSecretReference(value) || value !== "";
}

export function LiveKitVoiceSettings({
  environmentId,
  supported,
  runtimeSupported = false,
  namedTalkSupported = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly supported: boolean;
  readonly runtimeSupported?: boolean;
  readonly namedTalkSupported?: boolean;
}) {
  const config = useEnvironmentSettings(environmentId, (settings) => settings.liveKitVoice);
  const update = useUpdateEnvironmentSettings(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const writable = supported && canWrite;
  const sources = useSecretSources(environmentId);
  const snapshot = useVoiceConversation();
  const [invalidUrl, setInvalidUrl] = useState<string | null>(null);
  const [invalidGeminiKey, setInvalidGeminiKey] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState<string | SecretReference>(
    isSecretReference(config.apiKey) ? config.apiKey : "",
  );
  const [apiSecretDraft, setApiSecretDraft] = useState<string | SecretReference>(
    isSecretReference(config.apiSecret) ? config.apiSecret : "",
  );
  const [geminiApiKeyDraft, setGeminiApiKeyDraft] = useState<string | SecretReference>(
    isSecretReference(config.geminiApiKey) ? config.geminiApiKey : "",
  );

  const projectUrlIsRef = isSecretReference(config.projectUrl);
  const projectUrlSaved = isSavedSecret(config.projectUrl);
  const apiKeySaved = isSavedSecret(config.apiKey);
  const apiSecretSaved = isSavedSecret(config.apiSecret);
  const geminiApiKeyIsRef = isSecretReference(config.geminiApiKey);
  const geminiApiKeySaved = isSavedSecret(config.geminiApiKey);
  const hasAnyConfig = Boolean(projectUrlSaved || apiKeySaved || apiSecretSaved);
  const liveKitCredsConfigured = Boolean(projectUrlSaved && apiKeySaved && apiSecretSaved);
  const configured = Boolean(liveKitCredsConfigured && (!namedTalkSupported || geminiApiKeySaved));
  const liveKitActive =
    snapshot?.environmentId === environmentId && snapshot.realtimeTransport === "livekit";
  const liveKitConnected = liveKitActive && snapshot.phase === "live";
  const liveKitConnecting = liveKitActive && snapshot.phase === "connecting";
  const liveKitError =
    snapshot?.environmentId === environmentId && snapshot.realtimeTransport === "livekit"
      ? snapshot.error
      : null;
  const namedGeminiConnected =
    liveKitConnected &&
    snapshot?.realtimeDiagnostic?.namedAgent === true &&
    snapshot?.realtimeDiagnostic?.namedSpeechMode === "gemini-live";

  const connectionStatus = !runtimeSupported
    ? "Runtime not ready"
    : liveKitError
      ? "Error"
      : namedGeminiConnected
        ? "Connected (Gemini Live)"
        : liveKitConnected
          ? "Connected"
          : liveKitConnecting
            ? "Connecting"
            : config.enabled && configured
              ? "Ready"
              : "Idle";

  const statusDetail = !supported
    ? "Relaunch Kilne to load the settings server before saving."
    : !runtimeSupported
      ? "Relaunch Kilne to load the LiveKit Realtime runtime."
      : liveKitError
        ? liveKitError.message
        : namedGeminiConnected
          ? "Connected to Gemini Live over LiveKit."
          : liveKitConnected
            ? "Realtime voice is routed through LiveKit on this environment."
            : namedTalkSupported && config.enabled && liveKitCredsConfigured && !geminiApiKeySaved
              ? "LiveKit Realtime with Gemini Live requires a Gemini Live API key below."
              : namedTalkSupported && config.enabled && configured
                ? "LiveKit Realtime (Gemini Live) is ready on this environment."
                : config.enabled && configured
                  ? "LiveKit Realtime is ready. Start a conversation to connect."
                  : config.enabled && hasAnyConfig
                    ? "LiveKit Realtime is on, but required settings are missing."
                    : config.enabled
                      ? "Add your LiveKit project URL, API key, and API secret to connect."
                      : configured
                        ? "LiveKit Realtime is off. Turn it back on to route voice through LiveKit."
                        : "LiveKit Realtime is off. Add credentials and turn it on to enable realtime voice.";

  const geminiKeyDescription = geminiApiKeyIsRef
    ? "Linked to a secret source in Settings → Secrets. Remove or switch to Value to store directly in Kilne secure storage."
    : geminiApiKeySaved
      ? "Saved in Kilne secure storage on this environment and never shown again. Enter a new key to rotate, or remove it."
      : "Required for Gemini Live voice. Stored securely on this environment and never shown again, or linked to a secret source in Settings → Secrets.";

  return (
    <div
      id="livekit-voice-section"
      className="divide-y divide-border/50 [&>[data-slot=settings-row]]:rounded-none"
    >
      <SettingsRow
        title="LiveKit Realtime"
        description="Routes realtime voice through your LiveKit Cloud project using Gemini Live."
        status={
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-medium text-foreground/80">
              <span>Configuration · {configured ? "Configured" : "Not configured"}</span>
              <span>Connection · {connectionStatus}</span>
            </div>
            <p>{statusDetail}</p>
          </div>
        }
        control={
          <Switch
            aria-label="Use LiveKit Realtime"
            checked={config.enabled}
            disabled={!writable}
            onCheckedChange={(enabled) => {
              if (!writable) return;
              update({ liveKitVoice: { enabled } });
            }}
          />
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
                  if (!writable) return;
                  const projectUrl = next.trim().replace(/\/$/, "");
                  if (projectUrl !== "" && !validProjectUrl(projectUrl)) {
                    setInvalidUrl(next);
                    return;
                  }
                  setInvalidUrl(null);
                  update({ liveKitVoice: { projectUrl } });
                }}
                onSecretChange={(secret) => {
                  if (!writable) return;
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
                  if (!writable) return;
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
                  if (!writable) return;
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
                    if (!writable) return;
                    if (next.trim()) update({ liveKitVoice: { [field]: next.trim() } });
                  }}
                  onSecretChange={(secret) => {
                    setDraft(secret ?? "");
                    if (!writable) return;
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
                      if (!writable) return;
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
      <SettingsRow
        title="Gemini Live API key"
        description={geminiKeyDescription}
        control={
          <div className="flex min-w-0 max-w-80 flex-col gap-1">
            <div className="flex min-w-0 items-start gap-1.5">
              <SecretSourceInput
                aria-label="Gemini Live API key"
                aria-invalid={invalidGeminiKey}
                size="sm"
                value={geminiApiKeyIsRef ? config.geminiApiKey : geminiApiKeyDraft}
                sources={sources}
                configured={geminiApiKeySaved && !geminiApiKeyIsRef}
                disabled={!writable}
                onCommit={(next) => {
                  setGeminiApiKeyDraft("");
                  if (!writable) return;
                  const trimmed = next.trim();
                  if (!trimmed) {
                    setInvalidGeminiKey(false);
                    return;
                  }
                  if (!isValidGeminiLiveApiKey(trimmed)) {
                    setInvalidGeminiKey(true);
                    return;
                  }
                  setInvalidGeminiKey(false);
                  update({ liveKitVoice: { geminiApiKey: trimmed } });
                }}
                onSecretChange={(secret) => {
                  setInvalidGeminiKey(false);
                  setGeminiApiKeyDraft(secret ?? "");
                  if (!writable) return;
                  update({ liveKitVoice: { geminiApiKey: secret ?? "" } });
                }}
              />
              {geminiApiKeySaved ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost-destructive"
                  aria-label="Remove Gemini Live API key"
                  disabled={!writable}
                  onClick={() => {
                    setInvalidGeminiKey(false);
                    setGeminiApiKeyDraft("");
                    if (!writable) return;
                    update({ liveKitVoice: { geminiApiKey: "" } });
                  }}
                >
                  Remove
                </Button>
              ) : null}
            </div>
            {invalidGeminiKey ? (
              <p className="text-2xs text-destructive">
                Enter a valid Gemini Live API key (AIza… or AQ.…), or link a secret source.
              </p>
            ) : null}
          </div>
        }
      />
      <SettingsRow
        title="Gemini Live voice"
        description="Voice used by Gemini Live for Kilne speech. Changes apply live on the next reply without reconnecting."
        control={
          <Select
            value={config.geminiVoice || DEFAULT_GEMINI_VOICE_VALUE}
            disabled={!writable}
            onValueChange={(value) => {
              if (!writable || value === null) return;
              const nextVoice: GeminiLiveVoiceSetting =
                value === DEFAULT_GEMINI_VOICE_VALUE
                  ? ""
                  : isValidGeminiLiveVoice(value)
                    ? value
                    : "";
              setRealtimeVoiceGeminiVoice(nextVoice);
              update({ liveKitVoice: { geminiVoice: nextVoice } });
            }}
          >
            <SelectTrigger size="sm" aria-label="Gemini Live voice" className="max-w-56">
              <SelectValue>
                {config.geminiVoice
                  ? (() => {
                      const entry = GEMINI_LIVE_VOICES.find(
                        (voice) => voice.name === config.geminiVoice,
                      );
                      return entry ? `${entry.name} · ${entry.style}` : config.geminiVoice;
                    })()
                  : "Default (Puck)"}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value={DEFAULT_GEMINI_VOICE_VALUE}>Default (Puck)</SelectItem>
              {GEMINI_LIVE_VOICES.map((voice) => (
                <SelectItem key={voice.name} value={voice.name}>
                  {voice.name} · {voice.style}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
    </div>
  );
}
