# Research: how a provider adapter is added (T3 Code fork)

All paths relative to `/Users/edge/t3code`. Read-only code survey; no git history used.

## 1. Where adapters live, and the interface

- Adapter contract: `packages/provider-core/src/server/ProviderAdapter.ts`
  - `ProviderAdapterV2` Effect `Context.Service` (L760): `instanceId`, `driver`, `getCapabilities()`, `planSelectionTransition()`, `openSession()` -> `ProviderAdapterV2SessionRuntime` (L659).
  - Session runtime required methods: `ensureThread`, `resumeThread`, `startTurn`, `steerTurn`, `interruptTurn`, `respondToRuntimeRequest`, `readThreadSnapshot`, `rollbackThread`, `forkThread`, plus `events` stream. Optional: `compactThread`, `applyModelSelection`, `stopSubagent`, `stopTask`, `hasPendingBackgroundWork`, `mcpApps`, `injectHistory`, `unloadThread`.
  - Emitted events, `ProviderAdapterV2Event` (L83): `app_thread.created`, `provider_session.updated`, `provider_thread.updated`, `provider_turn.updated`, `node.updated`, `subagent.updated`, `message.updated`, `turn_item.updated`, `steer.updated`, `background_work.updated`, `command_output.delta`, `prompt_suggestion.updated`, `runtime_request.updated`, `plan.updated`, `turn.terminal` (completed/interrupted/cancelled, or failed + `OrchestrationV2ProviderFailure`).
  - Errors: `ProviderAdapterV2Error` union (L481).
- Driver contract: `packages/provider-core/src/server/driver.ts` — `ProviderDriver<Config,R,UsageR>` (L111: `driverKind`, `metadata`, `configSchema`, `defaultConfig`, `create`) returning `ProviderInstance` (L40: `snapshot`, `orchestrationAdapter`, `textGeneration`, optional `auth`, `acpSessionManagement`, `refreshModels`).
- Host services for packages: `packages/provider-core/src/server/ProviderHost.ts` (paths, settings, credentials, attachments). Packages must not import `apps/server`.
- Registered drivers (`apps/server/src/provider/builtInDrivers.ts` L33): Codex, Claude, Cursor, Grok, Fx, OpenCode, Antigravity, Kiro, Pi, Muse, AcpRegistry. That is three more than AGENTS.md lists (fx, pi, muse) plus the generic `acpRegistry`.
  - In-server (not yet moved): `apps/server/src/provider/Drivers/{Codex,Claude,Antigravity}Driver.ts`, adapters in `apps/server/src/orchestration-v2/Adapters/`.
  - Packaged: `packages/provider-{cursor,grok,fx,opencode,kiro,pi,muse,acp-registry}`; shared: `provider-core`, `provider-acp`, `provider-testing`, `effect-acp`.
- "Replay (dev)" is not a driver. It is an `acpRegistry` local-command instance pointing at `apps/server/scripts/dev-replay-agent.ts`, seeded in `apps/server/src/provider/ProviderInstanceRegistryHydration.ts` (L102-118).

## 2. ACP support (extensive; reuse it)

- Protocol library: `packages/effect-acp` (`client.ts`, `agent.ts`, `protocol.ts`, `schema.ts`, generated v1 + v2 schemas, `_internal/stdio.ts`).
- Shared adapter: `packages/provider-acp/src/server/adapter.ts` — `makeAcpAdapterV2` (L1701), `AcpAdapterV2Flavor` (L298, the per-agent hook surface), `AcpAdapterV2Options` (L626), `AcpProviderCapabilitiesV2` baseline (L663), `ACP_PROTOCOL` (L142).
- Also `AcpSessionRuntime.ts` (spawn + JSON-RPC session, `AcpSpawnInput`), `clientPolicy.ts` (permission policy), `clientTerminals.ts`, `mcpOverAcpBridge.ts`, `sessionConfig.ts`, `runtimeModel.ts`, `elicitationForm.ts`, `nativeLogging.ts`, `stderr.ts`.
- ACP-speaking drivers: Kiro, Grok, Fx, Antigravity (`apps/server/src/provider/acp/Antigravity*.ts`), and the generic `acpRegistry` (`packages/provider-acp-registry`, with per-agent files `claudeAcp.ts`, `copilotAcp.ts`, `devinAcp.ts`, `droidAcp.ts`).
- Zero-code path: `acpRegistry` settings have `source: "local"` + `commandPath` + `commandArgs` (`packages/provider-acp-registry/src/settings.ts` L10-47). `prime-agent --mode acp` can run today as Settings -> Providers -> Add provider -> Local ACP command (`docs/user/providers-acp.md` L31-40).
- Hermes is already anticipated as an ACP agent: `packages/provider-acp/src/server/runtimeModel.ts` L1164 handles Hermes' `editor_<name>_<hash>` MCP server renaming. No OpenClaw/Prime/acpx references in server or provider code. Whether Hermes/OpenClaw are in the ACP Registry: unverified.
- Policy (`docs/internals/adding-a-provider.md` L10-14): ACP agents start as Registry/local entries; a dedicated driver only for non-spec behavior, as a small flavor over the shared adapter. Never add agent-id checks to the generic registry adapter.

