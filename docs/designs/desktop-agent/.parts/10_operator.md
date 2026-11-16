### System overview

The operator turns one `Agent` object into one isolated, long-lived bot. Everything a bot may reach sits behind two choke points that are outside the guest: the egress proxy and the MCP gateway. The network posture is decided: air-gapped by default, with no inbound and no outbound traffic unless explicitly allowed. The diagram shows the drafting baselines for what is still open (Decisions 1, 2, 3, 8, 19, 22).

```text
 Mac Mini                                   servers.com cluster
+---------------------------+   Decision 15   +--------------------------------------------------------------+
| T3 desktop (dev build)    |  network path   | ns agents-system                                             |
|  voice front end          |---------------->|  agent-operator (controllers: Agent, ProviderProfile,        |
|  remote environment = bot |  HTTPS + WS     |    PlatformProfile)          reads Secrets here only         |
+---------------------------+        |        |  egress proxy (Envoy): allowlist, DLP, credential injection  |
                                     |        |  Secrets  <-- 1Password operator <-- OnePasswordItem         |
                                     |        +------^----------------------------------+--------------------+
                                     |               | only allowed egress              | allowlisted hosts
                                     v               |                                  v
                        +------------------------------------------------+        model provider,
                        | ns <tenant>          Agent --> StatefulSet (1) |        git host, registries
                        |  NetworkPolicy default-deny (both directions)  |
                        |  CiliumNetworkPolicy: DNS + proxy + gateway    |
                        |  +------------------------------------------+  |      +---------------------------+
                        |  | pod bot-0   RuntimeClass kata (own kernel)|  |----->| ns toolhive-system        |
                        |  |  container harness: t3 serve + engine CLI |  | MCP  |  ToolHive operator + proxy |
                        |  |  PVC /data (T3 home, engine home, repo)   |  |      |  OpenConnector (backend)   |
                        |  +------------------------------------------+  |      +---------------------------+
                        +------------------------------------------------+
   ns onepassword: 1Password Connect server + 1Password operator      ns argocd: Argo CD (syncs all of the above)
   internal registry (ours only): operator and bot images, reached through the generic registry setting
   cluster-scoped: PlatformProfile, RuntimeClass kata, baseline deny policy
```

| Component                           | What it does                                                                                 | New or existing                        | Namespace                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------- |
| T3 desktop dev build                | Thread UI, approvals, voice front end; adds the bot as a remote environment                  | Existing, modified                     | Mac Mini                  |
| agent-operator                      | Reconciles `Agent`, `ProviderProfile`, `PlatformProfile`; renders and owns the child objects | New                                    | `agents-system`           |
| `PlatformProfile`                   | Declares what the cluster can enforce                                                        | New (CRD)                              | cluster-scoped            |
| `ProviderProfile`                   | Model provider endpoint, models, Secret reference                                            | New (CRD)                              | `agents-system` or tenant |
| Bot StatefulSet pod                 | Runs the harness (T3 server) and the engine CLI under Kata, with one PVC                     | New (rendered)                         | tenant namespace          |
| NetworkPolicy + CiliumNetworkPolicy | Default deny in both directions; allow DNS, proxy, MCP gateway                               | New (rendered); Cilium existing        | tenant namespace          |
| Egress proxy (Envoy)                | Host allowlist, DLP, credential injection for outbound calls                                 | New                                    | `agents-system`           |
| ToolHive                            | MCP gateway: one authenticated proxy per MCP server                                          | New install                            | `toolhive-system`         |
| OpenConnector                       | Connector backend behind ToolHive                                                            | New install                            | `toolhive-system`         |
| 1Password Connect + operator        | Turns `OnePasswordItem` objects into Kubernetes Secrets                                      | Per CUJ 1 assumed present (unverified) | `onepassword`             |
| Kata Containers                     | RuntimeClass giving each pod its own guest kernel                                            | New install (KVM on nodes unverified)  | `kube-system`             |
| Argo CD                             | Syncs operator chart, proxy, profiles, sample Agent from a branch overlay                    | Existing                               | `argocd`                  |
| Internal registry                   | Holds our operator and bot images                                                            | Existing                               | internal only             |

Namespace names other than `toolhive-system` (the chart default) are placeholders.

### Workload: what the operator creates for one Agent

Weak points first.

1.  **Kata does not support `subPath`** (Kata limitations document). One PVC cannot be split across three mount paths the usual way. The design mounts the PVC once at `/data` and points each program at a directory under it with environment variables. ConfigMaps are mounted as whole directories for the same reason.
2.  **The brief says only Prime needs a writable config.** Hermes also writes to its own `config.yaml` ("always allow" appends to `command_allowlist`). So Hermes gets the same init-container copy as Prime. A side effect that helps Decision 13: the operator's copy overwrites the engine's self-granted allowlist on every restart.
3.  **A PodDisruptionBudget on a single replica blocks node drains.** It is rendered only when `rollout.podDisruptionBudget.enabled` is true.

