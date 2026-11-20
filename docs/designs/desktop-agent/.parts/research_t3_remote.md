# Research: headless T3 server in a bot pod as a remote environment

Paths relative to `/Users/edge/t3code`. "unverified" = not confirmed in code.

## 1. Headless start, config, state

- Entry `apps/server/src/bin.ts` -> `binCli.ts:70` (`makeCli`). Headless command is `t3 serve` (`cli/server.ts:85`): `startupPresentation: "headless"`, no browser, no project bootstrap, prints connection string + token + pairing URL + `t3code://pair` link + QR to stdout (`startupAccess.ts:183,195`).
- Flags (`cli/config.ts:31-93,227`): `--mode web|desktop`, `--port`, `--host`, `--base-dir` (there is **no** `--home-dir`), `--no-browser`, `--lan`, `--tailscale-serve[-port]`, `--bootstrap-fd`, `--log-websocket-events`, positional `cwd`.
- Env (`cli/config.ts:103-175`): `T3CODE_HOME`, `T3CODE_PORT` (default 3773, `config.ts:29`; auto-picks a free port if unset in web mode), `T3CODE_HOST`, `T3CODE_LAN`, `T3CODE_MODE`, `T3CODE_NO_BROWSER`, `T3CODE_LOG_LEVEL`, `T3CODE_TRACE_*`, `T3CODE_OTLP_{TRACES,METRICS,LOGS}_URL`, `T3CODE_OTLP_HEADERS/PROTOCOL`, `T3CODE_TAILSCALE_SERVE`. Others: `T3CODE_TELEMETRY_ENABLED` (`telemetry/AnalyticsService.ts:74`), `T3CODE_SERVER_BROWSER_SANDBOX=0` (needed as root/containers), `T3CODE_PORT_DISCOVERY=0`, `T3CODE_RELAY_URL`.
- `T3CODE_DEV_AUTH_TOKEN` (>=32 chars) is honoured **only** when `mode === "web"` and a dev URL is set (`cli/config.ts:177,331`); non-dev servers ignore it. Not a production bootstrap secret.
- Bind: explicit host wins; else `0.0.0.0` with a private-network filter when `T3CODE_LAN=true`; else loopback/default (`cli/config.ts:423-443`). The filter drops connections unless both socket addresses are loopback/private/tailnet IPv4 (`startupAccess.ts:54-71`). Explicit `--host 0.0.0.0` has no filter. IPv6-only pod networks with `T3CODE_LAN`: unverified, likely rejected.
- State (`config.ts:140-176`), base = `T3CODE_HOME` or `~/.t3` (`os-jank.ts:232`):
  - `<base>/userdata/`: `statev2.sqlite` (events, projections, auth sessions, pairing grants), `settings.json`, `keybindings.json`, `secrets/*.bin` (0700, `auth/ServerSecretStore.ts:160-171`), `environment-id` (stable identity), `anonymous-id`, `server-runtime.json` (pid/origin), `attachments/`, `browser-artifacts/`, `themes/`, `logs/` (`server.trace.ndjson`, `provider/`, `terminals/`).
  - `<base>/worktrees/`, `<base>/caches/`, `<base>/service.env`, `<base>/runtime` (SSH-installed server).
  - PVC must hold all of `<base>` plus project checkouts and provider CLI credentials (`~/.claude`, `~/.codex`, ...), which live in the user's HOME, not T3 home.
- Stale `server-runtime.json` after a killed container is handled (pid-equals-self check, `cli/config.ts:351-356`).

## 2. Remote connection model

