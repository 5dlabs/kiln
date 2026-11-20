# Concepts Brief: Hedgehog Desktop Agent Shell + agent-operator (smoke test on servers.com)

Status: brainstorm complete (done live with Simon on voice calls 0539fda9, 1a28d90f, 2b9170e2, c75e0093 and in the 13 Nov 2026 chat, America/Cambridge_Bay). Next EGM step: `/egm-draft` -> `/egm-review` -> `/egm-resolve` -> implement.
Author / decision owner: Simon Smith.
Companion files in this folder:

- `agent_operator_survey_page.tsx.txt` — full source of the agent-operator survey Page (sandbox providers, secrets backends, isolation policy, CRD sketches, OpenSandbox deep dive, roadmap). Treat as the detailed reference for the operator side.
- `effect_ui_references_manifest.md` — the Magnific reference asset IDs (project named "Effect UI references"; currently T3 Code screenshots as stand-ins for affectUI).

## 0. Standing execution guidance (applies to the whole workflow)

1. **Speed is the top priority right now, above cost.** Prefer faster model choices, more parallelism and quicker iteration, even if that uses more tokens or compute. Do not over-polish; get to a working smoke test, then refine.
2. **Be very liberal with subagents.** Spawn as many as needed without hesitation and parallelize aggressively across the whole workflow (research, drafting, review, implementation, testing). Use dynamic workflows.
3. Coding engine effort/intelligence: **medium**.
4. Goal of the whole effort: **a working smoke test on our own Kubernetes cluster on servers.com** (Simon said "service.com" on the call; the provider is servers.com).
5. Process: EGM plan -> refine -> execute loop. Decision points come back to Simon before execution. Voice or chat approvals from Simon only; nothing auto-approves.
6. Guardrails: work on branches only; never push or merge to main without Simon's explicit approval; no PRs unless asked. Secrets only by name (1Password vault "Hedgehog Master Secrets"); never print secret values, tokens, kubeconfig or default.toml. Never read `/Users/edge/.t3/userdata/secrets` and never touch live `~/.t3/userdata`. Never run `op signin`. Hedgehog uses no AWS. Cluster changes need Simon's approval in Infra's chat.

## 1. Problem

Simon wants one desktop app on the Mac Mini that drives several agent engines (Claude Code, Hermes, OpenClaw, Prime Agent, Cursor as fallback) with voice as an input/output layer, approval gates, subagent visibility and diffs — and a Kubernetes operator ("agent-operator") that runs those agents as long-lived bots on our own cluster with real isolation, egress control and secrets from 1Password. Today the pieces exist separately (research survey, deployed cluster with Cilium, Argo CD and Zot) but nothing ties them together end to end.

## 2. Desktop app (shell)