| Child object                                         | Purpose                                                                                                   | Notes                                                                                                                                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| StatefulSet, `replicas: 1`                           | The bot pod, `runtimeClassName` from `sandbox.isolation`                                                  | `volumeClaimTemplates` with `storage.storageClassName`; `persistentVolumeClaimRetentionPolicy: Retain/Retain`; `automountServiceAccountToken: false`                                |
| Headless Service                                     | Stable pod identity for the StatefulSet                                                                   |                                                                                                                                                                                     |
| Client Service (ClusterIP)                           | Port 3773 for the desktop connection                                                                      | Only when `exposure` is on; it is off by default                                                                                                                                    |
| ServiceAccount, Role, RoleBinding                    | Per-bot identity; Role is empty unless `identity` grants rules                                            |                                                                                                                                                                                     |
| NetworkPolicy                                        | Default deny, ingress and egress (decided: air-gapped by default)                                         | Created before the StatefulSet. Ingress rules are added only for the routes created by `exposure`, `webhooks` and the tunnel                                                        |
| CiliumNetworkPolicy                                  | Default deny in both directions; DNS, proxy and gateway allows; `toFQDNs` where used                      | Only when the `PlatformProfile` reports Cilium                                                                                                                                      |
| PodDisruptionBudget                                  | Opt-in                                                                                                    | See weak point 3                                                                                                                                                                    |
| ConfigMap: engine config                             | Hermes YAML; OpenClaw JSON5; Prime JSON; Claude Code settings JSON                                        | See below                                                                                                                                                                           |
| ConfigMap: T3 policy                                 | `/etc/t3code/policy.json`                                                                                 | Pins runtime mode, `clients: ["remote"]`, provider launch settings                                                                                                                  |
| HTTPRoute or Ingress (desktop)                       | Desktop path, per `exposure` and the profile                                                              | Opt-in. TLS ends at the route; must preserve `Host` and `X-Forwarded-Proto`; WebSocket on `/ws`                                                                                     |
| HTTPRoute or Ingress (one per enabled webhook)       | Inbound webhook path from `spec.webhooks`                                                                 | Only when `webhooks.enabled`; each adds one NetworkPolicy ingress rule from its gateway                                                                                             |
| cloudflared Deployment or sidecar                    | Runs the tunnel from `spec.ingress.cloudflareTunnel`                                                      | Only when the tunnel is enabled; routes only the enabled webhook paths; has its own NetworkPolicy (egress to the tunnel endpoints) and one ingress rule on the bot from cloudflared |
| VolumeSnapshot                                       | Created on the `workspace` / `backup` schedule                                                            | Labelled, not owned, when `deletionPolicy: Retain`                                                                                                                                  |
| Secret: desktop credential (referenced, not created) | The scoped API key from `spec.auth` (`secretRef`, synced from 1Password), sent as a bearer token over TLS | Never mounted into the bot. The T3 server only issues its own bearer sessions and takes no pre-set key, so how this key maps onto it is Decision 63                                 |

Webhooks and the tunnel are both off by default. This part covers only the objects above and their network rules: a webhook route admits traffic from its gateway (or from cloudflared) to the webhook port and nothing else, and a tunnel opens no inbound port on the cluster because cloudflared dials out. The webhook design, the per-engine rendering and the Prime Agent webhook gap are in the webhooks part (`.parts/12_webhooks.md`).

Every child carries a controller owner reference to the `Agent` (except retained PVCs and snapshots) and the labels `agents.kaseonedge.dev/agent`, `/managed: "true"`, and `/owner`, `/team`, `/project` copied from `spec.tenancy`. Pod template annotations carry a hash of each rendered ConfigMap so a config change rolls the pod.

Engine config handling:

| Engine      | Format | Mount                                                                                          | Why                                                                     |
| ----------- | ------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Claude Code | JSON   | Read-only at `/etc/claude-code/` as managed settings                                           | The engine cannot override managed settings                             |
| OpenClaw    | JSON5  | Read-only; `OPENCLAW_CONFIG_PATH` plus `OPENCLAW_CONFIG_READONLY=1` in the process environment | Documented read-only mode; state directory stays on the PVC             |
| Hermes      | YAML   | Init container copies to `HERMES_HOME` on the PVC                                              | Hermes writes to its config at run time                                 |
| Prime Agent | JSON   | Init container copies to a writable directory on the PVC                                       | Prime writes to it; directory path and override variable are unverified |

PVC layout (one volume, mounted at `/data`):