- One connection = client to one environment over HTTP + WebSocket (`/ws`, `ws.ts:3492`). Route type (direct, Tailscale, SSH, T3 Connect) does not change the model (`docs/internals/remote.md`).
- Discovery: unauthenticated `GET /.well-known/t3/environment` returns `ExecutionEnvironmentDescriptor` (contract `packages/contracts/src/environmentHttp.ts:557`; handler `apps/server/src/http.ts:314-327`; client `packages/client-runtime/src/environment/descriptor.ts:13`).
- Pairing: one-time token in URL fragment `http(s)://host:port/pair#token=...` (`startupAccess.ts:153`). Mint with `t3 pair [--scope ...] [--ttl 5m] [--label] [--tailscale]` (`cli/pair.ts:485`; default TTL 5 min) or `t3 auth pairing create`. `t3 pair` must run on the same host/filesystem as the server (reads `server-runtime.json`, opens the DB).
- Client exchanges the token at `POST /oauth/token` (RFC 8693 token-exchange vocabulary, `contracts/src/auth.ts:169-173`) for a bearer or DPoP session; then `POST /api/auth/websocket-ticket` for a short-lived WS ticket (`client-runtime/src/authorization/remote.ts:128-192`).
- Non-interactive alternative: `t3 auth session issue --scope ... --ttl ... --token-only|--json` issues a scoped bearer token directly (`cli/auth.ts:169`). Best fit for an operator minting credentials into a Secret.
- Scopes (`contracts/src/auth.ts:31-67`): `orchestration:read|operate`, `settings:write`, `providers:manage`, `environment:maintain`, `preview:operate`, `diagnostics:read`, `terminal:read|operate`, `source-control:write`, `filesystem:read|write`, `access:read|write`, `relay:read|write`. There is no separate "admin" tier: `AuthStandardClientScopes` (`auth.ts:150`) is all of them, and is the default for pairing. Per-RPC enforcement in `auth/RpcAuthorization.ts`.
- No OIDC/SAML for environment login. Only pairing tokens, issued bearer sessions, browser cookies, DPoP. Clerk identity exists only for T3 Connect (relay), and a narrow OAuth code+PKCE server for `/mcp` clients (`auth/McpOAuth.ts`).
- TLS: server is plain `NodeHttp.createServer()` (`server.ts:363-366`); no built-in TLS. HTTPS comes from Tailscale Serve, the T3 Connect tunnel, or a proxy. Desktop can pair over plain HTTP; hosted web app needs HTTPS. Issuer/resource URLs derive from `Host` and `X-Forwarded-Proto`, so an ingress must preserve both (`docs/internals/environment-auth.md`).
- T3 Connect: Clerk + relay + managed tunnel, 3 machines per account by default (`docs/user/remote-access.md`); unavailable in builds without public config (`binCli.ts:55`).
- Desktop UI: Settings > Environments > Add environment, modes `remote` (host + pairing code/URL) and `ssh` (`apps/web/src/components/settings/AddEnvironmentDialog.tsx:112`); `ConnectionsSettings.tsx`, `EnvironmentRow.tsx`, `EnvironmentRoutesList.tsx`, route `routes/_chat.settings.connections.tsx`. Runtime: `packages/client-runtime/src/connection/{driver,supervisor,onboarding,catalog,registry}.ts`. Desktop can run with no local server (`localEnvironmentEnabled`, `apps/desktop/src/settings/DesktopAppSettings.ts`).

## 3. Health and metrics

- No `/healthz`, `/readyz`, or `/metrics` on the main server. Use `GET /.well-known/t3/environment` (unauthenticated, 200 JSON) for readiness/liveness. `/readyz` hits in the repo belong to the device hub (`device/LocalDeviceHost.ts:461`), not the server.
- Metrics/traces/logs: OTLP push only (`T3CODE_OTLP_*`, `docs/operations/observability.md`); no Prometheus scrape endpoint. Local trace file always on. Product analytics via PostHog, disable with `T3CODE_TELEMETRY_ENABLED`.

## 4. Container/deployment artifacts

- None for the server: no Dockerfile, compose, Helm, or k8s manifests outside `node_modules` and `.repos`. Only `.devcontainer/` (`devcontainer.json`, `on-create.sh`, `update-content.sh`; Ubuntu 24.04, Node 26, dev only; `docs/internals/devcontainer.md`).
- Service management assumes systemd user services / launchd / Task Scheduler (`docs/user/background-service.md`). In a pod, run `t3 serve` as PID 1 instead.
- Machine policy file `/etc/t3code/policy.json` (`docs/user/managed-policy.md`) can pin settings and must include `remote` or the server stays loopback-only; mountable from a ConfigMap.

## 5. MCP