## 3. Checklist (reference: Kiro, an ACP flavor; newest batch per `model-manifest.json` `t3CodeRange >=0.0.46` is kiro/pi/muse/fx)

`ProviderDriverKind` is an open branded slug (`packages/contracts/src/providerInstance.ts` L17), not an enum, so no enum edit is needed.

New package `packages/provider-<name>/`:

- `package.json` (exports `./client`, `./settings`, `./server`, `./testing`), `tsconfig.json`
- `src/settings.ts` (`makeProviderSettingsSchema`, `makeBinaryPathSetting`, `enabled` default false)
- `src/client.ts` (`defineProviderClient`: label, plain-data icon, `environmentFields`, `badgeLabel`, `featured`)
- `src/server.ts`, `src/server/driver.ts`, `src/server/adapter.ts`, `src/server/acpSupport.ts` (spawn args, approval options, disposition), `src/server/status.ts` (version/auth/model probe, `supportedRuntimeModes`), `src/testing.ts`, `src/server/driver.test.ts`

Contracts:

- `packages/contracts/src/model.ts` L122 (kind const), L152 `DEFAULT_MODEL_BY_PROVIDER`, L204 `PROVIDER_DISPLAY_NAMES`
- `packages/contracts/src/settings.ts` L1610 `DEFAULT_DISABLED_PROVIDER_DRIVERS`

Server:

- `apps/server/src/provider/builtInDrivers.ts` (import, `BuiltInDriversEnv`, `BUILT_IN_DRIVERS`; usage list only if a usage reader exists)
- `apps/server/src/provider/providerStatusCache.ts` L38 (`BUILT_IN_DRIVER_ORDER`)
- `apps/server/src/provider/model-manifest.json` L87 (compat policy; bump `updatedAt`)
- `apps/server/src/policy/managedProviders.ts` L22/L49, `apps/server/src/settingsSecrets.ts` L20/L40 (client definition lists)
- `apps/server/package.json` (workspace dep + `record:<name>-replay` script)

Clients:

- `packages/client-runtime/src/providerClients.ts` L14/L56 and `packages/client-runtime/package.json` (web and mobile both read this registry; web re-export at `apps/web/src/components/settings/providerDriverMeta.ts`)
- `apps/web/src/components/settings/settingsSearch.ts` L779, L984 (search terms)
- `apps/mobile/scripts/sync-context-chip-icons.mjs` L103 -> `apps/mobile/src/lib/contextChipIcons.generated.ts` + PNG asset
- Model picker and settings form are data-driven from the client definition and server snapshot; no per-driver branch found (unverified beyond grep for "kiro").

Tests:

- `apps/server/src/provider/<Name>Provider.test.ts`
- `apps/server/src/orchestration-v2/Adapters/<Name>AdapterV2.test.ts` + `.testkit.ts`
- `apps/server/src/orchestration-v2/testkit/<Name>ReplayFixtures.integration.test.ts`, `ProviderReplayFixtures.ts`, `ReplayRuntimeInstructions.ts`, `fixtures/index.ts`, `fixtures/shared.ts`, per-scenario `fixtures/<scenario>/<name>_transcript.ndjson`
- `apps/server/scripts/record-<name>-acp-replay-fixture.ts`

Docs/release: `docs/user/providers-<name>.md`, `docs/user/install.md` (L203 table, L243), `docs/user/permission-modes.md`, `docs/user/managed-policy.md` L261, `docs/README.md` L32, `README.md` L28, `AGENTS.md` L3/L71, `scripts/release-smoke.ts` L40, root `package.json` L37.

Evals: `evals/` has no per-provider registration found (unverified).