| Path              | Set by        | Contents                                                                                                                                                   |
| ----------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/data/t3`        | `T3CODE_HOME` | `userdata/statev2.sqlite` (events, projections, sessions), `settings.json`, `secrets/`, `environment-id`, `attachments/`, `logs/`; `worktrees/`, `caches/` |
| `/data/home`      | `HOME`        | Provider CLI credentials and state: `.claude/`, `.claude.json`, `.hermes/`, OpenClaw state directory, Prime sessions and kernel snapshots                  |
| `/data/workspace` | harness `cwd` | Git checkout of `spec.workspace.repo` at `spec.workspace.branch`                                                                                           |
| `/tmp`            | emptyDir      | Scratch; needed because the root filesystem is read-only                                                                                                   |

`environment-id` is the bot's identity to every client. If it is lost, the desktop sees a new environment and the saved connection is orphaned. It therefore lives on the PVC and must survive restarts, suspends and image upgrades. The harness runs `t3 serve` as PID 1 with an explicit `--host 0.0.0.0`; ingress is limited by the NetworkPolicy, not by T3's private-network filter. Readiness and liveness probe `GET /.well-known/t3/environment`, because the server has no health endpoint.

#### Decision 3: Plain StatefulSet versus kubernetes-sigs/agent-sandbox `Sandbox` as the workload object (OPEN)

Why this is open: the brief says "StatefulSets by default". The survey calls agent-sandbox the "default control plane" and says Kata runs "via kubernetes-sigs/agent-sandbox". Both cannot be the object the operator renders.

|            | Option A: StatefulSet rendered directly                                                                                                                       | Option B: agent-sandbox `Sandbox`                                                                                                                                                                                                                                                                       | Option C: Per provider                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Mechanism  | The operator renders a StatefulSet with `replicas: 1` and `volumeClaimTemplates`. Suspend is scale to 0. TTL and max runtime are operator timers              | The operator renders a `Sandbox` (`agents.x-k8s.io/v1beta1`, v1.0.11) with `podTemplate`, `volumeClaimTemplates`, `shutdownTime`, `operatingMode: Suspended`. That controller owns the pod and PVC. Its `SandboxTemplate` network management must be `Unmanaged` so our policies apply                  | StatefulSet for `kata`; the provider's own object for others (`Sandbox` or OpenSandbox `BatchSandbox`) |
| Trade-offs | Matches the brief. No extra controller. Rolling updates, ordinals and PVC retention policy come from Kubernetes. Suspend, TTL and snapshots are ours to write | Suspend, TTL and warm pools already exist. A second controller and CRD set to install and upgrade (Helm does not upgrade its CRDs). `volumeClaimTemplates` are immutable there. The v1beta1 type has no `replicas` field, so there is no StatefulSet underneath and the brief's wording no longer holds | Each provider gets its natural object. Two or three render paths and status mappings                   |
| Fails when | Warm pools or claim-style allocation are wanted later                                                                                                         | agent-sandbox changes API or its default `Managed` network policy (public internet egress allowed) is left on by mistake                                                                                                                                                                                | A feature must behave the same on every provider                                                       |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B replaces `internal/render/statefulset.go` with a `Sandbox` renderer, removes most of `agent_lifecycle.go`, and adds an install dependency. Option C adds a render path per provider behind `internal/sandbox/`.

#### Decision 2: Which part of a bot runs where: StatefulSet pod versus sandbox provider, and which providers are implemented first (OPEN)

Why this is open: a StatefulSet with a PVC is a pod on our cluster. E2B and OpenSandbox create sandboxes through an API, somewhere else. The brief lists all three as in scope and does not say which process lives where.

|            | Option A: Whole bot in the pod                                                                                                                                                                                                                        | Option B: Split harness and execution                                                                                                                                                                                                                                                                                                                                                                                                                                 | Option C: Whole bot in the provider sandbox                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Harness, engine and tool execution all run in the Kata-isolated StatefulSet pod. `provider: kata` is the only provider implemented. `opensandbox` and `e2b` stay in the interface and are rejected at validation with reason `ProviderNotImplemented` | The StatefulSet pod holds harness, state and PVC. The engine's shell and file tools run in a remote sandbox created through the provider API, with its own deny-all egress                                                                                                                                                                                                                                                                                            | The provider sandbox runs harness and engine. The StatefulSet is a thin proxy that forwards the desktop connection and syncs state to the PVC |
| Trade-offs | One place for the workspace. One egress policy. Nothing to build per provider for the smoke test. The in-scope remote providers are not exercised                                                                                                     | Untrusted code runs away from the bot's state and session token. Needs each engine to support a remote execution backend: Hermes documents `docker`, `modal` and `daytona` terminal backends (and skips its dangerous-command checks on them); an E2B or OpenSandbox backend for Hermes is unverified; Claude Code, OpenClaw and Prime Agent remote execution is unverified (Prime's only tool is a local kernel). The workspace lives in two places and needs a sync | Uses provider features (pause with memory, snapshots). State sync is new code. Two network hops for the desktop                               |
| Fails when | A customer has no KVM nodes and wants E2B Cloud                                                                                                                                                                                                       | The engine has no remote backend, or file sync loses edits                                                                                                                                                                                                                                                                                                                                                                                                            | The provider caps runtime or cannot attach a durable volume                                                                                   |

Provider facts for Option C (`research_infra.md` item 9): E2B caps continuous runtime at 24 hours on Pro (1 hour on Hobby), reset only by pause and resume; pause disconnects clients; volumes are in private beta. It cannot hold an always-on process with a persistent volume today. OpenSandbox accepts `timeout: null` (no expiry) and a `pvc` volume backend (field schema unverified), and is self-hosted on Kubernetes, so it can in principle. On that path the sandbox is a Kata pod on our own cluster created by a different controller, which makes Option C with OpenSandbox close to Decision 3 Option C.

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds real `opensandbox.go` and `e2b.go` clients, per-engine backend config in `engineconfig.go` and a workspace sync. Option C adds a proxy container, a state-sync component and a second image layout.

### Controllers and the reconcile loop

| Controller        | Reconciles                                 | Also watches                                                                                                                                               |
| ----------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Agent`           | One bot                                    | Owned children; `ProviderProfile` and `PlatformProfile` (mapped to the Agents that reference them); Secrets in `agents-system` by name, for existence only |
| `ProviderProfile` | Conditions `CredentialsAvailable`, `Ready` | The referenced Secret                                                                                                                                      |
| `PlatformProfile` | `status.detected`, `status.effective`      | CRDs, RuntimeClass, StorageClass, VolumeSnapshotClass                                                                                                      |

`Agent` reconcile:

```text
 1. Fetch the Agent. Not found: stop.
 2. Deleting: run the cleanup steps (api-machinery part), remove the finalizer, stop.
    Otherwise add the finalizer.
 3. Resolve PlatformProfile and ProviderProfile. Missing or not Ready:
    Ready=False (PlatformProfileNotFound | ProviderProfileNotReady), requeue.
 4. Capability check (internal/policy) and provider.Validate(agent, platform).
    Unsupported: Degraded=True with the field path in the message. Never render a weaker variant.
    On a cluster whose CNI does not enforce NetworkPolicy (Kind with kindnet) the operator refuses
    or warns, as that cluster's PlatformProfile says (see the Kind part).
 5. Image: apply registry rewrite, resolve tag to digest, verify per Decision 14.
    ImageVerified=True|False. False stops here.
 6. Render all children in memory (internal/render, internal/egress, internal/mcp).
 7. Server-side apply, field manager "agent-operator", force conflicts on owned fields, in this order:
    a. ServiceAccount, Role, RoleBinding, ConfigMaps
    b. NetworkPolicy, CiliumNetworkPolicy, proxy listener and allowlist for this bot
    c. Read back (b) from the API server. Set EgressEnforced=False (PolicyApplied, not yet proven).
    d. Services, PodDisruptionBudget
    e. StatefulSet (replicas 0 if spec.suspend or a lifecycle rule says so)
    f. HTTPRoute or Ingress
 8. Wait for the pod: init containers done, readiness probe passing. SandboxReady reflects RuntimeClass
    and node. The egress-check init container's result sets EgressEnforced=True.
 9. Make the spec.auth API key usable at the bot: scopes, expiry, rotation (mechanism: Decision 63).
10. Write status: conditions, endpoint, versions (harness, engine, image digest), volume, usage,
    lastActivityTime, observedGeneration. Requeue for the nearest lifecycle deadline.
```

