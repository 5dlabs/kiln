import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, type OpenClawDecisionCatalog } from "@t3tools/contracts";
import { useState } from "react";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SettingsRow, SettingsSection } from "./settingsLayout";

export function OpenClawDecisionSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const canRead = useAtomValue(
    serverEnvironment.readOpenClawDecision.permissionAtom(environmentId),
  );
  const read = useAtomCommand(serverEnvironment.readOpenClawDecision, {
    reportDefect: false,
    reportFailure: false,
  });
  const [profile, setProfile] = useState("");
  const [catalog, setCatalog] = useState<OpenClawDecisionCatalog>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true);
    setError(false);
    setCatalog(undefined);
    try {
      const result = await read({ environmentId, input: { profile } });
      if (result._tag === "Success") setCatalog(result.value);
      else setError(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsSection title="Decision catalog (read-only)">
      <SettingsRow
        title="OpenClaw gateway profile"
        description="Read the selected environment's gateway, independently of the ACP wrapper. No provider requests, evaluation or configuration changes. These are non-chat models (chat: false), not chat picker choices."
      >
        <div className="flex items-center gap-2">
          <Input
            aria-label="Decision gateway profile"
            placeholder="e.g. t3-subscription"
            value={profile}
            disabled={busy || !canRead}
            onChange={(event) => {
              setProfile(event.currentTarget.value);
              setCatalog(undefined);
              setError(false);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !canRead || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)}
            onClick={() => void load()}
          >
            {busy ? "Reading…" : "Read catalog"}
          </Button>
        </div>
        {!canRead ? (
          <p className="text-xs text-muted-foreground">
            Provider management permission is required to read gateway profiles.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            Could not read the Decision catalog. Check the OpenClaw CLI, profile, gateway connection
            and operator authentication on this environment. The gateway may also be incompatible.
          </p>
        ) : null}
      </SettingsRow>
      {catalog ? (
        <>
          <SettingsRow
            title="Configured decisionModel"
            description="Gateway global default (agents.defaults.decisionModel). Individual agents may override or disable it."
            status={catalog.decisionModel ?? "Not configured (decisions off)"}
          />
          {catalog.decisionModels.length === 0 ? (
            <SettingsRow
              title="No Decision models published"
              description="The gateway returned an empty Decision catalog. Check plugin configuration separately; this panel never probes providers."
            />
          ) : (
            catalog.decisionModels.map((model) => (
              <SettingsRow
                key={`${model.provider}/${model.id}`}
                title={model.name}
                description={`${model.provider}/${model.id}`}
                status={
                  catalog.decisionModel === `${model.provider}/${model.id}`
                    ? "Configured default"
                    : "Decision · non-chat"
                }
              />
            ))
          )}
        </>
      ) : null}
    </SettingsSection>
  );
}
