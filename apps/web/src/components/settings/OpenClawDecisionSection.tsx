import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  OPENCLAW_DECISION_PROFILE_PATTERN,
  type EnvironmentId,
  type OpenClawDecisionApplyState,
  type OpenClawDecisionCatalog,
  type OpenClawDecisionErrorReason,
  type OpenClawDecisionWriteBlockedReason,
} from "@t3tools/contracts";
import { useRef, useState } from "react";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const UNSET_DECISION_MODEL = "__unset__";

function formatDecisionModelId(model: { readonly provider: string; readonly id: string }): string {
  return `${model.provider}/${model.id}`;
}

function messageForErrorReason(
  reason: OpenClawDecisionErrorReason,
  mode: "read" | "write",
): string {
  switch (reason) {
    case "unauthorized":
      return mode === "read"
        ? "Not authorized to read this OpenClaw gateway profile. Check T3 provider permissions and gateway operator authentication."
        : "Not authorized to update this OpenClaw gateway profile. Check T3 provider permissions and gateway operator write access.";
    case "wrong-profile":
      return "The selected OpenClaw gateway profile does not match the loaded snapshot. Reload the intended profile before saving.";
    case "stale-config":
      return "This gateway profile changed outside T3 since it was loaded. Reload the profile to review the latest configuration before saving.";
    case "stale-catalog":
      return "The gateway's published Decision catalog changed since it was loaded. Reload the profile before saving.";
    case "invalid-model":
      return "Selected model is not in this gateway profile's published Decision catalog. Choose an exact published Decision model or clear the default.";
    case "unsupported-runtime":
      return "This OpenClaw gateway runtime does not support safe Decision model updates (requires a valid config, config hash checks, and config.patch).";
    case "restart-policy":
      return "This gateway profile uses gateway.reload.mode=restart. T3 will not silently restart the gateway; update the profile directly or adjust its reload policy first.";
    case "post-save-unverified":
      return "The gateway accepted the save request, but readback could not confirm the updated Decision model. Reload the profile to verify its current state.";
    case "save-failed":
      return "Could not save the Decision model to the OpenClaw gateway. Reload the profile to verify its current state before retrying.";
    case "invalid-response":
      return mode === "read"
        ? "The OpenClaw gateway returned an unsupported Decision catalog or configuration."
        : "The OpenClaw gateway returned an unexpected response while saving. Reload the profile to check its current state.";
    case "unavailable":
      return "Could not reach the OpenClaw gateway. Check the OpenClaw CLI, profile, gateway connection, and operator authentication on this environment.";
  }
}

function isKnownErrorReason(value: unknown): value is OpenClawDecisionErrorReason {
  return (
    value === "unavailable" ||
    value === "invalid-response" ||
    value === "unauthorized" ||
    value === "wrong-profile" ||
    value === "stale-config" ||
    value === "stale-catalog" ||
    value === "invalid-model" ||
    value === "unsupported-runtime" ||
    value === "restart-policy" ||
    value === "save-failed" ||
    value === "post-save-unverified"
  );
}

/**
 * Derive a static, secret-free UI message from an RPC failure.
 * Never surfaces raw error messages or stderr strings.
 */
function safeFailureMessage(error: unknown, mode: "read" | "write"): string {
  if (typeof error === "object" && error !== null) {
    const record = error as { readonly _tag?: unknown; readonly reason?: unknown };
    if (record._tag === "EnvironmentAuthorizationError" || record._tag === "RpcPermissionError") {
      return mode === "read"
        ? "Provider management permission is required to read OpenClaw gateway profiles."
        : "Provider management permission is required to update OpenClaw gateway profiles.";
    }
    if (record._tag === "OpenClawDecisionError" && isKnownErrorReason(record.reason)) {
      return messageForErrorReason(record.reason, mode);
    }
  }
  return mode === "read"
    ? "Could not read the Decision catalog. Check the OpenClaw CLI, profile, gateway connection, and operator authentication on this environment."
    : "Could not save the Decision model to the OpenClaw gateway. Reload the profile to verify its current state before retrying.";
}

function writeBlockedMessage(
  reason: OpenClawDecisionWriteBlockedReason | null,
  readOnly: boolean,
  canWrite: boolean,
): string | null {
  if (!canWrite) {
    return "Provider management permission is required to save changes to gateway profiles.";
  }
  if (readOnly || reason === "managed-policy") {
    return "Saving is locked by your organization's managed policy for this environment.";
  }
  if (reason === "restart-policy") {
    return "Saving is disabled because this profile sets gateway.reload.mode=restart. T3 will not silently restart the gateway.";
  }
  if (reason === "unsupported-runtime") {
    return "Saving is unavailable for this gateway profile (requires a valid config, config hash concurrency support, and Decision catalog support).";
  }
  return null;
}