**The pod must never start before its deny rules exist.** In Cilium an endpoint is default-allow until some policy selects it, so a pod created with no policy has open egress. Three measures, in order of strength:

1.  A static baseline policy ships with the operator chart and selects every pod labelled `agents.kaseonedge.dev/managed: "true"` with no allow rules. It exists before any `Agent` does, so a bot pod is selected the moment it is created, whatever the reconcile order. (Exact CiliumClusterwideNetworkPolicy form unverified; a per-namespace NetworkPolicy created with the first Agent in a namespace is the fallback.)
2.  Step 7 applies the per-bot policies and reads them back before the StatefulSet. Policies select by label, so they do not need the pod to exist.
3.  The first init container, `egress-check`, opens a connection to a canary Service in `agents-system` that is never on any allowlist. If the connection succeeds, the init container fails and the engine never starts. This is the only evidence behind `EgressEnforced=True`; without it the condition would report intent, not fact. Whether Cilium finishes programming an endpoint before the pod's first packet is unverified, which is why measure 3 exists.

Lifecycle sub-loops, all driven by requeue deadlines:

| Sub-loop          | Trigger                                                                           | Action                                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Idle suspend      | `now - status.lastActivityTime > lifecycle.idleSuspendAfter` and no turn running  | Scale to 0, keep the PVC, `Suspended=True` reason `Idle`                                                                  |
| Resume            | `spec.suspend` cleared, or a resume request from the desktop through the operator | Scale to 1; same PVC, same `environment-id`                                                                               |
| TTL               | `creationTimestamp + lifecycle.ttl`                                               | Suspend, then apply `deletionPolicy`                                                                                      |
| Max runtime       | Pod running longer than `lifecycle.maxRuntime`                                    | Suspend, `Suspended=True` reason `MaxRuntimeExceeded`. A restart interrupts running turns; they are retired, not replayed |
| Snapshot schedule | Cron from `workspace` / `backup`                                                  | Create a VolumeSnapshot                                                                                                   |
| Retention pruning | After each snapshot; daily for `dataRetention`                                    | Delete snapshots beyond retention; ask the harness to prune (see Observability)                                           |
| Budget mirror     | Usage poll (Decision 12)                                                          | `status.usage`, `BudgetExceeded`                                                                                          |
| Approval mirror   | Harness pending-request state (Decision 13)                                       | `AwaitingApproval`                                                                                                        |

A scaled-to-zero bot cannot be woken by the desktop connecting to it, because nothing is listening. Resume has to go through the Kubernetes API or the operator.

| Failure                                      | Detected how                 | Condition and reason                                                 | Automatic action                                              |
| -------------------------------------------- | ---------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------- |
| Profile missing or not ready                 | Step 3                       | `Ready=False` / `PlatformProfileNotFound`, `ProviderProfileNotReady` | Requeue; running pod untouched                                |
| Capability not effective                     | Step 4                       | `Degraded=True` / `CapabilityMissing`                                | New bots do not start; running bots per Decision 40           |
| Provider cannot honor own kernel or deny-all | `Validate`                   | `Degraded=True` / `ProviderCannotEnforce`                            | Stop; never fall back                                         |
| Image fails verification                     | Step 5                       | `ImageVerified=False`                                                | No StatefulSet change                                         |
| Policy apply fails                           | Step 7b                      | `EgressEnforced=False` / `PolicyApplyFailed`                         | StatefulSet not applied                                       |
| Egress check fails                           | Init container exit code     | `EgressEnforced=False` / `EgressOpen`                                | Pod never reaches the engine; scale to 0 after three attempts |
| PVC unbound                                  | PVC phase                    | `Progressing=False` / `VolumePending`                                | Requeue                                                       |
| Quota refusal                                | StatefulSet events           | `Progressing=False` / `QuotaExceeded`                                | Requeue                                                       |
| Kata pod will not start (no KVM, bad class)  | Pod `FailedCreatePodSandBox` | `SandboxReady=False` / `RuntimeUnavailable`                          | Requeue with backoff                                          |
| Harness not ready                            | Readiness probe              | `Ready=False` / `HarnessNotReady`                                    | Kubelet restarts on liveness failure                          |
| Desktop credential cannot be set up          | Step 9 error                 | `Ready=False` / `AuthSetupFailed`                                    | Retry with backoff                                            |
| Budget exceeded                              | Decision 12 meter            | `BudgetExceeded=True`                                                | Per Decision 12                                               |

### Sandbox provider interface

```go
// Pseudocode. One implementation per spec.sandbox.provider value.
type Provider interface {
    Name() string
    Capabilities() Capabilities            // OwnKernel, DenyAllEgress, FQDNAllowlist, CIDRAllowlist,
                                           // SecretInjection, Pause, Snapshot, PersistentVolume, MaxRuntime
    Validate(agent, platform) []FieldError // every field the provider cannot honor, by path
    Render(agent, platform) ([]Object, error)   // in-cluster objects: pod-shape patches, policies
    EnsureRemote(ctx, agent) (RemoteState, error) // create or adopt the remote sandbox; no-op for kata
    Suspend(ctx, agent) error
    Resume(ctx, agent) error
    Delete(ctx, agent) error               // called from the finalizer
    Status(ctx, agent) (SandboxStatus, error)
}
```

Mapping rule, taken from the survey: if a provider cannot honor `requireOwnKernel` or deny-all egress, `Validate` returns an error and the reconcile stops. The operator never opens the network and never falls back to a shared kernel. The same applies to `network.secretInjection` when a credential is required.

