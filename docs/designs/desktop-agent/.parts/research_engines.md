# Engine research: programmatic interfaces (as of 2026-11-13)

Sourced from vendor docs fetched 13 Nov 2026. **[U]** = unverified against a primary source. **[3P]** = third-party source only.

## 1. Hermes Agent (Nous Research)

- **Install / binary**: `curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash`; binary `hermes` (`~/.local/bin/hermes`, code in `~/.hermes/hermes-agent/`). Python 3.14 in first-party installs. MIT.
- **Interfaces** (three):
  - **ACP over stdio**: `hermes acp` (also `hermes-acp`, `python -m acp_adapter`); needs the `acp` extra. Logs on stderr. Sessions can be listed, loaded, resumed, forked.
  - **HTTP API server** inside `hermes gateway`: `API_SERVER_ENABLED=true` + `API_SERVER_KEY` (bearer, always required), default `127.0.0.1:8642`. OpenAI-compatible `/v1/chat/completions`, `/v1/responses`, plus `/v1/runs`, `/v1/runs/{id}/events` (SSE), `/api/sessions/*`.
  - Messaging gateway (chat platforms) - not relevant.
- **Stream events** (runs SSE): `message.delta`, `message.interim`, `tool.started`, `tool.completed`, `subagent.start`/`complete`, `approval.request`, `run.completed`/`run.interrupted`; `: keepalive` comments.
- **Approvals**: `approvals.mode` = `smart` (default, LLM risk rating) | `manual` | `off` (= `--yolo` / `HERMES_YOLO_MODE=1`). `approvals.timeout` 300 s, fail-closed.
  - ACP: surfaced as permission prompts with allow once / session / always / deny.
  - API: run parks in `waiting_for_approval`; answer `POST /v1/runs/{id}/approval` with `request_id`, `execution_generation`, `choice`. Otherwise `approvals.unattended_mode` (`deny`|`approve`) decides.
  - Caveat: `docker`/`modal`/`daytona` terminal backends skip dangerous-command checks entirely (container is the boundary).
- **Subagents**: `delegate_task`; default 10 concurrent, `delegation.max_spawn_depth` 1. API emits `subagent.start/complete`; per-child live logs at `<HERMES_HOME>/cache/delegation/live/<id>/task-<n>.log`. How delegation renders over ACP is undocumented **[U]**. Background children needing approval on API-server runs are refused ("no approval channel").
- **Sessions**: SQLite `~/.hermes/state.db`; API continuation via `X-Hermes-Session-Id` / `previous_response_id`; API cannot bind to CLI-owned sessions (409).
- **Config**: `~/.hermes/config.yaml` (YAML) + `.env` (secrets) + `auth.json`; root relocatable via `HERMES_HOME`. "Always allow" writes `command_allowlist` back into `config.yaml`; skills/memories also written at runtime. **Needs a writable home.**
- **Models / fallback**: `model`, `providers.*`, `custom_providers`; top-level `fallback_providers` list (`provider` + `model`; legacy `fallback_model`), per-turn failover; `delegation.fallback_providers`.
- **MCP**: `mcp_servers` in `config.yaml`; ACP clients may also pass `mcpServers` on `session/new`.
- **Container**: `nousresearch/hermes-agent` (tags `latest`, `stable`, `main`, `X.Y.Z`; amd64/arm64), UID 10000, state at `/opt/data`, s6-overlay supervisor. No Helm chart; docs warn that Kubernetes PID-1 wrapping disables supervised services. Read-only rootfs undocumented **[U]**.

Sources: https://hermes-agent.nousresearch.com/docs/user-guide/features/acp , .../features/api-server , .../user-guide/security , .../user-guide/configuration , .../user-guide/docker , .../features/delegation , .../features/fallback-providers , .../getting-started/installation

## 2. OpenClaw

- **Install / binary**: `https://openclaw.ai/install.sh` or `npm install -g openclaw@latest`; binary `openclaw`; Node 24.16+ or 26.1+. License not stated on fetched pages **[U]**.
- **Interfaces**:
  - **Gateway WebSocket** (port 18789), JSON text frames: `{type:"req",id,method,params}`, `{type:"res",id,ok,payload|error}`, `{type:"event",event,payload,seq?}`. Gateway sends `connect.challenge`; first client frame must be `connect` with `minProtocol`/`maxProtocol` (**4** in examples), `role` (`operator`|`node`|`worker`), `scopes` (`operator.read/write/admin/approvals`), `auth.token`. Returns `hello-ok`.
  - Run: `chat.send` (`idempotencyKey`, `queueMode` steer/followup/collect/interrupt) → `{runId}`; stop with `chat.abort` / `sessions.abort`.
  - **ACP bridge**: `openclaw acp` (stdio ACP → Gateway WS; `--url`, `--token-file`, `--session`). Implemented: initialize, new, prompt, cancel, list, resume, close. Partial: `loadSession`, tool streaming. **Unsupported: per-session `mcpServers` (rejected with an error), `fs/*`, `terminal/*`.** The doc explicitly states T3 Code ordinary threads cannot use the bridge because T3 injects a per-session MCP server.
  - Optional OpenAI-compatible HTTP: `/v1/chat/completions`, `/v1/responses` (off by default; `gateway.http.endpoints.*.enabled`).