- **RULE (Simon 13 Nov 2026): the desktop app is a separate, brand-new app. It has nothing to do with T3 Code. The bot harness is not T3 either. T3 Code / Claude Code is only the coding tool used to build it.** The only other T3 mention that stands is the guardrail in section 0 about never touching `~/.t3/userdata`.
- [REMOVED 2026-11-13: depended on T3 ("extend the T3 Code fork; do not build a new shell"; T3's thread/timeline/composer/approval/diff model as the base) — what the new app is built on needs a new decision]
- Work:
  - **Hermes adapter** (Hermes agent; config is YAML).
  - **OpenClaw adapter** (config is JSON5; a read-only ConfigMap works for it in-cluster).
  - **VoiceSpeechProvider abstraction** (pluggable STT/TTS; voice is a front-end layer only).
  - Prime Agent can be driven over ACP (`prime-agent --mode acp`, e.g. via acpx). Prime config is JSON and needs a writable PVC.
- **Voice never auto-approves.** Approvals are always an explicit user action (button or explicit spoken/typed confirmation surfaced as a pending approval row).
- Guardrail: do not touch the live `~/.t3/userdata`.

## 3. UI (affectUI) and mockups

- **CORRECTION (Simon 13 Nov 2026): "Effect UI" means affectUI (https://www.affectui.com/).** It is a React kit of 215 single-file .tsx components, screens, blocks, illustrations and motion effects for AI and agent products, added via the shadcn CLI or affectUI's MCP server. 74 items are MIT, the rest Pro; Simon has a Pro license and Hedgehog uses it extensively. It is NOT T3 Code's own UI and NOT the iOS effectui.com kit.
- **The desktop app UI and all connector screens are built from affectUI components.** Relevant components: Approval Card and Approval Gates, Permission Request, Agent Tree, Agent Crew, Agent Inbox, Run Controls, Tool Call Card, Model Picker, Chat Composer, Integration Picker and Integration Settings, Voice Orb, App Shell, and the Agent and Settings screens.
- **Magnific references status:** the 10 Magnific reference images (below) are currently T3 Code screenshots used as a STAND-IN. affectUI component captures for Magnific are pending Simon's go-ahead (nobody captures or uploads anything until then).
- Stand-in screenshots are uploaded to **Magnific** as reference assets: project "Effect UI references" (folderReference `458c73d3-5fd5-4c14-abfb-e10074e38ee0`), library product "Effect-UI" (id `2487586`), 10 screenshots. Creation IDs are in `effect_ui_references_manifest.md` (e.g. `ksD26du16B` full desktop dark, `KLMZNXgkqp` pending approval, `gOI0zaeSXO` diff).
- Generate mockups with Magnific `images_generate` using references `[{type: product, identifier: '2487586'}, {type: image, identifier: '<creation id>'} ...]` and the folderReference. Test mockup `If6gx81tvE` matched the look well.
- Known gaps: no screenshot of a **voice live-transcript** surface; **pending approval** exists only as a light-theme shot. Mockups for those need to be designed rather than copied.
- **Connector UI (DECIDED constraint, Simon 13 Nov 2026): never use a connector provider's own UI.** No OpenConnector or Nango prebuilt connect, auth or catalog widgets, even though they offer several polished options. Every connector surface in the desktop app (catalog, connect and auth flow, account list, status, permissions) is built from affectUI components (Integration Picker, Integration Settings, Permission Request, etc.) and talks to the provider headlessly through its API, SDK or MCP. Connector mockups use the Magnific references (library 2487586; currently T3 stand-ins until affectUI captures are approved).
- Screens needed at minimum: multi-engine thread list; working thread with subagent work group; voice mode with live transcript and push-to-talk; pending approval (dark); diff/changed files; engine/provider picker; connector catalog, connect/auth flow, account list, status and permissions (all Effect UI, headless); cluster bot status view.

## 4. Coding engine

- Primary: **Claude Code with Fable 5.2 in "ultra code" mode** (Simon's term, recorded as stated; the exact mapping to Claude Code settings must be confirmed). Claude Code 2.1.32x is on the Mini, default model `claude-fable-5-2`. Coding is done via the Claude CLI on the Mini.
- Effort: medium. Use dynamic workflows and as many subagents as needed (see section 0).
- **Fallback: Cursor agents**, using the remaining Cursor credit, when Claude is blocked/rate-limited or for parallel overflow.

## 5. Images and registry

- **Customer-facing: no registry is assumed.** Customers bring their own registries (JFrog Artifactory/JCR, Docker Hub, Harbor, ECR/GCR/ACR, Quay, or any OCI registry). The CRD exposes a generic, customer-configured image registry and provenance setting (see 6a "image registry and provenance").
- **Internal only: Zot** is how WE distribute the operator and our own builds to our servers.com clusters, where it is already deployed. Our smoke-test images (operator controller, engine images) publish to our Zot. Zot must not appear as a default or requirement in the customer-facing CRD.
- Cluster networking: Cilium is live (Calico removed); Argo CD manages apps. CI runs on Buildkite from Entire (project hedgehog-trader); GitHub repos were deleted on 12 Nov.

## 6. agent-operator decisions (13 Nov 2026)

- **Workload mode: StatefulSets by default**; ephemeral task-based pods are a later toggle (not a current target).
- **storageClassName is a CRD input**; each bot gets a PVC via volumeClaimTemplates bound to that class. Open: behavior when omitted (cluster default vs required); Kata PVC compatibility.
- **Pluggable sandbox providers** (E2B Cloud/Embed, OpenSandbox, Daytona VM class, Kata via agent-sandbox, Prime sandboxes later, and others) with **kernel isolation (requireOwnKernel), network isolation and egress control expressed in the CRD**. Default egress deny-all plus explicit allowlist. In-scope runtimes for implementation: E2B and OpenSandbox (pinned to Kata/kata-fc); Kata as portable default.
- **Platform capability profiles**: all platform/CNI options stay in the CRD; options a platform cannot support are disabled (e.g. FQDN egress without Cilium).
- **ProviderProfile CRD** for provider/model credentials and endpoints (by secret reference only).
- **Envoy egress proxy with DLP** in front of agent egress; tool credentials injected at the proxy, never in the guest when avoidable.
- **ToolHive as the MCP gateway**, with **OpenConnector** behind it.
- **Secrets: 1Password Connect + the official 1Password Kubernetes Operator** (Bitwarden Secrets Manager as alternative). Secrets readable only by controller/gateway namespace; never mounted into Kata pods.
- **Prime Agent over ACP** as an engine.
- **Config formats**: Hermes = YAML; OpenClaw = JSON5 (read-only ConfigMap OK); Prime = JSON (needs PVC, writable).
- **Self-hosted Claude managed agents: deferred to V2.**
- Cursor Agent as an additional engine type: under research.

## 6a. Main CRD parameter set (DECIDED by Simon, 13 Nov 2026 — required fields of the main Agent CRD, not optional or proposed)

**Scope principle (Simon):** if a setting or feature is common across similar agent platforms or desktop-app and Kubernetes deployments, it goes in the MAIN parameter set. While drafting, add any such common pattern found beyond this list. Each added field gets a one-line justification and a note on which systems commonly have it. Systems to compare: kagent, Coder workspaces, Kubeflow Notebooks, Daytona, E2B, OpenHands, LangGraph Platform, Argo, plus standard operator conventions (env/envFrom, extra volumes and sidecars, initContainers, annotations, hostAliases and DNS config, proxy settings, CA bundles, timezone and locale, autoscaling, backups, multi-cluster, finalizers and webhooks, CRD version conversion).

Decided fields, each with its one-line justification:

- **resources**: CPU, memory, GPU requests and limits, plus ephemeral storage. Stops one bot from starving the node.
- **scheduling**: nodeSelector, tolerations, affinity, topology spread, priorityClass. Pins heavy bots to the right nodes and keeps critical ones running.
- **securityContext**: runAsNonRoot, drop all capabilities, seccomp, read-only root filesystem. Baseline hardening under the sandbox.
- **runtimeClassName**: gVisor or Kata. Kernel isolation per bot, tied to the sandbox provider and capability profiles.
- **serviceAccount and RBAC scope per bot**. Least-privilege Kubernetes API access, so a compromised bot can't reach the cluster.
- **image registry and provenance** (generic, customer-configured; NOT Zot-specific): registry/repository overrides including a global image prefix or mirror rewrite; imagePullSecrets; pullPolicy; digest pinning; an optional signature/provenance verification block (cosign keys or keyless identities, Notation, SLSA attestations) plus an allowedRegistries list; custom CA bundle and insecure-registry flags for private registries. Customers bring their own registry (JFrog/JCR, Docker Hub, Harbor, ECR/GCR/ACR, Quay, any OCI) and only images they trust and that pass verification run.
- **lifecycle**: idle suspend (scale to zero), TTL, max runtime. Scales idle bots to zero and kills runaway tasks.
- **budgets**: token and cost caps, rate limits, max concurrent subagents. A bad loop can't burn credits, which matters since speed beats cost.
- **model fallback chain and timeouts**: Fable, then Cursor, then others, plus per-call timeouts. An outage doesn't stall bots.
- **approvalPolicy**: which tools or actions need sign-off (shell, push, deploy, spend). The enforcement point for the EGM decision gates.
- **Network posture (DECIDED by Simon 13 Nov 2026): air-gapped by default.** NO inbound and NO outbound access unless explicitly allowed: default-deny NetworkPolicy and Cilium policy in both directions; egress only through the explicit egress allowlist and the Envoy proxy; exposure off by default.
- **`spec.webhooks` (DECIDED): opt-in inbound webhook receiver, disabled by default (`enabled: false`).** Simon has several inbound webhook use cases and considers them important. When enabled, the operator creates a dedicated Ingress or Gateway route per webhook. Each webhook has: name; path; source allowlist (CIDRs, optionally provider IP ranges); signature verification (HMAC secretRef synced from 1Password, header name, algorithm); optional replay window and timestamp check; rate limit; max body size; target (agent event queue or handler). The desktop app's API-key access (spec.auth + exposure) is a separate exposure path.
- **`spec.ingress.cloudflareTunnel` (DECIDED by Simon 13 Nov 2026): optional external access via Cloudflare Tunnel, opt-in, disabled by default.** Fields: enabled (default false); tunnelId; credentials secretRef (tunnel credentials JSON or token synced from 1Password, never inline); hostname / public routes mapped to webhook paths; optional cloudflared sidecar or Deployment image, replicas and resources. The operator runs cloudflared and routes ONLY the enabled webhook paths. Auth for webhook calls through the tunnel is API key ONLY (header key from a 1Password-backed secretRef, scoped per webhook, rotatable). No OAuth and no Cloudflare Access/OIDC for now (roadmap). Per-webhook HMAC signature verification stays as provider-specific payload integrity, separate from auth. A tunnel opens no inbound ports, so the air-gapped default stays intact except for the explicitly routed paths.
- **exposure**: Service, Gateway or Ingress, TLS; off by default (air-gapped), opt-in. How the desktop app reaches each bot (who is allowed to is governed by spec.auth below; no OIDC in this scope).
- **auth (`spec.auth`, DECIDED by Simon 13 Nov 2026): scoped API key ONLY for now.** apiKey mode only: secretRef pointing to a key synced from 1Password by the operator; allowed scopes per bot and per action; expiry and rotation; bearer token over TLS. The desktop app authenticates to headless agents this way. **No OAuth, OIDC, device-code or browser login in the CRD for this scope**; OAuth/OIDC is listed only under Roadmap / deferred.
- **Desktop-to-bot transport (DECIDED by Simon, 13 Nov 2026, voice call): Cloudflare Tunnel.** This replaces the earlier open choice of network path from the Mac Mini to a bot (Gateway or Ingress with TLS, Tailscale, port-forward), which is obsolete. No tunnel details are added beyond `spec.ingress.cloudflareTunnel` above.
- **Bot-to-desktop API (DECIDED by Simon, 13 Nov 2026, voice call): if one is needed, it will be designed in gRPC.** The API is not designed here.
- **workspace**: git repo, branch, home directory size, VolumeSnapshot schedule. Reproducible bots plus backup and restore for StatefulSets.
- **dataRetention**: transcripts, memory, audit logs. Compliance and disk control.
- **health probes**: liveness and readiness. Lets Kubernetes restart wedged harness processes.
- **rollout strategy plus PodDisruptionBudget, and harness and engine version pinning**. Safe, deliberate upgrades without dropping live sessions.
- **status conditions**: Ready, Suspended, BudgetExceeded, AwaitingApproval. Gives the desktop app and Argo something to show and alert on.
- **tenancy labels**: owner, team, project. Cost attribution and later multi-tenant isolation.
  These sit alongside the already-decided workload mode (StatefulSet), storageClassName, sandbox provider/isolation/egress, capability profile and ProviderProfile reference. The draft may refine field names and shapes, but must not drop any of these or make them optional. (Note for stress-testing: gVisor is listed as a runtimeClassName value, while the survey's requireOwnKernel policy rejects gVisor as the isolation boundary; the draft should reconcile this, e.g. via capability profiles.)

## 7. Smoke test definition (goal)

A minimal end-to-end run on our servers.com cluster that proves the loop:

1. Operator image built and published to our internal Zot (internal distribution only), referenced through the generic image registry setting; deployed via Argo CD (branch/overlay, not main, until approved).
2. One Agent CR (StatefulSet, PVC on a supplied storageClassName) running one engine (Claude Code or Hermes) inside the chosen sandbox runtime, deny-all egress plus allowlist via Cilium/Envoy, secrets from 1Password Connect.
3. Desktop app (the new app; [REMOVED 2026-11-13: depended on T3 (T3 fork dev build as the desktop app) — needs a new decision]) connects to that bot, sends a task, shows streamed progress and subagents, raises a pending approval, and completes after an explicit approval.
4. Voice front end can issue the task and read back the result, but cannot approve by itself.

### 7a. Kind (Kubernetes in Docker) — supported local/dev cluster type (DECIDED by Simon 13 Nov 2026)

- Kind is a supported local and dev cluster type alongside servers.com, EKS, AKS, GKE and the others, with its own **platform capability profile** in the CRD/platform settings.
- Likely limits the profile must encode: default CNI kindnet does NOT enforce NetworkPolicy (recommend installing Cilium or Calico; without it the air-gapped default cannot be enforced and the operator should refuse or warn); LoadBalancer and Ingress need extra setup (cloud-provider-kind, MetalLB or an ingress controller); no GPU by default; storage is local-path only; gVisor/Kata runtimes are limited.
- Optional "run the smoke test locally on Kind" path to document in deployment docs: a kind config file; loading images with `kind load docker-image` or a local registry; operator Helm install; a sample bot CR.
- The PRIMARY smoke-test goal stays our servers.com cluster.

## 8. Non-goals (for the smoke test) and deferred roadmap

Deferred / Roadmap: Cloudflare Access/OIDC for tunnel routes; OAuth, OIDC, device-code and browser-login auth for bots (apiKey only for now); self-hosted Claude managed agents (V2); ephemeral pods toggle.
Ephemeral pods; making Zot a customer requirement; self-hosted Claude managed agents; multi-cluster; production HA; AWS anything; public registry publishing; merging to main.

### 8a. Prime Agent webhook gap — FUTURE IMPLEMENTATION (documented in full; out of smoke-test scope)

1. **Gap:** Prime Agent (ad16133) has no HTTP server — only a local Unix socket (daemon mode) and ACP over stdio (`prime-agent --mode acp`).
2. **Comparison:**
   | Engine | Native inbound webhooks | |---|---|
   | Hermes | Native webhook adapter, port 8644, /webhooks/<route>, per-route HMAC, pinned signature schemes (generic/github/gitlab/linear), event and payload filters, script transforms, prompt templates (platforms.webhook or WEBHOOK_ENABLED/WEBHOOK_PORT/WEBHOOK_SECRET). |
   | OpenClaw | Gateway /hooks (/hooks/wake, /hooks/agent, hooks.mappings), off by default, dedicated bearer token (hooks.token), allowedAgentIds, Idempotency-Key (hooks.enabled, hooks.path). |
   | Prime | None — needs the shim. |
3. **Recommended shim design:** a small receiver container alongside the Prime pod, injected by the operator only when spec.webhooks.enabled is true AND the engine is prime. Config generated from spec.webhooks: per-webhook route matching (path, method, optional event-type header and filters); verification order = source allowlist -> API key header -> provider HMAC signature with timestamp replay window -> body-size and rate limits; payload-to-prompt template; idempotency-key dedupe; forward to Prime by opening or reusing an ACP session (session/new or session/prompt) over stdio or the local socket. Returns 202 with a runId, optional wait-for-completion mode; status, metrics and audit logging; dead-letter path on failure.
4. **CRD mapping:** the same spec.webhooks and spec.ingress.cloudflareTunnel fields apply to all three engines; the operator renders them into Hermes routes, OpenClaw hooks.*, or shim config, so customers configure webhooks identically regardless of engine.
5. **Open questions:** session reuse vs a new session per event; concurrency limits (per webhook, per bot); others the draft identifies.

## 9. Known risks / things to stress-test

- "Ultra code" mode semantics are unverified.
- Kata + PVC + storage class compatibility on servers.com nodes (nested virt / /dev/kvm availability).
- Envoy DLP scope and its interaction with Cilium FQDN policy.
- ToolHive + OpenConnector maturity.
- Mini reachability is intermittent; long headless runs may drop.
- Speed-over-cost may burn Cursor credit quickly in fallback.