|                         | `kata`                                                                         | `opensandbox`                                                                                                                               | `e2b`                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Isolation               | Guest kernel per pod through a Kata RuntimeClass                               | Own kernel only when pinned to `kata` or `kata-fc` on its Kubernetes container path; runc and gVisor modes rejected                         | Firecracker microVM, always                                                                                        |
| Deny-all plus allowlist | NetworkPolicy default deny; CiliumNetworkPolicy `toFQDNs` or proxy-only egress | `networkPolicy.defaultAction: deny` with `dns+nft`; attached only if the create request includes a policy, so the provider always sends one | `allowInternetAccess: false`, then `allowOut` domains and CIDRs; domain rules cover ports 80 and 443 only, no QUIC |
| Secret injection        | None in Kata; comes from our egress proxy                                      | Credential Vault (needs `dns+nft` and TLS intercept)                                                                                        | Egress proxy header transforms, public beta, 10 domains per sandbox                                                |
| Pause and snapshot      | No checkpoint in Kata; suspend is scale to 0; CSI VolumeSnapshot               | `/pause`, `/resume`, snapshots; meaning differs per backend                                                                                 | Pause keeps memory; snapshots                                                                                      |
| Known limits            | Needs KVM; no `subPath`; no `hostNetwork`; MTU caveat with tunnels             | Does not emit NetworkPolicy; server is single replica; Go SDK exists                                                                        | 24 h continuous on Pro; volumes private beta; no official Go SDK (REST)                                            |
| Smoke-test status       | Implemented                                                                    | Stub                                                                                                                                        | Stub                                                                                                               |

`gvisor` is a `runtimeClassName` value under provider `kata`'s pod path, allowed only when the `PlatformProfile` turns the own-kernel rule off (Decision 4). Other surveyed providers (Daytona, Modal, Prime sandboxes, Edera, Microsandbox, Unikraft and the rest): reserved, not implemented.

### Egress: default deny, allowlist, proxy, DLP

Decided posture: air-gapped by default. Default-deny NetworkPolicy and CiliumNetworkPolicy in both directions, egress only through the explicit allowlist and the Envoy proxy, `exposure` off by default. What is still open is how the proxy is built and how deep it inspects (Decision 8).

Weak point: the brief treats "Cilium FQDN policy" and "Envoy proxy with DLP" as two layers that add up. They do not compose the way the brief implies. The mechanism, in order:

1.  **NetworkPolicy default deny** for ingress and egress on the bot pod. Ingress to the bot is allowed only from the routes created for `exposure`, `webhooks` and the tunnel. With all three off, the bot accepts no connections.
2.  **CiliumNetworkPolicy.** Either (a) DNS to kube-dns through Cilium's DNS proxy plus `toFQDNs` for the allowlist, or (b) egress only to the egress proxy and the MCP gateway. `toFQDNs` does nothing without an L7 DNS rule, allows by resolved IP (so shared CDN addresses over-allow), and is capped at 50 addresses per name.
3.  **Envoy egress proxy.** The bot gets `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` from `spec.proxy`. Envoy's dynamic forward proxy resolves the name and connects. Envoy's documentation warns that a forward proxy is an SSRF path to loopback, link-local and private ranges, so the proxy config carries a default-deny RBAC filter.
4.  **DLP** on what the proxy can see.
5.  **Credential injection** at the proxy for requests it terminates.

Hard interactions:

- **Explicit proxy hides the destination from Cilium.** With `HTTPS_PROXY`, the pod only ever connects to the proxy. A `toFQDNs` rule on the bot pod matches nothing useful. The domain allowlist must be enforced in the proxy. A second `toFQDNs` policy on the proxy pod's own egress is the backstop, sized to the union of all bots' allowlists. In this mode the bot needs DNS only for in-cluster names, and the DNS rule can be limited to those, which also closes DNS tunnelling.
- **Per-bot rules on a shared proxy need a bot identity the guest cannot forge.** The design gives each bot its own listener port on the proxy, and the bot's CiliumNetworkPolicy allows only that port. Cilium enforces this outside the guest.
- **HTTPS bodies are opaque.** A CONNECT tunnel passes TLS through. The proxy sees host, port, byte counts and timing. Body inspection and header injection need the proxy to terminate TLS with an internal CA that the bot trusts (`spec.trust`). Envoy has no upstream filter that mints a certificate per destination on demand (only an experimental proof of concept was found), so interception means one configured certificate per allowlisted host. Clients that pin certificates will fail.
- **Non-HTTP traffic cannot be proxied this way.** Git over SSH and raw TCP need a CIDR or `toFQDNs` rule on the bot pod, or stay blocked. The baseline blocks them and uses git over HTTPS.
- **Cilium's own Envoy cannot inject credentials.** The cilium-envoy build compiles out `credential_injector` and `lua`. It does include `ext_proc` and `ext_authz`.

Kata notes. Policy is enforced on the pod's network namespace on the host, outside the guest VM, so root inside the guest cannot change it. Kata copies the device MTU and ignores the route MTU, so tunnel overhead drops packets; the documented fix is an init container with `NET_ADMIN` that lowers the route MTU, which conflicts with "drop all capabilities" for that one init container, or a lower cluster MTU. With kube-proxy replacement, Cilium needs `socketLB.hostNamespaceOnly=true`. All three are unverified on our cluster.

#### Decision 8: Egress proxy topology and how far TLS interception / DLP goes (OPEN)

Why this is open: "tool credentials injected at the proxy, never in the guest" is only fully true for HTTPS APIs if the proxy terminates TLS, and that brings a CA, per-host certificates and broken pinned clients.