## 4. Approvals, subagents, work groups

- ACP `session/request_permission` -> `flavor.permissionDisposition ?? acpPermissionDisposition` (`provider-acp/src/server/clientPolicy.ts` L192) gives `allow | ask | deny` (`adapter.ts` L6560-6605). `ask` calls `beginApprovalRequest`, which emits `node.updated` (kind `approval_request`, status `waiting`), `runtime_request.updated`, and `turn_item.updated` (type `approval_request`, `requestKind`, `options`) (`adapter.ts` L5650-5730).
- Contracts: `OrchestrationV2RuntimeRequest` (`packages/contracts/src/orchestrationV2.ts` L1231; `kind`, `status` pending/resolved/expired/cancelled, `responseCapability` live/message/not_resumable); `ProviderRequestKind`, `ProviderApprovalDecision` (accept/acceptForSession/acceptAlways/decline/cancel), `ProviderApprovalOption` (`packages/contracts/src/providerPolicy.ts` L49-77).
- Persisted event `runtime-request.updated` (L2023); client command `runtime-request.respond` (L3375) -> adapter `respondToRuntimeRequest`. Client pending state: `packages/client-runtime/src/state/threadRequests.ts`.
- Questions use the same request with kind `user_input` (`flavor.extractPermissionQuestion`, `extractElicitationForm`).
- Subagents: `OrchestrationV2Subagent` (L894; `origin` provider_native/app_owned, `nativeTaskRef`, `childThreadId`, status), event `subagent.updated` (L1998), command `subagent.stop` (L3319), capability block `OrchestrationV2SubagentCapabilities` (L350). ACP flavor hooks: `extractSubagentUpdate`, `extractSubagentSessionEvent`, `extractSubagentEndNotice`. Generic ACP baseline has subagents off.
- "Work groups" are a client rendering of turn items, not a contract type: `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`, `packages/client-runtime/src/work-log/`, mobile `thread-work-log.tsx`, `thread-subagent-group.tsx` (grouping rules unverified).

## 5. Config and credential discovery

- Per instance, in server settings `providerInstances`: `ProviderInstanceConfig` (`providerInstance.ts` L75) = `driver`, `displayName`, `accentColor`, `environment[]` (values or `SecretReference`), `enabled`, opaque `config` decoded by the driver's `configSchema`.
- Binary path: `makeBinaryPathSetting("<cli>")` (`packages/contracts/src/settings.ts` L619) + `expandHomePath`; env merged by `mergeProviderInstanceEnvironment`.
- API keys: declared as `environmentFields` on the client definition (Kiro: `KIRO_API_KEY`); stored credentials via `ProviderHost.credentials` / `apps/server/src/provider/ProviderCredentialStore.ts`.
- Install/auth detection is the driver's `status.ts` probe (Kiro: `--version`, `whoami`, `chat --list-models --format json`).
- No existing driver parses an agent's YAML/JSON5 config file. `yaml` is a catalog dep (`packages/shared`, `provider-cursor`); no `json5` dependency exists. Reading Hermes YAML / OpenClaw JSON5 would be new code and a new dep.

## 6. Constraints from docs/internals

`overview.md`, `providers.md`, `adding-a-provider.md`:

- Execution, credentials, and provider processes belong to the server environment; clients never substitute their own.
- Provider-specific behavior stays behind the adapter; orchestration and clients read capabilities, never the driver kind.
- Capabilities must be honest; a flag left on that fails at runtime is a bug. Offer only natively enforced permission modes (`supportedRuntimeModes`); unoffered modes run as Supervised.
- Pass native approval/question option IDs through unchanged; every request needs an honored decline.
- State is per instance, not per driver; strip ambient credentials the instance did not configure.
- Status checks must not open sessions that start MCP servers, run hooks, or launch logins.
- Inject the thread's T3 MCP server; a turn must survive it being unreachable.
- Updates only through the installer that provably owns the binary; otherwise manual.
- Events are durable; retained events must stay decodable, so schema changes affect stored history.
- A provider that cannot roll back its conversation must reject revert before touching files (ACP baseline instead restarts a fresh session).
- Tests: replay fixtures recorded from the real agent, covering `simple`, `multi_turn`, `queued_turn`, `turn_interrupt`, `message_steering`, `provider_thread_resume`, `tool_call_*`; each terminal path (completion, Stop, failure, process exit) needs its own replay.
- New providers are off by default.