- Exposes: streamable HTTP MCP server at `/mcp` (`mcp/McpHttpServer.ts:1312-1320`), tools in `layerTools` (`:1323`): `t3_thread_launch/send/wait/read/list`, `t3_pending_request`, `t3_queue`, `delegate_task`, `create_threads`, projects, worktrees, memory, PRs, preview, devices. Outside clients authenticate by OAuth code + PKCE approved with a pairing code; grant is read-only or a runtime-mode ceiling; 30-day sessions (`auth/EnvironmentAuth.ts:79`, `docs/user/outside-agents.md`).
- Consumes: T3 has no own registry of external MCP gateways. It injects its per-thread MCP entry into each provider session (e.g. `orchestration-v2/Adapters/ClaudeAdapterV2.ts:2246`); provider CLIs keep loading their own MCP config (`docs/internals/providers.md`). External gateways must be configured in the provider CLI config on the PVC. Per-provider detail unverified.
- Peer links: one environment drives another via its `/mcp` (`peer/PeerLinks.ts`, beta flag `linkedEnvironmentsEnabled`).

## 6. Headless operation, no client

- Yes. Orchestration, effect worker, and settlement are server-owned (`docs/internals/overview.md`); "they continue to run when your apps are closed".
- Scheduled tasks: `scheduledTasks/ScheduledTaskService.ts` (interval/fixed-time) plus webhooks at `/api/hooks/...` (`:80`).
- Host CLI without sign-in: `t3 thread start|send|show|list` (`cli/thread.ts:731-942`); `--wait` exits 2 when the agent is waiting for an answer, i.e. a pending approval persists until a client answers.

## 7. Multi-environment UI

- Client connects to many environments concurrently; routes are `/$environmentId/$threadId` (`apps/web/src/routes/_chat.$environmentId.$threadId.tsx`).
- Sidebar groups projects across environments by repository identity, with a per-project machine badge (`components/Sidebar.tsx:820-842,3134`, `ProjectEnvironmentBadge.tsx`); composer machine picker `BranchToolbarEnvironmentSelector.tsx`. No dedicated environment-list sidebar section (unverified beyond these files).
- Status: `EnvironmentConnectionPhase` = available | offline | connecting | reconnecting | connected | error | unsupported (`client-runtime/src/connection/presentation.ts:8`), rendered by `ConnectionStatusDot.tsx` in Settings > Environments rows. Per-environment CPU/memory via `subscribeResourceTelemetry` RPC (`contracts/src/rpc.ts:635`), used by load balancing. No bot-level "busy/idle/awaiting approval" indicator per environment; that would be derived from thread state.

## 8. Constraints (overview.md, remote.md, environment-auth.md)

- Execution, files, provider credentials, and durable state belong to the environment; clients never substitute their own.
- Environment ID must stay stable across restarts and endpoint changes; losing `environment-id` creates a new identity.
- Advertised endpoints are hints; the client validates each route against the descriptor before sending a credential.
- Socket authentication does not authorize every RPC; each RPC declares a scope.
- Clients and servers version independently: use advertised capabilities; an incompatible protocol version stops connection.
- A command ack means intent committed, not work finished; projections are the source of truth, the event log keeps about one day.
- Restart interrupts running turns; effects tied to a lost provider process are retired, not replayed.
- Default pairing grants shell and full-access agent authority; narrow with explicit `--scope`.

## 9. Runtime and packaging

- npm package `t3` v0.1.9, bin `dist/bin.mjs`, `engines.node: ^22.16 || ^23.11 || >=24.10` (`apps/server/package.json`); repo toolchain pins Node 26.12.1, pnpm 12.14.0 (`package.json:72-75`).
- Build: `vp run build` in `apps/server` (depends on `@t3tools/web#build`; web client is bundled into `dist/client`, `config.ts:272`). Bundler `vp pack` (`apps/server/vite.config.ts:90`).
- Not a single self-contained JS file: native/externals stay outside the bundle (`scripts/lib/cli-external-packages.ts:3-22`): `node-pty`, `@napi-rs/keyring`, `ffi-rs`, `playwright-core`, `@cursor/sdk`, `transcribe-cpp`, `@ff-labs/*`. Image needs a matching-arch `npm install`.
- Alternative: Node SEA executable `t3` via `build:exe` (targets include linux-x64; linux-arm64 built natively, `vite.config.ts:44-50`); official installer `curl -fsSL https://t3.codes/install.sh | sh` puts it in `~/.local/bin`. A fork build must produce its own artifact.
- Image also needs git, provider CLIs on PATH, and for the browser feature Chrome libs (`t3 browser setup`, about 120 MB download into T3 home).