|            | Option A: Shared Envoy, no interception                                                                                                                                                                                                                                                                                                                                | Option B: Shared Envoy with TLS interception                                                                                                                                                                                          | Option C: Cilium only for the smoke test                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Mechanism  | One Envoy Deployment per cluster (or per namespace), one listener per bot. Bots use `HTTPS_PROXY`. Allowlist by CONNECT host and SNI. DLP is metadata only: destination, bytes, rate. Credentials are injected only on plain-HTTP requests and on reverse routes: the bot calls `http://<proxy>/<provider>/...`, the proxy adds the header and originates TLS upstream | Same gateway. For allowlisted hosts the proxy terminates TLS with a certificate from an internal CA, runs `ext_proc` over request bodies for DLP, and uses `credential_injector` for headers                                          | No separate proxy. `toFQDNs` on the bot pod plus Cilium's built-in Envoy for L7 method and path rules. Standalone proxy and DLP come later                                                       |
| Trade-offs | No CA in the guest, no broken clients. Reverse routes work only for clients with a configurable base URL. A tool that talks straight to an HTTPS API (`gh`, `npm publish`) still needs its token in the guest or cannot run                                                                                                                                            | The only option that delivers proxy-side credentials and body DLP for arbitrary HTTPS APIs. A CA key to protect; a certificate per host; an `ext_proc` service to write and run; body buffering limits; streaming responses need care | Least to build. No credential injection at all (compiled out), so Decision 22 Option A is not available. Allow-by-IP weaknesses. Cilium TLS interception needs a certificate per destination too |
| Fails when | A secret leaves inside an allowed HTTPS request body; the proxy cannot see it                                                                                                                                                                                                                                                                                          | A client pins certificates, or uses HTTP/3, or the CA key leaks                                                                                                                                                                       | Any tool credential must stay out of the guest                                                                                                                                                   |

Build-versus-adopt input, no ranking: agentgateway (v1.7.0, Apache-2.0, Linux Foundation) packages egress credential injection, MCP auth and guardrails with Kubernetes CRDs, but does not mention TLS interception. Envoy AI Gateway (v1.2.1, Apache-2.0) is a reverse gateway for LLM and MCP traffic with credential injection (`BackendSecurityPolicy`); it covers the reverse-route half of Option A and is not a general forward proxy. kgateway (v2.5.2) is the control plane agentgateway split from. Any of them could replace hand-written Envoy config in Options A or B.

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds a CA issuer, per-host certificates, an `ext_proc` DLP service and trust-bundle rendering. Option C deletes the proxy chart and `internal/egress/` proxy rendering, and forces Decision 22 to Option B or C.

#### Decision 22: How the model provider credential reaches the engine given "secrets never mounted into Kata pods" (OPEN)

Why this is open: the engine cannot call a model without a credential. The kubelet can only mount a Secret from the pod's own namespace, and the brief forbids both the mount and the namespace.

|            | Option A: Placeholder key plus proxy swap                                                                                                                                                                                                                                                                                                                                                              | Option B: Short-lived per-bot key, mounted                                                                                                                                 | Option C: Mounted Secret as a documented exception                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The engine is configured with a placeholder key and a base URL that points at the proxy's reverse route (or an LLM gateway). The proxy replaces the header with the real key from `agents-system`. `ProviderProfile.spec.injection.mode: proxy-header`                                                                                                                                                 | The controller mints a key with a short expiry or narrow scope and writes it to a Secret in the bot's namespace, mounted as an environment variable                        | The real key is copied to the bot's namespace and mounted. Tool credentials still go through the proxy                                                                  |
| Trade-offs | The real key never enters the guest. Needs a base URL override per engine: Hermes has `providers.*` and `custom_providers`, and its exact base-URL key is unverified; Claude Code's `ANTHROPIC_BASE_URL` is not covered by `research_engines.md` and is unverified here; OpenClaw and Prime Agent are unverified. T3's managed policy can pin the variable per provider (`limits.providers.instances`) | Breaks the letter of "never mounted". Leak is bounded by expiry. Needs a provider API that issues scoped or expiring keys; whether each model vendor has one is unverified | Works with every engine today. A compromised bot holds a long-lived key. The Secret must exist in the tenant namespace, so "controller/gateway namespace only" is false |
| Fails when | An engine ignores the base URL for some calls, or validates the key format locally                                                                                                                                                                                                                                                                                                                     | The vendor has no key-minting API                                                                                                                                          | The bot is compromised                                                                                                                                                  |

**Subscription login.** Claude Code signed in with a subscription stores OAuth credentials under the user's HOME, which is `/data/home` on the PVC. That is a secret at rest in the guest, refreshed by the engine itself, and no option above removes it. It also ends up in every VolumeSnapshot. The choices are to forbid subscription login for cluster bots (API key through the proxy only) or to accept it as a named exception and exclude it from snapshots where the storage driver allows. This sits inside Decision 22; the baseline forbids it.

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds a key-minting client per vendor and a rotation loop. Option C adds a Secret copy step, wider operator RBAC, and a pod roll on Secret hash change.

### Secrets flow

```text
1Password vault item
   -> 1Password Connect server (in-cluster cache)
   -> 1Password operator watches OnePasswordItem (spec.itemPath) in agents-system
   -> Kubernetes Secret, same name as the OnePasswordItem
   -> referenced as {name, key} by ProviderProfile.spec.credentials.secretRef and by the egress proxy
```

Facts: the operator CRD is `onepassword.com/v1` `OnePasswordItem`; it polls every 600 seconds by default (`POLLING_INTERVAL`); `AUTO_RESTART` is off by default and its documentation names only Deployments. The egress proxy is a Deployment, so auto-restart can roll it; restart support for StatefulSets is unverified, and under Decision 22 Option A no bot mounts a Secret anyway. A rotated key reaches the proxy within one poll interval plus a roll. The operator syncs whole items only.

The design holds no vault item names and no values. The only convention is: a secret reference is a Secret name plus a key, in the namespace of the object that references it.

**Backend swap.** agent-operator never calls a secrets backend. It only checks that a named Secret and key exist. Bitwarden Secrets Manager's `sm-operator` (`BitwardenSecret`, refresh minimum 180 seconds, no auto-restart) produces the same kind of Secret, so it is a drop-in alternative behind the same convention.

Weak point: "controller/gateway namespace only" is really three namespaces. ToolHive reads Secrets from its own namespace (`spec.secrets[]` is same-namespace), so MCP credentials need `OnePasswordItem` objects in `toolhive-system`. The `spec.auth` key, webhook HMAC keys and tunnel credentials are referenced from the `Agent`, so their Secrets sit in the tenant namespace. They are mounted only into route-side components (gateway filter, cloudflared), never into the bot.

