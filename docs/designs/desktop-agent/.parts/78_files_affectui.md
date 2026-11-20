### affectUI and connector screens

Written against these drafting baselines, none of which is a decision: Decision 90 Option C (affectUI for new surfaces only), Decision 91 Option B (Pro source in a private package), Decision 92 Option A (ToolHive objects through the operator's API), Decision 93 Option B (mockups from stand-ins now), Decision 94 Option A (state-driven orb). Paths are relative to the T3 fork root unless they start with `agent-operator/`. A path marked "unverified" does not exist yet and its neighbours were not checked.

#### `apps/web/components.json` (Modify)

- **Type / Scope**: shadcn CLI configuration. Exists; already lists the `@coss` and `@spell` registries.
- **Proposed Changes**: add an affectUI registry entry so MIT items can be added with the shadcn CLI. The registry URL shape and any authentication header for Pro items are unverified and must be taken from affectUI's installation docs. No Pro registry credential is written to this file.

#### `packages/affect-ui-pro/` (Create, in a separate private repository; name and location unverified)

- **Type / Scope**: private package holding Pro-licensed affectUI `.tsx` files (Decision 91 Option B).
- **Proposed Changes**: holds the Pro items used by the new screens (Integration Picker, Integration Settings, Permission Request, Agent Crew, Voice Orb and the Agent and Settings screen parts, if they are Pro). Files are ported once to pass the fork's React Compiler and lint rules. The fork depends on it by version; the fork's tree contains no Pro source.

#### `apps/web/package.json` (Modify)

- **Type / Scope**: web app dependencies.
- **Proposed Changes**: add the private affectUI package as a dependency. CI and local builds need a registry credential, supplied by environment and never committed.

#### `apps/web/src/components/affect/` (Create)

- **Type / Scope**: directory for MIT affectUI items and for our adapters.
- **Proposed Changes**: MIT items are added here by the shadcn CLI and edited where needed so every file compiles under React Compiler, uses no `useMemo` or `useCallback`, and carries no static inline styles. Adapters map affectUI colour variables to the fork's theme variables and route controls to `components/ui` primitives, so `shadcn/no-restyle` and the raw-control rule hold.

#### `apps/web/src/components/affect/VoiceOrb.tsx` (Create)

- **Type / Scope**: adapter for Voice Orb in voice mode.
- **Proposed Changes**: renders one fixed look per voice session phase (idle, listening, thinking, speaking) and transitions only on a phase change (Decision 94 Option A). Takes the phase as a prop; reads no audio level. Mounted beside `VoiceLiveTranscript.tsx`, which is unchanged.

#### `apps/web/src/index.css` (Modify)

- **Type / Scope**: global stylesheet; runtime theme variables.
- **Proposed Changes**: define the affectUI CSS variables in terms of the fork's existing theme variables under `@variant dark` and `@variant light`. Allowed by `web-ui.md` because runtime theme variables are one of the listed uses of global CSS.

#### `packages/contracts/src/connectors.ts` (Create)

- **Type / Scope**: wire contract for connectors.
- **Proposed Changes**: schemas `Connector`, `ConnectorAccount`, `ConnectorStatus`, `ConnectorToolPermission`, `ConnectorsSnapshot`, `ConnectorConnectStart`, its result, and a tagged `ConnectorError` with a "not available with this backend" case. New fields are optional where a stored value could exist.

#### `packages/contracts/src/rpc.ts` (Modify)

- **Type / Scope**: `WS_METHODS` and the RPC group.
- **Proposed Changes**: add `connectorsList`, `connectorsConnectStart`, `connectorsConnectCancel`, `connectorsDisconnect`, `connectorsSetPermissions` with the schemas above.

#### `packages/contracts/src/clientRpcPermissions.ts` (Modify)

- **Type / Scope**: `CLIENT_GUARDED_RPC_SCOPES`.
- **Proposed Changes**: add the four write methods under `AuthSettingsWriteScope`, with a one-line comment that connecting replaces a server-side credential, as source control sign-in does.

#### `apps/server/src/auth/RpcAuthorization.ts` (Modify)

- **Type / Scope**: `RPC_REQUIRED_SCOPES`, the server-side authority.
- **Proposed Changes**: require a read scope for `connectorsList` and `AuthSettingsWriteScope` for the four write methods. The permission behaviour tests are extended in the existing test file (path unverified).

#### `apps/server/src/connectors/ConnectorService.ts` (Create)

- **Type / Scope**: Effect service; all connector behaviour.
- **Proposed Changes**: methods `list`, `connectStart`, `connectCancel`, `disconnect`, `setPermissions`, each an `Effect.fn("ConnectorService.<operation>")`. Merges backend results into `ConnectorsSnapshot`. Refuses writes when the server has no admin credential configured, which is the case on a bot's own T3 server.

#### `apps/server/src/connectors/ConnectorBackend.ts` (Create)

- **Type / Scope**: backend interface.
- **Proposed Changes**: one interface with the operations the five screens need, so Decision 92 can change without touching the service or the contract. Each operation may return "not available with this backend".

#### `apps/server/src/connectors/OperatorConnectorBackend.ts` (Create)

- **Type / Scope**: backend client for Decision 92 Option A.
- **Proposed Changes**: HTTP client of the agent-operator's API, sharing its base URL and API-key server secret with the cluster bots service (Decision 60 Option B). Maps ToolHive server objects to `Connector`, their conditions to `ConnectorStatus`, and `MCPToolConfig` to `ConnectorToolPermission`. Connect and account operations return "not available with this backend".

#### `apps/server/src/connectors/ConnectorService.test.ts` (Create)

- **Type / Scope**: server logic test beside the service.
- **Proposed Changes**: covers snapshot mapping from backend objects, the write refusal without an admin credential, and the error mapping for an unreachable backend. Uses a fake `ConnectorBackend`; no sleeps or polling.

#### `apps/server/src/ws.ts` (Modify)

- **Type / Scope**: RPC handler registration (the `[WS_METHODS.*]` handler map).
- **Proposed Changes**: add five handlers. Each decodes input, calls one `ConnectorService` method and maps errors. No connector logic in this file.

#### `apps/server/src/server.ts` (Modify)

- **Type / Scope**: layer composition.
- **Proposed Changes**: provide the `ConnectorService` layer and the `OperatorConnectorBackend` layer.

#### `apps/server/src/mcp/toolkits/connectors/tools.ts` (Create; directory layout follows `toolkits/voice/`, unverified)

- **Type / Scope**: MCP tool for agents.
- **Proposed Changes**: one read tool that returns the connectors snapshot by calling `ConnectorService.list`. No connect, disconnect or permission tool. The tool description is model-facing text, so the evals named in `evals/README.md` are run.

#### `agent-operator/internal/statusapi/connectors.go` (Create; path unverified, owned by the operator part)

- **Type / Scope**: operator HTTP endpoints for connector objects.
- **Proposed Changes**: list ToolHive server objects with conditions, and read and patch `MCPToolConfig`. Needed only under Decision 92 Option A. Requires RBAC for those kinds in `toolhive-system`.

#### `packages/client-runtime/src/state/connectors.ts` (Create)

- **Type / Scope**: shared client state and commands. The task named `packages/client-runtime/src/connectors/`; the fork keeps `createEnvironmentRpcCommand` call sites under `state/`, so the file goes there.
- **Proposed Changes**: a snapshot atom per environment and one `createEnvironmentRpcCommand` per write method, each exposing its `permissionAtom`.

#### `packages/client-runtime/src/connectors/catalog.ts` and `catalog.test.ts` (Create)

- **Type / Scope**: pure logic shared by web and a later mobile screen.
- **Proposed Changes**: catalog search and grouping, and the derivation of one display status per connector from accounts and conditions. Unit-tested here once, not again in the web components.

#### `apps/web/src/routes/_chat.settings.connectors.tsx` (Create)

- **Type / Scope**: settings route `/settings/connectors`.
- **Proposed Changes**: mounts the connectors page. `/settings/integrations` is a legacy redirect to the browser settings and is left alone. The generated route tree updates with it (generated file path unverified).

#### `apps/web/src/components/settings/connectors/ConnectorsSettings.tsx` (Create)

- **Type / Scope**: page component.
- **Proposed Changes**: composes the catalog, account list, status and permissions parts and the empty state for a server with no connector backend. Reads the snapshot atom; holds no backend knowledge.

#### `apps/web/src/components/settings/connectors/ConnectorCatalog.tsx` (Create)

- **Type / Scope**: catalog screen.
- **Proposed Changes**: affectUI Integration Picker fed by the catalog logic. Selecting a connector opens the connect flow.

#### `apps/web/src/components/settings/connectors/ConnectorConnectDialog.tsx` (Create)

- **Type / Scope**: connect and auth flow.
- **Proposed Changes**: affectUI Permission Request for the scopes, then either an API-key form or a "continue in browser" step that opens the third party's authorisation page in the system browser. Shows result, failure and cancel. Under the baseline backend it shows "not available" for connectors that need an account.

#### `apps/web/src/components/settings/connectors/ConnectorAccounts.tsx` (Create)

- **Type / Scope**: account list and status.
- **Proposed Changes**: affectUI Integration Settings rows with status, last error and a disconnect action gated by the command's `permissionAtom`.

#### `apps/web/src/components/settings/connectors/ConnectorPermissions.tsx` (Create)

- **Type / Scope**: permissions screen.
- **Proposed Changes**: per-tool toggles from `ConnectorToolPermission`, using the fork's `ui/switch`. Shows which tools need approval under `approvalPolicy` as read-only text.

#### `apps/web/src/components/settings/connectors/ConnectorsSettings.browser.test.tsx` (Create)

- **Type / Scope**: the one browser test for this feature.
- **Proposed Changes**: covers what needs a real browser: focus moving into and out of the connect dialog, and the page wired to its hooks with a fake snapshot. All other behaviour is covered by the logic tests above.

#### `apps/web/src/components/settings/SettingsSidebarNav.tsx` (Modify)

- **Type / Scope**: settings navigation.
- **Proposed Changes**: add a "Connectors" item with an icon for `/settings/connectors`, next to Providers and Connections.

#### `apps/web/src/components/settings/settingsSearch.ts` and `settingsSearch.test.ts` (Modify)

- **Type / Scope**: settings search index and its test.
- **Proposed Changes**: add entries for the connectors page (catalog, accounts, permissions) and a row in the existing test table.

#### `apps/web/src/reactCompilerCoverage.test.ts` (no change expected)

- **Type / Scope**: compiler coverage check.
- **Proposed Changes**: none. Listed because every new file under `apps/web/src`, including `components/affect/`, must pass it without an exclusion.

#### `docs/user/connectors.md` (Create)

- **Type / Scope**: user guide.
- **Proposed Changes**: what connectors are, the settings path, how to connect and disconnect, what the permissions page controls, and that connecting is not available on mobile in this phase. No implementation detail.

#### `docs/internals/web-ui.md` (Modify)

- **Type / Scope**: internal UI rules.
- **Proposed Changes**: add one short section: affectUI files live in `components/affect/`, controls inside them come from `components/ui`, their colours come from the fork's theme variables, and motion effects follow the no-continuous-repaint rule. Rewritten if Decision 90 or 94 lands differently.

#### Mockup task (no repository file)

- **Type / Scope**: Magnific generation; produces review images, not code. Nothing is committed, per the fork's rule on work artefacts.
- **Proposed Changes**: after the Magnific connector is authorised, generate the ten mockups in the Mockups table from the stand-in references (Decision 93 Option B), product reference `2487586` first, 16:9, with the folderReference. No affectUI capture or upload until the decision owner's go-ahead.