export function OpenClawDecisionSection({
  environmentId,
  readOnly = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly readOnly?: boolean;
}) {
  const canRead = useAtomValue(
    serverEnvironment.readOpenClawDecision.permissionAtom(environmentId),
  );
  const canWrite = useAtomValue(
    serverEnvironment.writeOpenClawDecision.permissionAtom(environmentId),
  );
  const read = useAtomCommand(serverEnvironment.readOpenClawDecision, {
    reportDefect: false,
    reportFailure: false,
  });
  const write = useAtomCommand(serverEnvironment.writeOpenClawDecision, {
    reportDefect: false,
    reportFailure: false,
  });

  const [profile, setProfile] = useState("");
  const [catalog, setCatalog] = useState<OpenClawDecisionCatalog>();
  const [draftDecisionModel, setDraftDecisionModel] = useState<string | null>(null);
  const [readError, setReadError] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const [saveApplyState, setSaveApplyState] = useState<OpenClawDecisionApplyState>();
  const [busyMode, setBusyMode] = useState<"read" | "write" | null>(null);
  const requestEpochRef = useRef(0);

  const busy = busyMode !== null;
  const profileValid = OPENCLAW_DECISION_PROFILE_PATTERN.test(profile);
  const loadedForProfile =
    catalog !== undefined && catalog.profile === profile ? catalog : undefined;

  const publishedIds = new Set(
    (loadedForProfile?.decisionModels ?? []).map((model) => formatDecisionModelId(model)),
  );
  const currentNotInCatalog =
    loadedForProfile?.decisionModel !== null &&
    loadedForProfile?.decisionModel !== undefined &&
    !publishedIds.has(loadedForProfile.decisionModel);
  const draftIsValidSelection = draftDecisionModel === null || publishedIds.has(draftDecisionModel);
  const isDirty =
    loadedForProfile !== undefined && draftDecisionModel !== loadedForProfile.decisionModel;

  const blockedMessage = loadedForProfile
    ? writeBlockedMessage(loadedForProfile.writeBlockedReason, readOnly, canWrite)
    : null;
  const canEdit =
    loadedForProfile !== undefined &&
    loadedForProfile.writable &&
    loadedForProfile.configHash !== null &&
    !readOnly &&
    canWrite;
  const canSave = canEdit && !busy && isDirty && draftIsValidSelection;

  async function load() {
    if (!profileValid) return;
    const requestedProfile = profile;
    const epoch = ++requestEpochRef.current;
    setBusyMode("read");
    setReadError(undefined);
    setSaveError(undefined);
    setSaveApplyState(undefined);
    setCatalog(undefined);
    try {
      const result = await read({ environmentId, input: { profile: requestedProfile } });
      if (requestEpochRef.current !== epoch) return;
      if (result._tag === "Success") {
        if (result.value.profile !== requestedProfile) {
          setReadError(messageForErrorReason("wrong-profile", "read"));
          return;
        }
        setCatalog(result.value);
        setDraftDecisionModel(result.value.decisionModel);
      } else {
        setReadError(safeFailureMessage(squashAtomCommandFailure(result), "read"));
      }
    } catch (error) {
      if (requestEpochRef.current !== epoch) return;
      setReadError(safeFailureMessage(error, "read"));
    } finally {
      if (requestEpochRef.current === epoch) {
        setBusyMode(null);
      }
    }
  }

  async function save() {
    if (!loadedForProfile || !canSave || loadedForProfile.configHash === null) return;
    const epoch = ++requestEpochRef.current;
    setBusyMode("write");
    setSaveError(undefined);
    setSaveApplyState(undefined);
    try {
      const result = await write({
        environmentId,
        input: {
          profile: loadedForProfile.profile,
          expectedProfile: profile,
          decisionModel: draftDecisionModel,
          baseHash: loadedForProfile.configHash,
          catalogFingerprint: loadedForProfile.catalogFingerprint,
          profileFingerprint: loadedForProfile.profileFingerprint,
        },
      });
      if (requestEpochRef.current !== epoch) return;
      if (result._tag === "Success") {
        setCatalog(result.value.catalog);
        setDraftDecisionModel(result.value.catalog.decisionModel);
        setSaveApplyState(result.value.applyState);
      } else {
        setSaveError(safeFailureMessage(squashAtomCommandFailure(result), "write"));
      }
    } catch (error) {
      if (requestEpochRef.current !== epoch) return;
      setSaveError(safeFailureMessage(error, "write"));
    } finally {
      if (requestEpochRef.current === epoch) {
        setBusyMode(null);
      }
    }
  }

  const selectValue = draftDecisionModel ?? UNSET_DECISION_MODEL;
  const selectLabel =
    draftDecisionModel === null
      ? "Not configured (decisions off)"
      : (() => {
          const matched = loadedForProfile?.decisionModels.find(
            (model) => formatDecisionModelId(model) === draftDecisionModel,
          );
          return matched
            ? `${matched.name} (${draftDecisionModel})`
            : `${draftDecisionModel} (not in published Decision catalog)`;
        })();

  return (
    <SettingsSection title="Decision model (OpenClaw only)">
      <SettingsRow
        title="OpenClaw gateway profile"
        description="Inspect or update agents.defaults.decisionModel for an OpenClaw profile. OpenClaw-only non-chat (chat: false) models; Lens-Rig chat never uses them. Never probes providers or restarts the gateway."
      >
        <div className="flex items-center gap-2">
          <Input
            aria-label="Decision gateway profile"
            placeholder="e.g. t3-subscription"
            value={profile}
            disabled={busy || !canRead}
            onChange={(event) => {
              requestEpochRef.current += 1;
              setProfile(event.currentTarget.value);
              setCatalog(undefined);
              setDraftDecisionModel(null);
              setReadError(undefined);
              setSaveError(undefined);
              setSaveApplyState(undefined);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !canRead || !profileValid}
            onClick={() => void load()}
          >
            {busyMode === "read"
              ? "Reading…"
              : loadedForProfile
                ? "Reload profile"
                : "Read catalog"}
          </Button>
        </div>
        {!canRead ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Provider management permission is required to read gateway profiles.
          </p>
        ) : null}
        {readError ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {readError}
          </p>
        ) : null}
      </SettingsRow>

      {loadedForProfile ? (
        <>
          <SettingsRow
            title="Configured decisionModel"
            description={`Gateway global default (agents.defaults.decisionModel) for profile "${loadedForProfile.profile}". Saving updates only this key; all other gateway settings and per-agent overrides are preserved.`}
            status={
              loadedForProfile.pendingRestart
                ? `${loadedForProfile.decisionModel ?? "Not configured (decisions off)"} · Restart/reload required`
                : (loadedForProfile.decisionModel ?? "Not configured (decisions off)")
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-64 flex-1">
                <Select
                  value={selectValue}
                  disabled={!canEdit || busy}
                  onValueChange={(value) => {
                    if (typeof value !== "string") return;
                    setSaveError(undefined);
                    setSaveApplyState(undefined);
                    setDraftDecisionModel(value === UNSET_DECISION_MODEL ? null : value);
                  }}
                >
                  <SelectTrigger aria-label="Decision model selection" size="sm">
                    <SelectValue>{selectLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={UNSET_DECISION_MODEL}>
                      Not configured (decisions off)
                    </SelectItem>
                    {currentNotInCatalog && loadedForProfile.decisionModel ? (
                      <SelectItem value={loadedForProfile.decisionModel} disabled>
                        {`${loadedForProfile.decisionModel} (current: not in published Decision catalog)`}
                      </SelectItem>
                    ) : null}
                    {loadedForProfile.decisionModels.map((model) => {
                      const modelId = formatDecisionModelId(model);
                      return (
                        <SelectItem key={modelId} value={modelId}>
                          {`${model.name} (${modelId})`}
                        </SelectItem>
                      );
                    })}
                  </SelectPopup>
                </Select>
              </div>
              <Button size="sm" disabled={!canSave} onClick={() => void save()}>
                {busyMode === "write" ? "Saving…" : "Save decision model"}
              </Button>
            </div>

            {blockedMessage ? (
              <p className="mt-2 text-xs text-muted-foreground">{blockedMessage}</p>
            ) : null}

            {loadedForProfile.pendingRestart && saveApplyState !== "saved-restart-required" ? (
              <p role="status" className="mt-2 text-xs text-warning-foreground">
                This profile has persisted configuration changes awaiting a manual gateway restart
                or reload before taking effect.
              </p>
            ) : null}

            {loadedForProfile.reloadMode === "off" &&
            !loadedForProfile.pendingRestart &&
            canEdit &&
            saveApplyState === undefined ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Automatic reload is disabled (gateway.reload.mode=off). Saving persists the change
                without restarting the gateway; a manual restart or reload will be required for it
                to take effect.
              </p>
            ) : null}

            {saveApplyState === "applied" ? (
              <p role="status" className="mt-2 text-xs text-success-foreground">
                Saved to profile {loadedForProfile.profile} and confirmed active on the gateway.
              </p>
            ) : null}

            {saveApplyState === "saved-restart-required" ? (
              <p role="status" className="mt-2 text-xs text-warning-foreground">
                Saved to profile {loadedForProfile.profile}, but a manual gateway restart or reload
                is required before this change takes effect. T3 did not restart the gateway.
              </p>
            ) : null}

            {saveApplyState === "saved-unverified-apply" ? (
              <p role="status" className="mt-2 text-xs text-warning-foreground">
                Saved to profile {loadedForProfile.profile} and verified on readback. This gateway
                did not report live reload confirmation; check gateway status before assuming it is
                active.
              </p>
            ) : null}

            {saveError ? (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {saveError}
              </p>
            ) : null}
          </SettingsRow>

          {loadedForProfile.decisionModels.length === 0 ? (
            <SettingsRow
              title="No Decision models published"
              description="The gateway returned an empty Decision catalog. Check plugin configuration separately; this panel never probes providers."
            />
          ) : (
            loadedForProfile.decisionModels.map((model) => {
              const modelId = formatDecisionModelId(model);
              return (
                <SettingsRow
                  key={modelId}
                  title={model.name}
                  description={modelId}
                  status={
                    loadedForProfile.decisionModel === modelId
                      ? "Configured default"
                      : "Decision · non-chat"
                  }
                />
              );
            })
          )}
        </>
      ) : null}
    </SettingsSection>
  );
}