| ServiceAccount                 | May read                                                                                                                                                     | Must not read                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| agent-operator                 | `get` on named Secrets in `agents-system` (existence checks); `get` on the Secrets named by `spec.auth`, `spec.webhooks` and the tunnel in tenant namespaces | Secret values for any other purpose; nothing is logged |
| egress proxy                   | The provider and tool credential Secrets in `agents-system`, mounted as files                                                                                | Tenant namespaces                                      |
| ToolHive proxies               | Secrets in `toolhive-system`                                                                                                                                 | `agents-system`                                        |
| Bot (per-Agent ServiceAccount) | Nothing; token not mounted                                                                                                                                   | Everything                                             |
| 1Password operator             | Writes Secrets in the namespaces it watches                                                                                                                  | n/a                                                    |

What must never happen: a secret value in an `Agent`, `ProviderProfile` or `PlatformProfile`, in a ConfigMap (including rendered engine config and Envoy config, which reference files, not values), in a log line, in an event, or in status. Rendered engine config contains the placeholder key only.

### MCP gateway

ToolHive (v0.65.0, Apache-2.0) installs an operator and CRDs in `toolhive.stacklok.dev/v1beta1`: `MCPServer` (runs a server and a proxy), `MCPRemoteProxy` and `MCPServerEntry` (front an existing endpoint), `VirtualMCPServer` (aggregates several), plus auth and authorization-policy kinds. A client reaches a server at Service `mcp-<name>-proxy`, port 8080, path `/mcp`. A proxy with no auth configuration runs unauthenticated, so the operator always renders one. ToolHive's `permissionProfile` is ignored on Kubernetes, so network isolation of MCP servers is our NetworkPolicy's job too.

**Pointing a bot at the gateway.** The T3 server has no registry of external MCP gateways. It injects only its own per-thread MCP entry, and each provider CLI loads its own MCP config. So `Agent.spec.mcp` is rendered into the engine's own config: Claude Code MCP settings, Hermes `mcp_servers`, OpenClaw `mcp.servers`, Prime `mcpServers`. The CiliumNetworkPolicy gains one allow rule to the gateway Service in `toolhive-system` on port 8080. That traffic is in-cluster and bypasses the egress proxy through `NO_PROXY`.

**Auth weak point.** ToolHive's in-cluster auth mode expects the client to present a projected ServiceAccount token with a per-server audience. The bot has `automountServiceAccountToken: false`. A projected token volume with only the MCP audience gives the bot no Kubernetes API access, but it is a credential in the guest, and whether each engine's MCP client can read a rotating bearer token from a file is unverified.

**OpenConnector.** The research found one authoritative project: `oomol-lab/open-connector`, a self-hostable connector gateway (the README positions it against Composio and Pipedream) with an MCP endpoint at `/mcp` (tools `list_apps`, `search_actions`, `get_action_guide`, `execute_action`), an HTTP action API, runtime tokens, a built-in OAuth 2.1 server, SQLite or PostgreSQL storage and a Helm chart. Credentials stay on its server side, which fits the brief's headless-connector rule. Known issues: the licence after v1.9.4 is a modified Apache-2.0 that requires a commercial licence to offer it as a hosted connector service; credential encryption is on only if a key is supplied; self-hosted OAuth providers need our own OAuth client apps. Unknown: latest version, per-tenant scoping. That this is the project Simon means, and that it sits behind ToolHive as an `MCPRemoteProxy` backend, are inferences. The name needs confirming with Simon.

**Connector UI is headless (decided).** No OpenConnector or Nango connect, auth or catalog widget is used anywhere. The desktop talks to ToolHive and OpenConnector through their API, SDK or MCP endpoints only, and every connector screen is built from affectUI components (see `.parts/31_affectui_connectors.md`).

#### Decision 19: Whether the MCP gateway (ToolHive + OpenConnector) is in the smoke test (OPEN)

Why this is open: the smoke test's four steps do not need a tool call through MCP, and the brief itself lists ToolHive plus OpenConnector maturity as a risk.

|            | Option A: ToolHive + OpenConnector                                                                | Option B: ToolHive with one MCP server                                                                      | Option C: No gateway; schema only                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Mechanism  | Install both. `spec.mcp` renders an `MCPRemoteProxy` to OpenConnector and the engine config entry | Install ToolHive. `spec.mcp` renders one `MCPServer` (a small, credential-free server) and the engine entry | `spec.mcp` exists in the schema and is not acted on; the Agent reports it as unenforced (Decision 6) |
| Trade-offs | Proves the full tool path. Two installs, OAuth client apps, a database, a licence question        | Proves gateway wiring, auth and the policy allow rule. Says nothing about connectors                        | Fastest. The MCP path is untested and the approval layer at the gateway (Decision 13) does not exist |
| Fails when | OpenConnector is not the intended project, or setup stalls the smoke test                         | ToolHive auth cannot work with the engine's MCP client                                                      | A later step assumes the gateway is there                                                            |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A adds an OpenConnector install and an `MCPRemoteProxy` renderer. Option C removes `internal/mcp/` rendering and the ToolHive install.

### Budgets and approvals: enforcement points

A CRD field is not a control. `budgets` caps nothing unless some component sees every model call and can stop the next one. `approvalPolicy` gates nothing unless the gate sits somewhere the engine cannot go around. Two smaller problems: no proxy can count subagents, so `budgets.maxConcurrentSubagents` can only be an engine setting (Hermes has delegation limits; other engines unverified); and Prime Agent has no approval prompts at all, so for Prime only the outside layers exist.

#### Decision 12: Where budgets (tokens, cost, rate limits, subagent count) are enforced (OPEN)

Why this is open: the point that sees every call and the point that is cheapest to build are different.