- **Stream events**: `chat` (states `delta`/`final`/`aborted`/`error`), `agent` (streams: lifecycle, assistant, tool, items, usage, plans, approvals), `session.message`, `session.tool`, `session.approval`, `sessions.changed`.
- **Approvals**: exec policy `security` (`deny`|`allowlist`|`full`), `ask` (`off`|`on-miss`|`always`), `askFallback` (default `deny` when no approver is reachable). Event `exec.approval.requested` → resolve with `exec.approval.resolve` or kind-agnostic `approval.resolve` (scope `operator.approvals`, first answer wins); `plugin.approval.*` mirrors it. Over ACP, relayed as `session/request_permission`. Policy stored in `$OPENCLAW_STATE_DIR/state/openclaw.sqlite` (legacy `exec-approvals.json` import only).
- **Subagents**: `sessions_spawn`; child key `agent:<agentId>:subagent:<uuid>`; lineage fields on session rows (`spawnedBy`, `spawnDepth`, `parentSessionKey`, `subagentRole`); result announced back to requester. Observe by subscribing to child sessions; no dedicated spawn event documented **[U]**.
- **Config**: `~/.openclaw/openclaw.json` (JSON5), strict schema (exit code 78 on invalid), hot reload. Gateway **does write** it (auto-migrations, `meta` stamps, config RPC). **Read-only mode is supported**: `OPENCLAW_CONFIG_PATH=/run/config/openclaw.json` + `OPENCLAW_CONFIG_READONLY=1` (or `OPENCLAW_NIX_MODE=1`) makes all config writers refuse; must be set in process env, not in config `env`. State still needs a writable `OPENCLAW_STATE_DIR`, cache dir (`XDG_CACHE_HOME`), `/tmp`.
- **Models / fallback**: `agents.defaults.model.primary` + `.fallbacks[]`; auth-profile rotation and cooldowns. A user-selected model is strict (no fallback).
- **MCP**: `mcp.servers` in config (`openclaw mcp set/list`); stdio, SSE, Streamable HTTP. `openclaw mcp serve` exposes the Gateway as an MCP server including `permissions_list_open` / `permissions_respond`.
- **Container**: `ghcr.io/openclaw/openclaw` (Docker Hub mirror `openclaw/openclaw`; `-slim`, `-browser` variants). Probes `/healthz`, `/startupz`, `/readyz`. Official Kubernetes path is **Kustomize** (`scripts/k8s/deploy.sh`), explicitly "not production-ready"; **no Helm chart, no operator**. Manifest: `replicas: 1`, `Recreate`, UID 1000, `readOnlyRootFilesystem`, 10Gi PVC at `/home/node/.openclaw` (local/block storage, not NFS), ConfigMap used as a first-boot seed only.

Sources: https://docs.openclaw.ai/gateway/protocol/handshake.md , .../protocol/transport.md , .../protocol/rpc-session-control.md , .../protocol/rpc-devices-nodes-and-approvals.md , .../protocol/rpc-bootstrap-and-events.md , https://docs.openclaw.ai/cli/acp.md , .../tools/exec-approvals.md , .../tools/subagents.md , .../gateway/configuration.md , .../concepts/model-failover.md , .../cli/mcp.md , .../install/docker.md , .../install/kubernetes.md , .../gateway/openai-http-api.md , https://unpkg.com/openclaw@2026.10.9/docs/cli/config.md

## 3. Prime Agent (Prime Intellect)