|            | Option A: Meter at the egress proxy or LLM gateway                                                                                                                                                   | Option B: Meter in the harness                                                                                                                                                                                  | Option C: Both                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Mechanism  | Model calls go through the proxy's reverse route (Decision 22 Option A), where TLS ends. An `ext_proc` service reads usage from responses, keeps per-bot counters, and returns 429 when a cap is hit | The operator polls the bot's T3 server for usage reported by the engine (ACP `usage_update`, Claude Code result messages) and writes `status.usage`. On a cap it suspends the bot                               | Proxy is the hard cap. Harness numbers drive early warnings and the desktop display |
| Trade-offs | The engine cannot under-report or bypass. Needs usage parsing per vendor, including streamed responses, and a price table for cost. Rate limits fit here naturally                                   | No proxy changes. A buggy or compromised engine under-reports. The stop action (scale to zero) is still outside the engine. Cost lags by one poll interval. Whether T3 exposes usage over its API is unverified | Two numbers that can disagree, and both sets of code                                |
| Fails when | A model call does not pass through the proxy (subscription login, a second provider)                                                                                                                 | The engine omits usage, or burns the budget inside one poll interval                                                                                                                                            | The two meters drift and nobody decides which wins                                  |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A adds an `ext_proc` metering service and per-vendor parsers under `internal/budget/`. Option C adds both and a reconciliation rule.

#### Decision 13: Where `approvalPolicy` is enforced (OPEN)

Why this is open: the gate the desktop already renders lives inside the engine's process, and the gates outside the engine cannot see shell commands.

|            | Option A: Engine-native hooks through the harness                                                                                                                                                                                                                                                                                                    | Option B: Choke points outside the engine                                                                                                                                                                                                                                                 | Option C: Both layers                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Mechanism  | The operator pins T3's runtime mode with the managed policy file (`limits.maxRuntimeMode: approval-required`, locked provider launch settings) mounted from a ConfigMap. The engine asks through ACP `session/request_permission` or Claude Code permission callbacks; T3 shows the pending row; the harness state is mirrored to `AwaitingApproval` | The egress proxy holds or refuses requests by destination and method (push, deploy, spend). The MCP gateway gates tool calls. The operator records each pending request and the desktop reads it from the operator                                                                        | A for shell and file writes; B for everything that leaves the pod                         |
| Trade-offs | Uses the UI that exists and is what CUJ 3 tests. T3's default mode is `full-access`, so a missing policy file means no gate at all. T3's own documentation says the limit "is not a sandbox": the engine CLI reads its own config and can be misconfigured. The policy is read only at server start                                                  | The engine cannot bypass it. Shell commands and file writes inside the guest cannot be gated. Without TLS interception the proxy sees hosts, not methods or paths. The fixed status keys have no place for a list of pending requests, so this needs a new status key or a small new kind | Each action class is gated where it can be. Two approval surfaces to merge in the desktop |
| Fails when | The engine is Prime Agent, or the engine's own config is changed from inside the guest                                                                                                                                                                                                                                                               | The action is local (delete the workspace)                                                                                                                                                                                                                                                | A request is held at the proxy and the client times out before the user answers           |

| Action class       | Engine / harness                                                    | Egress proxy                                                                                                                   | MCP gateway                                                      |
| ------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Shell command      | Yes (not Prime)                                                     | No                                                                                                                             | No                                                               |
| File write         | Yes (not Prime)                                                     | No                                                                                                                             | No                                                               |
| Push               | Only as a shell-pattern match on `git push`, which is easy to evade | Yes for HTTPS git: by host in Decision 8 Option A, by path (`git-receive-pack`) only in Option B. SSH push is blocked outright | Yes, if push is an MCP tool                                      |
| Deploy             | Shell-pattern only                                                  | Yes, by destination (cluster API, registry push, deploy hooks)                                                                 | Yes, if deploy is an MCP tool                                    |
| Spend              | No reliable signal                                                  | Yes, by destination, plus budgets (Decision 12)                                                                                | Yes, for paid tools                                              |
| Network (new host) | No                                                                  | Yes: the allowlist; adding a host is a spec change                                                                             | No                                                               |
| MCP tool call      | Yes, if the engine prompts for MCP tools                            | No (sees only the gateway)                                                                                                     | Yes (authorization policy; hold-for-approval support unverified) |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds a hold-and-release path in the proxy, a pending-request record and a desktop surface. Option C adds both.

### Observability

- **Operator metrics.** controller-runtime's standard metrics (reconcile counts, durations, queue depth) on the manager's metrics endpoint, plus `agent_phase`, `agent_condition`, `agent_usage_tokens_total`, `agent_usage_cost` and `agent_reconcile_errors_total{reason}`. A ServiceMonitor is rendered only if that CRD exists.
- **Per-bot telemetry.** The T3 server pushes OTLP only; it has no scrape endpoint. `spec.observability` is rendered into `T3CODE_OTLP_TRACES_URL`, `T3CODE_OTLP_METRICS_URL`, `T3CODE_OTLP_LOGS_URL` and headers. T3's managed policy cannot set these, so they come from the pod environment. The collector must be an in-cluster destination with its own allow rule, or telemetry is dropped by the deny policy. Product analytics are turned off with `limits.telemetry: false`.
- **Egress proxy.** Envoy access logs per bot listener: destination host, bytes, status, allow or deny. This is the DLP record under Decision 8 Option A.
- **Events.** `SandboxCreated`, `Suspended`, `Resumed`, `EgressOpen`, `BudgetExceeded`, `ApprovalRequested`, `ApprovalResolved`, `AuthKeyRotated`. Events expire, so they are not the audit trail.
- **Audit log.** Approval requests and answers, budget stops, suspends and API key rotation are written by the operator as structured log lines with the Agent name, tenancy labels and the actor. No prompt text, no secret values. The copy of approvals in T3's database on the PVC is guest-controlled and is not treated as the audit record.
- **What `dataRetention` prunes.** Transcripts (T3 threads and attachments under `/data/t3`, engine session files under `/data/home`), engine memory, and logs. The operator cannot reach into the PVC, so pruning inside the volume is done by the harness: T3's own `storageCleanup` settings, pinned through the managed policy, cover T3 data; pruning of engine session files is unverified per engine. The operator prunes what it owns: VolumeSnapshots beyond retention and audit log shipping windows. `dataRetention` does not reach data already sent to a model provider.