- **Install / binary**: `curl -fsSL https://app.primeintellect.ai/prime-agent/install.sh | sh`; binary `prime-agent`. MIT (README). Announced 5 Aug 2026; arXiv 2608.23552.
- **Architecture**: RLM harness; the model's only tool is a persistent IPython kernel; a background daemon owns sessions over a local socket; recovery from session JSONL + kernel snapshots.
- **Interfaces**: `-p` (print), `--mode json` (JSONL; first line is a session header), `--mode rpc` (bidirectional stdio) - confirmed by E2B's docs **[3P]**. **`--mode acp` is NOT confirmed by any primary source**: README and launch post do not mention ACP; one third-party code walkthrough lists `<text|json|rpc|acp|daemon>` but uses the binary name `pi`, and the source paths it cites returned 404 **[U]**. Verify with `prime-agent --help` before designing on it.
- **JSON events**: `agent_start`, `turn_start`, `message_start`/`_update`/`_end`, `tool_execution_start`/`_end`, `turn_end`, `agent_end` **[3P]**.
- **Approvals**: none. E2B docs: "no approval prompts or auto-approve flag"; README says worker and kernel are not a security sandbox. Isolation must come from the pod.
- **Subagents**: `rlm.spawn(...)` / `rlm(...)` calls inside the kernel; each child is another `prime-agent` instance with its own session. Representation in the JSON stream undocumented **[U]**.
- **Sessions**: `-c`, `-r <path|id>` / `--resume`; `prime-agent agents`, `attach`, `shutdown`.
- **Config**: JSON - settings (global + project override), `models.json` (`providers`), `mcpServers`. Directory path and env override undocumented **[U]**. Daemon, session JSONL, kernel snapshots and self-edited skills/memory (`/refine`) imply a writable state dir (inference).
- **Models**: provider env keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `PRIME_API_KEY` for Prime Inference), `--provider`, `--model`. Fallback chain undocumented **[U]**.
- **Prime Sandboxes**: no documented integration; launch post does not describe one **[U]**. No official container image found **[U]** (E2B ships a `prime` template).

Sources: https://github.com/PrimeIntellect-ai/prime-agent , https://primeintellect.ai/blog/prime-agent , https://docs.e2b.dev/agents/prime.md , https://instagit.com/PrimeIntellect-ai/prime-agent/prime-agent-modes-interactive-print-json-rpc-acp.md

## 4. ACP (Agent Client Protocol)

- **Version**: `protocolVersion: 1` (integer, major only). v2 docs/schema published as **Draft** 20 Jul 2026 (proposes dropping `session/load` in favour of `session/resume`). Rust and TypeScript SDKs hit 1.0 on 25 Jun 2026. Led by Zed and JetBrains maintainers.
- **Core (JSON-RPC 2.0)**: agent methods `initialize`, `authenticate`, `session/new`, `session/prompt`; optional `session/load` (`loadSession` capability), `session/set_mode`; stabilised extras `session/list` (Feb 2026), `session/resume` (22 Apr 2026), `session/close` (23 Apr 2026), `$/cancel_request`. Notification `session/cancel`. Client side: `session/request_permission`, optional `fs/*`, `terminal/*`, `elicitation/create`; notification `session/update` (message/thought chunks, tool calls, plans, mode changes, `usage_update`).
- **Permission**: params `sessionId`, `toolCall`, `options[{optionId,name,kind}]` with kind `allow_once|allow_always|reject_once|reject_always`; result `{outcome:"selected",optionId}` or `{outcome:"cancelled"}`. No subagent concept in the spec.
- **Transport**: stdio (newline-delimited) is the only defined transport. The Streamable HTTP + WebSocket RFD is **Active**, not shipped: single `/acp` endpoint, headers `Acp-Connection-Id` / `Acp-Session-Id`; reference implementation in progress in Goose; SDK support planned.
- **acpx**: headless ACP client CLI, repo `openclaw/acpx`, MIT, pre-1.0. `npm i -g acpx@latest` (Node 22.13+). Persistent sessions under `~/.acpx/`, prompt queueing, `--format json` (NDJSON ACP events), 30 built-in agent profiles, `acpx flow run`. Individual maintainers not named **[U]**.

Sources: https://agentclientprotocol.com/protocol/v1/overview.md , .../v1/initialization.md , .../v1/tool-calls.md , .../v1/transports.md , https://agentclientprotocol.com/updates.md , https://agentclientprotocol.com/rfds/streamable-http-websocket-transport , https://cdn.jsdelivr.net/gh/openclaw/acpx@main/README.md

## 5. Claude Code headless

- **CLI**: `claude -p --output-format stream-json --verbose --include-partial-messages` (plus `--input-format stream-json`). Messages: `system/init`, `assistant`, `user`, `stream_event`, `system/api_retry`, `permission_denied`, final `result`. `--resume <id|.jsonl path>`, `--continue`. `--bare` recommended for scripted runs.
- **SDK**: `@anthropic-ai/claude-agent-sdk` (TS), `claude_agent_sdk` (Python).
- **Permissions**: modes `default` (alias `manual`), `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`. Since v2.1.302 `-p`/SDK runs start in `default` and **deny** anything needing approval unless a rule, hook, `canUseTool` callback or `--permission-prompt-tool mcp__<server>__<tool>` approves it. `--permission-prompts none` for unattended runs. Order: hooks → deny → ask → mode → allow → `canUseTool`.
- **Subagents**: `tool_use` named `Agent` (`Task` in `system/init` and pre-v2.1.63); child messages carry `parent_tool_use_id` (TS also `agent_id`); `--forward-subagent-text` adds child text/thinking at every depth.
- **Settings**: `~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json` (strict JSON); state in `~/.claude.json` and `~/.claude/projects/`; relocate with `CLAUDE_CONFIG_DIR`. Managed: `/Library/Application Support/ClaudeCode/managed-settings.json` (macOS), `/etc/claude-code/managed-settings.json` (Linux), `managed-settings.d/`, server-managed, SDK `managedSettings`.
- **Model**: `--model`; `--fallback-model sonnet,haiku` or `fallbackModel` setting (max 3, per-turn). Effort: `low|medium|high|xhigh|max` via `--effort`, `effortLevel`, `CLAUDE_CODE_EFFORT_LEVEL`.
- **Ultracode (verified)**: not an effort level - a Claude Code setting that makes Claude orchestrate **dynamic workflows** (script-driven multi-agent runs) for substantive tasks. Enable with `/effort ultracode`, `"ultracode": true`, or `--effort ultracode` / SDK `effortLevel: "ultracode"` (these two also set `xhigh`; needs v2.1.203+). Separately, the **keyword** `ultracode` in a prompt opts one task into a workflow - but **only for human-typed input**: it does not trigger from `-p` prompts or SDK prompts unless the app stamps `origin: {kind:"human"}`. In `-p`/SDK the `Workflow` tool call goes through normal permission evaluation (allow rule `Workflow`). Disabled by `disableWorkflows`.

Sources: https://code.claude.com/docs/en/headless , .../cli-reference , .../model-config , .../workflows , .../agent-sdk/permissions , .../agent-sdk/subagents , .../settings , .../managed-settings

## 6. Cursor

- **CLI**: binary is now `agent` (docs no longer mention `cursor-agent`); `curl https://cursor.com/install -fsS | bash`. `agent -p --output-format stream-json --stream-partial-output`; events `system/init`, `assistant`, `tool_call` (started/completed), `result`. `CURSOR_API_KEY`; `--force` approves everything, otherwise approval-needing actions are rejected in print mode. Also `agent acp` (stdio ACP incl. `session/load`, `session/request_permission`).
- **Cloud Agents API** (v1, public beta): `https://api.cursor.com`, `POST /v1/agents`, follow-up/steer `POST /v1/agents/{id}/runs`, cancel `.../runs/{runId}/cancel`, SSE at `.../runs/{runId}/stream` (resumable via `Last-Event-ID`). Webhooks only in legacy v0.

Sources: https://cursor.com/docs/cli/headless , https://cursor.com/docs/cli/acp , https://cursor.com/docs/cloud-agent/api/endpoints

## Comparison

| Engine      | Best programmatic interface                          | Approval hook                                        | Subagent visibility                          | Config format + writable?                                                         | ACP                                  |
| ----------- | ---------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------ |
| Hermes      | Desktop: `hermes acp`; pod: gateway `/v1/runs` + SSE | ACP permission prompt; `POST /v1/runs/{id}/approval` | `subagent.start/complete` (API); ACP **[U]** | YAML + `.env`; home must be writable                                              | Yes (native, stdio)                  |
| OpenClaw    | Gateway WS protocol v4                               | `exec.approval.requested` → `approval.resolve`       | Child session keys + lineage fields          | JSON5; config can be read-only (`OPENCLAW_CONFIG_READONLY=1`), state dir writable | Bridge only; rejects per-session MCP |
| Prime Agent | `--mode rpc` / `--mode json` **[3P]**                | None (sandbox only)                                  | `rlm.spawn` children; stream form **[U]**    | JSON; writable state implied **[U]**                                              | **[U]**                              |
| Claude Code | Agent SDK / `-p` stream-json                         | `canUseTool`, `--permission-prompt-tool`, hooks      | `parent_tool_use_id`, `agent_id`             | JSON; `CLAUDE_CONFIG_DIR` writable; managed settings read-only                    | Not native (acpx profile exists)     |
| Cursor      | `agent -p` stream-json; Cloud Agents API             | `--force` or ACP `session/request_permission`        | `cursor/task` ACP notification               | JSON (`.cursor/`)                                                                 | Yes (`agent acp`)                    |
