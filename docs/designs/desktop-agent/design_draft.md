# Hedgehog Desktop Agent Shell + agent-operator (smoke test on servers.com)

- **Author:** Simon Smith
- **Status:** Draft (non-interactive single-pass draft; every open decision is listed at the end and none is settled by this document)
- **Date:** 2026-11-13

---

## Overview

This design covers two pieces of software and the one test that proves they work together.

1.  **The desktop shell.** The desktop app is a separate, brand-new app that has nothing to do with T3, and the bot harness is not T3 either. T3 Code / Claude Code is only the coding tool used to write the code. The app has engines (Hermes, OpenClaw, Prime Agent over ACP), a vendor-neutral speech layer for speech-to-text and text-to-speech, and a view that lists bots running in a Kubernetes cluster. [REMOVED 2026-11-13: depended on T3 (T3 fork as the desktop app, its existing speech service and its existing thread, composer, approval and diff UI; "no new shell is built") — needs a new decision]
    Screens, including the connector screens, are built from affectUI components (https://www.affectui.com/). "Effect UI" in earlier notes means affectUI.
2.  **agent-operator.** A Kubernetes operator that runs each agent as a long-lived bot: one StatefulSet with one persistent volume per bot, inside a kernel-isolated sandbox, air-gapped by default (no inbound and no outbound traffic unless explicitly allowed), and with secrets read from 1Password. The desktop app authenticates to a bot with a scoped API key. Inbound webhooks and a Cloudflare Tunnel are opt-in and off by default. Its main custom resource is `Agent`. A supporting resource is `ProviderProfile` (model provider endpoints and credential references). Each platform also has a platform capability profile (what the cluster's network plugin, runtimes and storage can and cannot do). [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision]
3.  **The smoke test.** One `Agent` on our own cluster at servers.com, driven from the desktop app's dev build: send a task, watch streamed progress and subagents, get a pending approval, approve it by an explicit action, see the task finish. Voice can issue the task and read back the result. Voice cannot approve.

The document is written for an implementer who has not seen the brainstorm. Section "Detailed Implementation Plan" lists every file. Section "Open Decision Points for Simon" lists every choice this draft did not make.

## The Problem

Simon runs several agent engines (Claude Code, Hermes, OpenClaw, Prime Agent, and Cursor as a fallback) and wants to drive all of them from one desktop app on the Mac Mini, by keyboard or by voice, with approval gates, visible subagents and diffs. He also wants those engines to run as long-lived bots on our own Kubernetes cluster with real isolation: each bot gets its own guest kernel, cannot reach the network except through an allowlist, and never holds tool credentials it does not need.

The parts exist but are not connected:

- [REMOVED 2026-11-13: depended on T3 (T3 fork provider drivers and its existing ElevenLabs VoiceSpeechProvider as the starting point for the desktop app) — needs a new decision]
- The cluster on servers.com has Cilium, Argo CD and a Zot registry. Nothing on it runs an agent.
- The operator exists as a research survey (`agent_operator_survey_page.tsx.txt`) and a list of decisions (`concepts_brief.md`), not as a specified API.

**Weak points in the inputs that this draft had to work around.** They are stated here first because the rest of the plan depends on them.

1.  **The brief does not say how the desktop app reaches a bot.** "Desktop app connects to that bot" has at least three different mechanisms with different amounts of new code. This is the largest open decision (Decision 1).
2.  **StatefulSet bots and remote sandbox providers pull in different directions.** A StatefulSet with a PVC is a pod. E2B and OpenSandbox are APIs that create sandboxes somewhere else. The brief lists both as in scope without saying which part of a bot lives where (Decision 2).
3.  **gVisor is listed as a `runtimeClassName` value, but the survey's own-kernel policy rejects gVisor as an isolation boundary.** The draft resolves the mechanics through the platform capability profile, but who may turn the own-kernel rule off is a policy decision (Decision 4).
4.  **The survey leans on AWS options** (EKS, Nitro Sandboxes, Lambda MicroVMs). Hedgehog uses no AWS. Those rows are dropped from this design; they are not provider values in the CRD.
5.  **The decided CRD field list is large for a smoke test.** Section 6a of the brief now lists twenty-one required field groups (the original seventeen plus the air-gapped network posture, `webhooks`, `ingress.cloudflareTunnel` and `auth`, all added on 13 Nov 2026). The draft keeps every one in the schema, as decided, and separates "in the schema" from "enforced by a controller in the smoke test" so the test is reachable (Decision 6).
6.  [REMOVED 2026-11-13: depended on T3 (the fork's existing VoiceSpeechProvider and generic ACP driver as work already done; Decision 7) — needs a new decision]
7.  [REMOVED 2026-11-13: depended on T3 (T3 composer declining approvals, T3 voice threads and the `full-access` runtime mode as indirect voice-approval paths; Decision 9) — needs a new decision]
8.  [REMOVED 2026-11-13: depended on T3 (T3 server authentication not accepting the decided scoped API key; Decision 63) — needs a new decision]
9.  **The air-gapped default makes the smallest valid bot unreachable and unable to call a model.** That is the intended default, but it means the smoke test must turn on an egress allowlist, `exposure` and `auth` explicitly, and a Kind cluster with its stock network plugin cannot enforce the default at all (Decision 85).
10. [REMOVED 2026-11-13: depended on T3 (affectUI as a second component kit inside the T3 fork, and the fork's UI rules) — needs a new decision] Some affectUI components are Pro-licensed source (Decisions 90 and 91).
11. **Several named components are unverified for this use**: `/dev/kvm` on servers.com nodes, Kata with the cluster's storage class, ToolHive with OpenConnector, Envoy DLP alongside Cilium FQDN policy, and the meaning of "ultra code" mode. Each has a check in the Verification Plan that runs before anything is built on it.

## Goals

- **G1. Smoke test passes on the servers.com cluster.** All four steps in "Critical User Journeys" CUJ 1 to CUJ 4 pass on a branch overlay, with no change merged to `main`.
- **G2. One desktop app drives five engines.** The desktop app can start a thread on Claude Code, Hermes, OpenClaw, Prime Agent (ACP) and Cursor, and each shows streamed output, approvals and, where the engine reports them, subagents.
- **G3. Voice is a front end only.** Speech-to-text and text-to-speech sit behind one `VoiceSpeechProvider` interface with at least two implementations. No code path lets a spoken utterance resolve an approval without a separate explicit confirmation by the user.
- **G4. The `Agent` CRD carries the full decided parameter set.** Every field group in section 6a of the brief is present and required, each with its one-line justification, plus every common pattern found in comparable systems.
- **G8. Air-gapped by default.** A bot created with defaults has default-deny network policy in both directions, no exposure, no webhooks and no tunnel. Every opening is an explicit field.
- **G9. One authentication mode.** The desktop app reaches a bot with a scoped API key sent as a bearer token over TLS. The CRD has no OAuth, OIDC, device-code or browser login.
- **G10. Connector screens are ours.** Catalog, connect and auth flow, account list, status and permissions are built from affectUI components and talk to connector backends through an API, SDK or MCP. No connector provider's own UI widget is embedded.
- **G11. Kind is a supported local and dev cluster type** with its own platform capability profile, and the deployment documents describe an optional local run. The primary target stays servers.com.
- **G5. Isolation and egress are enforced by the controller, not by documentation.** An `Agent` that asks for a combination the cluster cannot enforce (for example FQDN egress rules without Cilium, or a shared-kernel runtime while own-kernel is required) is rejected at admission with a message that names the field.
- **G6. No registry is assumed for customers.** The CRD takes a generic registry and provenance block. Zot appears only in our internal build and deploy files.
- **G7. Secrets are referenced by name only.** No secret value appears in a CR, a ConfigMap, a log line, the design, or a bot's guest filesystem where a proxy can inject it instead.

## Non-Goals

- Ephemeral task-based pods. The `workload.mode` field exists with one accepted value, `stateful`.
- Making Zot a customer requirement or a CRD default.
- Self-hosted Claude managed agents (deferred to V2).
- Multi-cluster operation. The CRD reserves the field; the controller rejects any value other than the local cluster.
- Production high availability of the operator, the egress proxy or the MCP gateway.
- Anything on AWS.
- Publishing images to a public registry.
- Merging to `main`, opening pull requests, or changing the cluster without Simon's approval.
- [REMOVED 2026-11-13: depended on T3 (non-goal of building a new desktop shell or changing T3 Code's orchestration core) — needs a new decision]
- Voice approval of any kind.
- OpenSandbox Fast Sandbox, Daytona, Modal, Prime sandboxes and the other surveyed providers as working backends. The provider interface admits them later; only the providers named in Decision 2 are implemented.
- Cursor Agent as an in-cluster engine (under research in the brief).
- OAuth, OIDC, device-code or browser login for bots, and Cloudflare Access or OIDC on tunnel routes. These are roadmap items; authentication is API key only.
- The Prime Agent webhook shim. It is specified in full under "Prime Agent webhook gap" as future implementation and is not built for the smoke test.
- Inbound webhooks and the Cloudflare Tunnel in the smoke test. Both fields exist in the schema and stay disabled.
- Embedding any connector provider's own connect, auth or catalog widget.
- Capturing or uploading affectUI components to Magnific before Simon's go-ahead (Decision 93).

## Open Questions

These are facts nobody has checked yet. They are different from the open decisions, which are choices for Simon and are listed at the end of the document. Each question names the check that answers it; the checks are in "Pre-flight checks".

- **KVM on servers.com nodes**: do the nodes expose `/dev/kvm` (dedicated servers) or need nested virtualization (cloud instances)? Without it there is no Kata and no own-kernel isolation on that node pool.
- **Kata with the cluster's storage class**: does a PVC from the chosen storage class mount and perform acceptably inside a Kata guest? Kata does not support `subPath`, and per-driver compatibility was not confirmed in research.
- **Prime Agent and ACP**: `prime-agent --mode acp` is in the brief but could not be confirmed from a primary source. Confirmed modes (from E2B's documentation only) are `--mode json` and `--mode rpc`. Prime Agent also has no approval prompts at all. Run `prime-agent --help` on the Mini before building on ACP.
- **OpenClaw and ACP**: OpenClaw's ACP bridge rejects per-session MCP servers. [REMOVED 2026-11-13: depended on T3 (T3's per-session MCP injection as the reason the bridge fails) — needs a new decision]
- **Hermes subagents over ACP**: Hermes reports subagents on its HTTP API. How delegation appears over ACP is undocumented.
- **OpenConnector**: research identified it as `oomol-lab/open-connector`, under a modified Apache-2.0 licence that restricts offering it as a hosted service. Is this the project Simon means, and does the licence allow our use?
- **ToolHive on Kubernetes**: its `permissionProfile` setting is ignored on Kubernetes, so MCP server isolation must come from our own network policy. Confirm on the installed version.
- **1Password operator and StatefulSets**: automatic restart on secret change is documented for Deployments only. The plan assumes agent-operator restarts its own StatefulSets; confirm the operator does not also try.
- **Signature enforcement**: Zot stores and reports signature trust but does not block pulls of unsigned images. Enforcement needs a policy engine or the operator itself (Decision 14). Is a policy engine already installed on the cluster?
- **Envoy build**: Cilium's bundled Envoy does not include the credential-injection filter. Credential injection needs a separate Envoy or a packaged gateway (Decision 8).
- **"Ultra code" versus "effort: medium"**: research found `ultracode` is a Claude Code setting that turns on dynamic multi-agent workflows. Enabling it with `--effort ultracode` also sets the effort level to `xhigh`, which conflicts with the brief's "effort: medium" (Decision 17).
- **Spoken turns and pending approvals**: [REMOVED 2026-11-13: depended on T3 (T3 web composer declining pending approvals and T3 server-side spoken turns; Decision 9) — needs a new decision]
- **Prior agent-operator code**: the survey says Kata is "already in agent-operator", which implies an existing repository. None was found on this machine. Does one exist in Entire (Decision 11)?
- **Mac Mini reachability**: the Mini drops off the network at times. The desktop-to-bot transport is decided as Cloudflare Tunnel (Simon, 2026-11-13); it has to tolerate that.

## Critical User Journeys (CUJs)

### CUJ 1: Deploy the operator from our internal registry through Argo CD

- **Given**: The operator image and one engine image are built by Buildkite and pushed to our internal Zot registry on servers.com. The cluster has Cilium, Argo CD, the 1Password Connect server and the 1Password operator. A platform capability profile describing the cluster exists. Simon has approved the cluster change in Infra's chat.
- **When**: An Argo CD `Application` that points at the branch overlay (not `main`) is synced.
- **Then**: The CRDs are installed, the operator Deployment is `Available`, and the operator's own image was pulled through the same generic registry setting a customer would use (a registry prefix and a pull secret), with no Zot-specific code path.

### CUJ 2: Create one bot with isolation, storage, egress rules and secrets

- **Given**: CUJ 1 has passed. A `ProviderProfile` references a 1Password-backed Secret by name. A storage class name is known for the cluster.
- **When**: One `Agent` is applied with `workload.mode: stateful`, the storage class name, one engine (Claude Code or Hermes), the sandbox settings chosen in Decision 2, egress `deny-all` plus an allowlist containing the model provider's host, the provider profile reference, and `exposure` and `auth` (scoped API key) turned on explicitly because both are off by default.
- **Then**: A StatefulSet with one pod and one bound PVC exists. The pod runs under the expected RuntimeClass. `status.conditions` shows `Ready=True`. From inside the bot, a request to an allowlisted host succeeds and a request to any other host fails. The model provider key is not present in the pod's environment or filesystem when the proxy-injection path is used.

### CUJ 3: Drive the bot from the desktop app with an explicit approval

- **Given**: CUJ 2 has passed. The desktop app's dev build is running on the Mac Mini (never against `~/.t3/userdata`).
- **When**: The user connects the app to the bot (mechanism per Decision 1, authenticated with the scoped API key per Decision 63), opens a thread, and sends a task that requires a gated action (for example a shell command covered by `approvalPolicy`).
- **Then**: The thread shows streamed progress, and a subagent work group if the engine spawns subagents. A pending approval row appears with Decline and Approve. The `Agent` shows `AwaitingApproval=True`. Nothing proceeds until the user clicks Approve. After approval the task completes and the changed files and diff are visible.

### CUJ 4: Issue the task by voice; voice cannot approve

- **Given**: CUJ 3 has passed. A `VoiceSpeechProvider` is configured.
- **When**: The user holds push-to-talk, speaks the task, and releases. Later, while the approval is pending, the user says "approve".
- **Then**: The live transcript appears while speaking and the task is sent as a normal turn. The spoken "approve" does not resolve the approval. At most it focuses the pending approval row, which still needs an explicit button press or an explicit typed or spoken confirmation that is itself shown as a separate confirmation step (Decision 9). When the task completes, the result is read back through text-to-speech.

### CUJ 5: A disallowed spec is rejected at admission

- **Given**: The cluster's platform capability profile says FQDN egress is supported (Cilium) and own-kernel isolation is required.
- **When**: An `Agent` is applied with `runtimeClassName: gvisor`, or with `egress.mode: allow-all`.
- **Then**: The API server rejects the object. The message names the field and the rule. No StatefulSet is created. (Under the drafting baseline for Decision 10, checks that compare an `Agent` with its platform capability profile need a ValidatingAdmissionPolicy or a webhook; CRD-embedded rules alone cannot do them.)

### CUJ 7: A bot with defaults is air-gapped (numbered 7 because it was added after the brief update; it is part of the smoke test's negative checks)

- **Given**: An `Agent` applied with no `exposure`, no `webhooks`, no tunnel and egress `deny-all` with an empty allowlist.
- **When**: Something inside the cluster tries to connect to the bot, and the bot tries to connect to any host.
- **Then**: Both fail. The bot has no Ingress or tunnel. A request to an exposed bot without the API key is refused.

### CUJ 6: A bot goes idle and is suspended, then resumed (post-smoke)

- **Given**: A running bot with `lifecycle.idleSuspendAfter` set.
- **When**: No turn runs for that duration, and later the user opens the bot in the desktop app.
- **Then**: The StatefulSet scales to zero, the PVC is kept, `Suspended=True` is set. On resume the pod returns with the same volume and the thread history is intact.

## Technical Plan (Architecture)

The plan has five parts, in this order:

1.  **Operator architecture**: what runs in the cluster, what the operator creates for one `Agent`, how egress, secrets, the MCP gateway, budgets and approvals are enforced.
    This part also covers inbound webhooks, the Cloudflare Tunnel, and the Prime Agent webhook gap (future implementation).
2.  **The `Agent` CRD**: the previously decided fields, the twenty-one decided field groups from section 6a of the brief, the common-pattern additions, and the status contract.
3.  **`ProviderProfile`, platform capability profile and API conventions**: `ProviderProfile` and the platform capability profile [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision], the capability checks, versioning and admission, and Kind as a supported local and dev cluster type.
4.  **Desktop shell**: engines, the connection from the desktop app to a bot, the cluster bots view, voice, the affectUI component mapping, the connector screens and the UI mockups.
5.  **Smoke test**: pass criteria, pre-flight checks, images, internal distribution and deployment.

**How open decisions are handled in this draft.** This draft was produced in one non-interactive pass, so no architecture choice was put to Simon. Where a choice has more than one defensible answer, the text contains a block titled "Decision N: … (OPEN)" with up to three options, each with its mechanism, its trade-offs and the conditions under which it fails. No option is ranked or recommended.

A file-by-file implementation plan cannot be written against three architectures at once. Each decision block therefore names a **drafting baseline**: the one option the file list is written against. A drafting baseline is not a decision and not a recommendation. Each block states what changes in the file list if Simon chooses a different option. The complete list of decisions is in "Open Decision Points for Simon" at the end.

### System overview

The operator turns one `Agent` object into one isolated, long-lived bot. Everything a bot may reach sits behind two choke points that are outside the guest: the egress proxy and the MCP gateway. The network posture is decided: air-gapped by default, with no inbound and no outbound traffic unless explicitly allowed. The diagram shows the drafting baselines for what is still open (Decisions 1, 2, 3, 8, 19, 22).

```text
 Mac Mini                                   servers.com cluster
+---------------------------+  CF Tunnel (dec.) +------------------------------------------------------------+
| desktop app [REMOVED…]    |  network path   | ns agents-system                                             |
|  voice front end          |---------------->|  agent-operator (controllers: Agent, ProviderProfile,        |
|  [REMOVED…]               |  HTTPS + WS     |    [REMOVED…])               reads Secrets here only         |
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
                        |  |  container harness [REMOVED…] + engine CLI|  | MCP  |  ToolHive operator + proxy |
                        |  |  PVC /data ([REMOVED…], engine home, repo)|  |      |  OpenConnector (backend)   |
                        |  +------------------------------------------+  |      +---------------------------+
                        +------------------------------------------------+
   ns onepassword: 1Password Connect server + 1Password operator      ns argocd: Argo CD (syncs all of the above)
   internal registry (ours only): operator and bot images, reached through the generic registry setting
   cluster-scoped: [REMOVED…], RuntimeClass kata, baseline deny policy
```

[REMOVED 2026-11-13: depended on T3 (T3 desktop dev build, T3 remote environment, T3 server as bot harness, T3 home on the PVC) and unconfirmed PlatformProfile CRD kind and its controller, each shown as "[REMOVED…]" in the diagram — what the desktop app and the bot harness are, and how the capability profile is represented, need a new decision]

| Component                           | What it does                                                                                                                                                                    | New or existing                                                                                                                                | Namespace                 |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Desktop app                         | Thread UI, approvals, voice front end; [REMOVED 2026-11-13: depended on T3 (T3 fork dev build as the desktop app, bot added as a T3 remote environment) — needs a new decision] | New                                                                                                                                            | Mac Mini                  |
| agent-operator                      | Reconciles `Agent`, `ProviderProfile`; renders and owns the child objects                                                                                                       | New                                                                                                                                            | `agents-system`           |
| Platform capability profile         | Declares what the cluster can enforce                                                                                                                                           | [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind and its controller — how the capability profile is represented needs a new decision] | —                         |
| `ProviderProfile`                   | Model provider endpoint, models, Secret reference                                                                                                                               | New (CRD)                                                                                                                                      | `agents-system` or tenant |
| Bot StatefulSet pod                 | Runs the harness [REMOVED 2026-11-13: depended on T3 (T3 server as bot harness) — what the bot harness is needs a new decision] and the engine CLI under Kata, with one PVC     | New (rendered)                                                                                                                                 | tenant namespace          |
| NetworkPolicy + CiliumNetworkPolicy | Default deny in both directions; allow DNS, proxy, MCP gateway                                                                                                                  | New (rendered); Cilium existing                                                                                                                | tenant namespace          |
| Egress proxy (Envoy)                | Host allowlist, DLP, credential injection for outbound calls                                                                                                                    | New                                                                                                                                            | `agents-system`           |
| ToolHive                            | MCP gateway: one authenticated proxy per MCP server                                                                                                                             | New install                                                                                                                                    | `toolhive-system`         |
| OpenConnector                       | Connector backend behind ToolHive                                                                                                                                               | New install                                                                                                                                    | `toolhive-system`         |
| 1Password Connect + operator        | Turns `OnePasswordItem` objects into Kubernetes Secrets                                                                                                                         | Per CUJ 1 assumed present (unverified)                                                                                                         | `onepassword`             |
| Kata Containers                     | RuntimeClass giving each pod its own guest kernel                                                                                                                               | New install (KVM on nodes unverified)                                                                                                          | `kube-system`             |
| Argo CD                             | Syncs operator chart, proxy, profiles, sample Agent from a branch overlay                                                                                                       | Existing                                                                                                                                       | `argocd`                  |
| Internal registry                   | Holds our operator and bot images                                                                                                                                               | Existing                                                                                                                                       | internal only             |

Namespace names other than `toolhive-system` (the chart default) are placeholders.

### Workload: what the operator creates for one Agent

Weak points first.

1.  **Kata does not support `subPath`** (Kata limitations document). One PVC cannot be split across three mount paths the usual way. The design mounts the PVC once at `/data` and points each program at a directory under it with environment variables. ConfigMaps are mounted as whole directories for the same reason.
2.  **The brief says only Prime needs a writable config.** Hermes also writes to its own `config.yaml` ("always allow" appends to `command_allowlist`). So Hermes gets the same init-container copy as Prime. A side effect that helps Decision 13: the operator's copy overwrites the engine's self-granted allowlist on every restart.
3.  **A PodDisruptionBudget on a single replica blocks node drains.** It is rendered only when `rollout.podDisruptionBudget.enabled` is true.

| Child object                                                                                                                   | Purpose                                                                                                      | Notes                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| StatefulSet, `replicas: 1`                                                                                                     | The bot pod, `runtimeClassName` from `sandbox.isolation`                                                     | `volumeClaimTemplates` with `storage.storageClassName`; `persistentVolumeClaimRetentionPolicy: Retain/Retain`; `automountServiceAccountToken: false`                                |
| Headless Service                                                                                                               | Stable pod identity for the StatefulSet                                                                      |                                                                                                                                                                                     |
| Client Service (ClusterIP)                                                                                                     | Port [REMOVED 2026-11-13: depended on T3 (T3 server port) — needs a new decision] for the desktop connection | Only when `exposure` is on; it is off by default                                                                                                                                    |
| ServiceAccount, Role, RoleBinding                                                                                              | Per-bot identity; Role is empty unless `identity` grants rules                                               |                                                                                                                                                                                     |
| NetworkPolicy                                                                                                                  | Default deny, ingress and egress (decided: air-gapped by default)                                            | Created before the StatefulSet. Ingress rules are added only for the routes created by `exposure`, `webhooks` and the tunnel                                                        |
| CiliumNetworkPolicy                                                                                                            | Default deny in both directions; DNS, proxy and gateway allows; `toFQDNs` where used                         | Only when the platform capability profile reports Cilium                                                                                                                            |
| PodDisruptionBudget                                                                                                            | Opt-in                                                                                                       | See weak point 3                                                                                                                                                                    |
| ConfigMap: engine config                                                                                                       | Hermes YAML; OpenClaw JSON5; Prime JSON; Claude Code settings JSON                                           | See below                                                                                                                                                                           |
| [REMOVED 2026-11-13: depended on T3 (T3 managed policy file, `/etc/t3code` ConfigMap, T3 runtime mode) — needs a new decision] | —                                                                                                            | —                                                                                                                                                                                   |
| [REMOVED 2026-11-13: unconfirmed Gateway API `HTTPRoute` — needs a new decision] or Ingress (desktop)                          | Desktop path, per `exposure` and the profile                                                                 | Opt-in. TLS ends at the route; [REMOVED 2026-11-13: depended on T3 (T3 server header and `/ws` WebSocket route requirements) — needs a new decision]                                |
| [REMOVED 2026-11-13: unconfirmed Gateway API `HTTPRoute` — needs a new decision] or Ingress (one per enabled webhook)          | Inbound webhook path from `spec.webhooks`                                                                    | Only when `webhooks.enabled`; each adds one NetworkPolicy ingress rule from its gateway                                                                                             |
| cloudflared Deployment or sidecar                                                                                              | Runs the tunnel from `spec.ingress.cloudflareTunnel`                                                         | Only when the tunnel is enabled; routes only the enabled webhook paths; has its own NetworkPolicy (egress to the tunnel endpoints) and one ingress rule on the bot from cloudflared |
| VolumeSnapshot                                                                                                                 | Created on the `workspace` / `backup` schedule                                                               | Labelled, not owned, when `deletionPolicy: Retain`                                                                                                                                  |
| Secret: desktop credential (referenced, not created)                                                                           | The scoped API key from `spec.auth` (`secretRef`, synced from 1Password), sent as a bearer token over TLS    | Never mounted into the bot. [REMOVED 2026-11-13: depended on T3 (T3 server bearer-session model) — needs a new decision] How this key maps onto the harness is Decision 63          |

Webhooks and the tunnel are both off by default. This part covers only the objects above and their network rules: a webhook route admits traffic from its gateway (or from cloudflared) to the webhook port and nothing else, and a tunnel opens no inbound port on the cluster because cloudflared dials out. The webhook design, the per-engine rendering and the Prime Agent webhook gap are in the webhooks part (`.parts/12_webhooks.md`).

Every child carries a controller owner reference to the `Agent` (except retained PVCs and snapshots) and the labels `<api-group TBD>/agent`, `/managed: "true"`, and `/owner`, `/team`, `/project` copied from `spec.tenancy`. Pod template annotations carry a hash of each rendered ConfigMap so a config change rolls the pod.

Engine config handling:

| Engine      | Format | Mount                                                                                          | Why                                                                     |
| ----------- | ------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Claude Code | JSON   | Read-only at `/etc/claude-code/` as managed settings                                           | The engine cannot override managed settings                             |
| OpenClaw    | JSON5  | Read-only; `OPENCLAW_CONFIG_PATH` plus `OPENCLAW_CONFIG_READONLY=1` in the process environment | Documented read-only mode; state directory stays on the PVC             |
| Hermes      | YAML   | Init container copies to `HERMES_HOME` on the PVC                                              | Hermes writes to its config at run time                                 |
| Prime Agent | JSON   | Init container copies to a writable directory on the PVC                                       | Prime writes to it; directory path and override variable are unverified |

PVC layout (one volume, mounted at `/data`):

| Path                                                                                                       | Set by        | Contents                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [REMOVED 2026-11-13: depended on T3 (T3 home on the PVC, `T3CODE_HOME`, T3 SQLite) — needs a new decision] | —             | —                                                                                                                                         |
| `/data/home`                                                                                               | `HOME`        | Provider CLI credentials and state: `.claude/`, `.claude.json`, `.hermes/`, OpenClaw state directory, Prime sessions and kernel snapshots |
| `/data/workspace`                                                                                          | harness `cwd` | Git checkout of `spec.workspace.repo` at `spec.workspace.branch`                                                                          |
| `/tmp`                                                                                                     | emptyDir      | Scratch; needed because the root filesystem is read-only                                                                                  |

[REMOVED 2026-11-13: depended on T3 (T3 `environment-id` on the PVC as the bot identity, `t3 serve` as PID 1, probes on the T3 descriptor endpoint) — what the bot harness is, its persistent identity and its probes need a new decision]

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

|            | Option A: Whole bot in the pod                                                                                                                                                                                                  | Option B: Split harness and execution                                                                                                                                                                                                                                                                                                                                                                                                                                 | Option C: Whole bot in the provider sandbox                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Harness, engine and tool execution all run in the Kata-isolated StatefulSet pod. [REMOVED 2026-11-13: unconfirmed "`kata` is the only provider implemented first" — which providers are implemented first needs a new decision] | The StatefulSet pod holds harness, state and PVC. The engine's shell and file tools run in a remote sandbox created through the provider API, with its own deny-all egress                                                                                                                                                                                                                                                                                            | The provider sandbox runs harness and engine. The StatefulSet is a thin proxy that forwards the desktop connection and syncs state to the PVC |
| Trade-offs | One place for the workspace. One egress policy. [REMOVED 2026-11-13: unconfirmed trade-offs that rested on "`kata` is the only provider implemented first" — needs a new decision]                                              | Untrusted code runs away from the bot's state and session token. Needs each engine to support a remote execution backend: Hermes documents `docker`, `modal` and `daytona` terminal backends (and skips its dangerous-command checks on them); an E2B or OpenSandbox backend for Hermes is unverified; Claude Code, OpenClaw and Prime Agent remote execution is unverified (Prime's only tool is a local kernel). The workspace lives in two places and needs a sync | Uses provider features (pause with memory, snapshots). State sync is new code. Two network hops for the desktop                               |
| Fails when | A customer has no KVM nodes and wants E2B Cloud                                                                                                                                                                                 | The engine has no remote backend, or file sync loses edits                                                                                                                                                                                                                                                                                                                                                                                                            | The provider caps runtime or cannot attach a durable volume                                                                                   |

Provider facts for Option C (`research_infra.md` item 9): E2B caps continuous runtime at 24 hours on Pro (1 hour on Hobby), reset only by pause and resume; pause disconnects clients; volumes are in private beta. It cannot hold an always-on process with a persistent volume today. OpenSandbox accepts `timeout: null` (no expiry) and a `pvc` volume backend (field schema unverified), and is self-hosted on Kubernetes, so it can in principle. On that path the sandbox is a Kata pod on our own cluster created by a different controller, which makes Option C with OpenSandbox close to Decision 3 Option C.

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds real `opensandbox.go` and `e2b.go` clients, per-engine backend config in `engineconfig.go` and a workspace sync. Option C adds a proxy container, a state-sync component and a second image layout.

### Controllers and the reconcile loop

| Controller                                                                                                                                     | Reconciles                                 | Also watches                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Agent`                                                                                                                                        | One bot                                    | Owned children; `ProviderProfile` and the platform capability profile (mapped to the Agents that reference them); Secrets in `agents-system` by name, for existence only |
| `ProviderProfile`                                                                                                                              | Conditions `CredentialsAvailable`, `Ready` | The referenced Secret                                                                                                                                                    |
| [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind and its controller — how the capability profile is represented needs a new decision] | —                                          | —                                                                                                                                                                        |

`Agent` reconcile:

```text
 1. Fetch the Agent. Not found: stop.
 2. Deleting: run the cleanup steps (api-machinery part), remove the finalizer, stop.
    Otherwise add the finalizer.
 3. Resolve the platform capability profile and ProviderProfile. Missing or not Ready:
    Ready=False ([REMOVED 2026-11-13: reason named after the unconfirmed PlatformProfile CRD kind — needs a new decision] | ProviderProfileNotReady), requeue.
 4. Capability check (internal/policy) and provider.Validate(agent, platform).
    Unsupported: Degraded=True with the field path in the message. Never render a weaker variant.
    On a cluster whose CNI does not enforce NetworkPolicy (Kind with kindnet) the operator refuses
    or warns, as that cluster's platform capability profile says (see the Kind part).
 5. Image: apply registry rewrite, resolve tag to digest, verify per Decision 14.
    ImageVerified=True|False. False stops here.
 6. Render all children in memory (internal/render, internal/egress, internal/mcp).
 7. Server-side apply, field manager "agent-operator", force conflicts on owned fields, in this order:
    a. ServiceAccount, Role, RoleBinding, ConfigMaps
    b. NetworkPolicy, CiliumNetworkPolicy, proxy listener and allowlist for this bot
    c. Read back (b) from the API server. Set EgressEnforced=False (PolicyApplied, not yet proven).
    d. Services, PodDisruptionBudget
    e. StatefulSet (replicas 0 if spec.suspend or a lifecycle rule says so)
    f. [REMOVED 2026-11-13: unconfirmed Gateway API HTTPRoute — needs a new decision] or Ingress
 8. Wait for the pod: init containers done, readiness probe passing. SandboxReady reflects RuntimeClass
    and node. The egress-check init container's result sets EgressEnforced=True.
 9. Make the spec.auth API key usable at the bot: scopes, expiry, rotation (mechanism: Decision 63).
10. Write status: conditions, endpoint, versions (harness, engine, image digest), volume, usage,
    lastActivityTime, observedGeneration. Requeue for the nearest lifecycle deadline.
```

**The pod must never start before its deny rules exist.** In Cilium an endpoint is default-allow until some policy selects it, so a pod created with no policy has open egress. Three measures, in order of strength:

1.  A static baseline policy ships with the operator chart and selects every pod labelled `<api-group TBD>/managed: "true"` with no allow rules. It exists before any `Agent` does, so a bot pod is selected the moment it is created, whatever the reconcile order. (Exact CiliumClusterwideNetworkPolicy form unverified; a per-namespace NetworkPolicy created with the first Agent in a namespace is the fallback.)
2.  Step 7 applies the per-bot policies and reads them back before the StatefulSet. Policies select by label, so they do not need the pod to exist.
3.  The first init container, `egress-check`, opens a connection to a canary Service in `agents-system` that is never on any allowlist. If the connection succeeds, the init container fails and the engine never starts. This is the only evidence behind `EgressEnforced=True`; without it the condition would report intent, not fact. Whether Cilium finishes programming an endpoint before the pod's first packet is unverified, which is why measure 3 exists.

Lifecycle sub-loops, all driven by requeue deadlines:

| Sub-loop          | Trigger                                                                           | Action                                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Idle suspend      | `now - status.lastActivityTime > lifecycle.idleSuspendAfter` and no turn running  | Scale to 0, keep the PVC, `Suspended=True` reason `Idle`                                                                  |
| Resume            | `spec.suspend` cleared, or a resume request from the desktop through the operator | Scale to 1; same PVC [REMOVED 2026-11-13: depended on T3 (T3 `environment-id`) — needs a new decision]                    |
| TTL               | `creationTimestamp + lifecycle.ttl`                                               | Suspend, then apply `deletionPolicy`                                                                                      |
| Max runtime       | Pod running longer than `lifecycle.maxRuntime`                                    | Suspend, `Suspended=True` reason `MaxRuntimeExceeded`. A restart interrupts running turns; they are retired, not replayed |
| Snapshot schedule | Cron from `workspace` / `backup`                                                  | Create a VolumeSnapshot                                                                                                   |
| Retention pruning | After each snapshot; daily for `dataRetention`                                    | Delete snapshots beyond retention; ask the harness to prune (see Observability)                                           |
| Budget mirror     | Usage poll (Decision 12)                                                          | `status.usage`, `BudgetExceeded`                                                                                          |
| Approval mirror   | Harness pending-request state (Decision 13)                                       | `AwaitingApproval`                                                                                                        |

A scaled-to-zero bot cannot be woken by the desktop connecting to it, because nothing is listening. Resume has to go through the Kubernetes API or the operator.

| Failure                                      | Detected how                 | Condition and reason                                                                                                                                | Automatic action                                              |
| -------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Profile missing or not ready                 | Step 3                       | `Ready=False` / [REMOVED 2026-11-13: reason named after the unconfirmed PlatformProfile CRD kind — needs a new decision], `ProviderProfileNotReady` | Requeue; running pod untouched                                |
| Capability not effective                     | Step 4                       | `Degraded=True` / `CapabilityMissing`                                                                                                               | New bots do not start; running bots per Decision 40           |
| Provider cannot honor own kernel or deny-all | `Validate`                   | `Degraded=True` / `ProviderCannotEnforce`                                                                                                           | Stop; never fall back                                         |
| Image fails verification                     | Step 5                       | `ImageVerified=False`                                                                                                                               | No StatefulSet change                                         |
| Policy apply fails                           | Step 7b                      | `EgressEnforced=False` / `PolicyApplyFailed`                                                                                                        | StatefulSet not applied                                       |
| Egress check fails                           | Init container exit code     | `EgressEnforced=False` / `EgressOpen`                                                                                                               | Pod never reaches the engine; scale to 0 after three attempts |
| PVC unbound                                  | PVC phase                    | `Progressing=False` / `VolumePending`                                                                                                               | Requeue                                                       |
| Quota refusal                                | StatefulSet events           | `Progressing=False` / `QuotaExceeded`                                                                                                               | Requeue                                                       |
| Kata pod will not start (no KVM, bad class)  | Pod `FailedCreatePodSandBox` | `SandboxReady=False` / `RuntimeUnavailable`                                                                                                         | Requeue with backoff                                          |
| Harness not ready                            | Readiness probe              | `Ready=False` / `HarnessNotReady`                                                                                                                   | Kubelet restarts on liveness failure                          |
| Desktop credential cannot be set up          | Step 9 error                 | `Ready=False` / `AuthSetupFailed`                                                                                                                   | Retry with backoff                                            |
| Budget exceeded                              | Decision 12 meter            | `BudgetExceeded=True`                                                                                                                               | Per Decision 12                                               |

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

|                         | `kata`                                                                                                                                                      | `opensandbox`                                                                                                                               | `e2b`                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Isolation               | Guest kernel per pod through a Kata RuntimeClass                                                                                                            | Own kernel only when pinned to `kata` or `kata-fc` on its Kubernetes container path; runc and gVisor modes rejected                         | Firecracker microVM, always                                                                                        |
| Deny-all plus allowlist | NetworkPolicy default deny; CiliumNetworkPolicy `toFQDNs` or proxy-only egress                                                                              | `networkPolicy.defaultAction: deny` with `dns+nft`; attached only if the create request includes a policy, so the provider always sends one | `allowInternetAccess: false`, then `allowOut` domains and CIDRs; domain rules cover ports 80 and 443 only, no QUIC |
| Secret injection        | None in Kata; comes from our egress proxy                                                                                                                   | Credential Vault (needs `dns+nft` and TLS intercept)                                                                                        | Egress proxy header transforms, public beta, 10 domains per sandbox                                                |
| Pause and snapshot      | No checkpoint in Kata; suspend is scale to 0; CSI VolumeSnapshot                                                                                            | `/pause`, `/resume`, snapshots; meaning differs per backend                                                                                 | Pause keeps memory; snapshots                                                                                      |
| Known limits            | Needs KVM; no `subPath`; no `hostNetwork`; MTU caveat with tunnels                                                                                          | Does not emit NetworkPolicy; server is single replica; Go SDK exists                                                                        | 24 h continuous on Pro; volumes private beta; no official Go SDK (REST)                                            |
| Smoke-test status       | [REMOVED 2026-11-13: unconfirmed "`kata` is the only provider implemented for the smoke test" — which providers are implemented first needs a new decision] | —                                                                                                                                           | —                                                                                                                  |

`gvisor` is a `runtimeClassName` value under provider `kata`'s pod path, allowed only when the platform capability profile turns the own-kernel rule off (Decision 4). Other surveyed providers (Daytona, Modal, Prime sandboxes, Edera, Microsandbox, Unikraft and the rest): reserved, not implemented.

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

|            | Option A: Placeholder key plus proxy swap                                                                                                                                                                                                                                                                                                                                                                                           | Option B: Short-lived per-bot key, mounted                                                                                                                                 | Option C: Mounted Secret as a documented exception                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The engine is configured with a placeholder key and a base URL that points at the proxy's reverse route (or an LLM gateway). The proxy replaces the header with the real key from `agents-system`. `ProviderProfile.spec.injection.mode: proxy-header`                                                                                                                                                                              | The controller mints a key with a short expiry or narrow scope and writes it to a Secret in the bot's namespace, mounted as an environment variable                        | The real key is copied to the bot's namespace and mounted. Tool credentials still go through the proxy                                                                  |
| Trade-offs | The real key never enters the guest. Needs a base URL override per engine: Hermes has `providers.*` and `custom_providers`, and its exact base-URL key is unverified; Claude Code's `ANTHROPIC_BASE_URL` is not covered by `research_engines.md` and is unverified here; OpenClaw and Prime Agent are unverified. [REMOVED 2026-11-13: depended on T3 (T3 managed policy pinning the variable per provider) — needs a new decision] | Breaks the letter of "never mounted". Leak is bounded by expiry. Needs a provider API that issues scoped or expiring keys; whether each model vendor has one is unverified | Works with every engine today. A compromised bot holds a long-lived key. The Secret must exist in the tenant namespace, so "controller/gateway namespace only" is false |
| Fails when | An engine ignores the base URL for some calls, or validates the key format locally                                                                                                                                                                                                                                                                                                                                                  | The vendor has no key-minting API                                                                                                                                          | The bot is compromised                                                                                                                                                  |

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

What must never happen: a secret value in an `Agent`, `ProviderProfile` or platform capability profile, in a ConfigMap (including rendered engine config and Envoy config, which reference files, not values), in a log line, in an event, or in status. Rendered engine config contains the placeholder key only.

### MCP gateway

ToolHive (v0.65.0, Apache-2.0) installs an operator and CRDs in `toolhive.stacklok.dev/v1beta1`: `MCPServer` (runs a server and a proxy), `MCPRemoteProxy` and `MCPServerEntry` (front an existing endpoint), `VirtualMCPServer` (aggregates several), plus auth and authorization-policy kinds. A client reaches a server at Service `mcp-<name>-proxy`, port 8080, path `/mcp`. A proxy with no auth configuration runs unauthenticated, so the operator always renders one. ToolHive's `permissionProfile` is ignored on Kubernetes, so network isolation of MCP servers is our NetworkPolicy's job too.

**Pointing a bot at the gateway.** [REMOVED 2026-11-13: depended on T3 (T3 server MCP registry and per-thread MCP injection as the reason) — needs a new decision] Each provider CLI loads its own MCP config. `Agent.spec.mcp` is rendered into the engine's own config: Claude Code MCP settings, Hermes `mcp_servers`, OpenClaw `mcp.servers`, Prime `mcpServers`. The CiliumNetworkPolicy gains one allow rule to the gateway Service in `toolhive-system` on port 8080. That traffic is in-cluster and bypasses the egress proxy through `NO_PROXY`.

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

|            | Option A: Meter at the egress proxy or LLM gateway                                                                                                                                                   | Option B: Meter in the harness                                                                                                                                                                                                                                                                                     | Option C: Both                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Mechanism  | Model calls go through the proxy's reverse route (Decision 22 Option A), where TLS ends. An `ext_proc` service reads usage from responses, keeps per-bot counters, and returns 429 when a cap is hit | [REMOVED 2026-11-13: depended on T3 (operator polling the bot's T3 server for usage) — how the operator reads usage from the harness needs a new decision] Usage is reported by the engine (ACP `usage_update`, Claude Code result messages) and written to `status.usage`. On a cap the operator suspends the bot | Proxy is the hard cap. Harness numbers drive early warnings and the desktop display |
| Trade-offs | The engine cannot under-report or bypass. Needs usage parsing per vendor, including streamed responses, and a price table for cost. Rate limits fit here naturally                                   | No proxy changes. A buggy or compromised engine under-reports. The stop action (scale to zero) is still outside the engine. Cost lags by one poll interval. [REMOVED 2026-11-13: depended on T3 (T3 usage API) — needs a new decision]                                                                             | Two numbers that can disagree, and both sets of code                                |
| Fails when | A model call does not pass through the proxy (subscription login, a second provider)                                                                                                                 | The engine omits usage, or burns the budget inside one poll interval                                                                                                                                                                                                                                               | The two meters drift and nobody decides which wins                                  |

Drafting baseline: [REMOVED 2026-11-13: baseline depended on T3 (Option B as written polled the T3 server for usage) — needs a new decision] Cost of switching: Option A adds an `ext_proc` metering service and per-vendor parsers under `internal/budget/`. Option C adds both and a reconciliation rule.

#### Decision 13: Where `approvalPolicy` is enforced (OPEN)

Why this is open: the gate the desktop renders lives inside the engine's process, and the gates outside the engine cannot see shell commands.

|            | Option A: Engine-native hooks through the harness                                                                                                                                                                                                                                                              | Option B: Choke points outside the engine                                                                                                                                                                                                                                                 | Option C: Both layers                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Mechanism  | [REMOVED 2026-11-13: depended on T3 (T3 runtime mode pinned by the T3 managed policy file from a ConfigMap; T3 pending-approval row) — needs a new decision] The engine asks through ACP `session/request_permission` or Claude Code permission callbacks; the harness state is mirrored to `AwaitingApproval` | The egress proxy holds or refuses requests by destination and method (push, deploy, spend). The MCP gateway gates tool calls. The operator records each pending request and the desktop reads it from the operator                                                                        | A for shell and file writes; B for everything that leaves the pod                         |
| Trade-offs | Is what CUJ 3 tests. [REMOVED 2026-11-13: depended on T3 (existing T3 approval UI, T3 default `full-access` mode, T3 managed policy file limits) — needs a new decision] The engine CLI reads its own config and can be misconfigured                                                                          | The engine cannot bypass it. Shell commands and file writes inside the guest cannot be gated. Without TLS interception the proxy sees hosts, not methods or paths. The fixed status keys have no place for a list of pending requests, so this needs a new status key or a small new kind | Each action class is gated where it can be. Two approval surfaces to merge in the desktop |
| Fails when | The engine is Prime Agent, or the engine's own config is changed from inside the guest                                                                                                                                                                                                                         | The action is local (delete the workspace)                                                                                                                                                                                                                                                | A request is held at the proxy and the client times out before the user answers           |

| Action class       | Engine / harness                                                    | Egress proxy                                                                                                                   | MCP gateway                                                      |
| ------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Shell command      | Yes (not Prime)                                                     | No                                                                                                                             | No                                                               |
| File write         | Yes (not Prime)                                                     | No                                                                                                                             | No                                                               |
| Push               | Only as a shell-pattern match on `git push`, which is easy to evade | Yes for HTTPS git: by host in Decision 8 Option A, by path (`git-receive-pack`) only in Option B. SSH push is blocked outright | Yes, if push is an MCP tool                                      |
| Deploy             | Shell-pattern only                                                  | Yes, by destination (cluster API, registry push, deploy hooks)                                                                 | Yes, if deploy is an MCP tool                                    |
| Spend              | No reliable signal                                                  | Yes, by destination, plus budgets (Decision 12)                                                                                | Yes, for paid tools                                              |
| Network (new host) | No                                                                  | Yes: the allowlist; adding a host is a spec change                                                                             | No                                                               |
| MCP tool call      | Yes, if the engine prompts for MCP tools                            | No (sees only the gateway)                                                                                                     | Yes (authorization policy; hold-for-approval support unverified) |

Drafting baseline: [REMOVED 2026-11-13: baseline depended on T3 (Option A as written used T3 runtime mode and the T3 managed policy file) — needs a new decision] Cost of switching: Option B adds a hold-and-release path in the proxy, a pending-request record and a desktop surface. Option C adds both.

### Observability

- **Operator metrics.** controller-runtime's standard metrics (reconcile counts, durations, queue depth) on the manager's metrics endpoint, plus `agent_phase`, `agent_condition`, `agent_usage_tokens_total`, `agent_usage_cost` and `agent_reconcile_errors_total{reason}`. A ServiceMonitor is rendered only if that CRD exists.
- **Per-bot telemetry.** [REMOVED 2026-11-13: depended on T3 (T3 server OTLP push, `T3CODE_OTLP_*` variables, T3 managed policy telemetry limit) — how `spec.observability` is rendered needs a new decision] The collector must be an in-cluster destination with its own allow rule, or telemetry is dropped by the deny policy.
- **Egress proxy.** Envoy access logs per bot listener: destination host, bytes, status, allow or deny. This is the DLP record under Decision 8 Option A.
- **Events.** `SandboxCreated`, `Suspended`, `Resumed`, `EgressOpen`, `BudgetExceeded`, `ApprovalRequested`, `ApprovalResolved`, `AuthKeyRotated`. Events expire, so they are not the audit trail.
- **Audit log.** Approval requests and answers, budget stops, suspends and API key rotation are written by the operator as structured log lines with the Agent name, tenancy labels and the actor. No prompt text, no secret values. [REMOVED 2026-11-13: depended on T3 (copy of approvals in the T3 database on the PVC) — needs a new decision]
- **What `dataRetention` prunes.** Transcripts (engine session files under `/data/home`), engine memory, and logs. The operator cannot reach into the PVC, so pruning inside the volume is done by the harness: [REMOVED 2026-11-13: depended on T3 (T3 threads and attachments under `/data/t3`, T3 `storageCleanup` settings pinned through the T3 managed policy) — needs a new decision]; pruning of engine session files is unverified per engine. The operator prunes what it owns: VolumeSnapshots beyond retention and audit log shipping windows. `dataRetention` does not reach data already sent to a model provider.

### Inbound webhooks, Cloudflare Tunnel and API-key auth: how the operator renders them

**What is wrong or risky first.** A bot is air-gapped by default. An inbound webhook is the one deliberate hole in that posture, and it is a hole with a specific shape: text written by an outside party becomes a prompt for an agent that holds a shell. Signature checks prove who sent the payload. They do not make the payload safe to act on. Four further weak points:

- **Three or four receivers implement one set of fields.** Hermes, OpenClaw, [REMOVED 2026-11-13: depended on T3 (T3 server as a webhook receiver) — needs a new decision] and (later) the Prime shim each verify in their own order and return their own status codes. The operator can render the same `spec.webhooks` into all of them, but it cannot make them behave the same.
- **The secrets rule collides with native receivers.** "Secrets never mounted into Kata pods" and "the engine's native receiver verifies the HMAC" cannot both hold. See Decision 80.
- **The tunnel needs outbound access.** `cloudflared` dials out to Cloudflare. That is a standing exception to "egress only through the Envoy proxy". See Decision 81.
- **Source allowlists lie behind proxies.** Behind an ingress controller or the tunnel, the receiver sees the proxy's address. CIDR checks only work where the real client address is visible.

What limits the hole: it is off by default; only listed paths are routed; the NetworkPolicy opens one port from one source; every request passes four checks before any engine sees it; the run it triggers is still bound by the sandbox, the egress allowlist, `budgets` and `approvalPolicy` (except on Prime Agent, which has no approval system).

The Hermes and OpenClaw webhook details in this section come from the brief (section 8a). `research_engines.md` does not cover either engine's webhook surface, so every engine-specific webhook claim below is **unverified** against vendor documentation.

#### What the operator creates

When `spec.webhooks.enabled` is `false` (the default) the operator renders nothing and the default-deny ingress policy stands. When it is `true`, for each entry in `webhooks.routes[]`:

| Object                                                         | Content                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service `<agent>-webhooks`                                     | ClusterIP, one port, selecting the receiver. Separate from the `exposure` Service so the two paths never share a listener.                                                                                                                                                                               |
| A dedicated Ingress or Gateway route per webhook               | Exact-path match on `routes[].path`, `POST` only unless the engine needs otherwise. No prefix matches, no catch-all. Which kind, class, host and certificate is Decision 82.                                                                                                                             |
| NetworkPolicy ingress rule (and CiliumNetworkPolicy on Cilium) | Allows the receiver port only, from the ingress controller's or Gateway's pods only (and from `cloudflared` when the tunnel is on). On Cilium an L7 HTTP rule limits it further to the listed paths and methods. Plain NetworkPolicy cannot match paths; there the route object is the only path filter. |
| Receiver configuration                                         | Rendered per engine (table below) into the engine's config, or into the operator-run receiver under Decision 80 Option A.                                                                                                                                                                                |
| Status                                                         | `status.endpoint` is not reused. Each route's public URL and last-delivery outcome go under a `Ready`-style reason on the `Agent` conditions; the exact status shape belongs to the agent-crd part.                                                                                                      |

The desktop app does not use any of this. Its path is `spec.exposure` plus the `spec.auth` API key, a separate Service, route and policy rule. How that key is honoured is Decision 63, owned by the desktop part.

#### Verification order and where each check runs

The order is fixed: cheap checks that need no secret run first, and nothing reads the body before the caller is identified.

```text
request
  1. source allowlist        (routes[].sourceAllowlist)
  2. API key header          (ingress.cloudflareTunnel.routes[].apiKey, one key per webhook, constant-time compare)
  3. provider HMAC signature (routes[].signature) + timestamp inside routes[].replayWindow
  4. body size, then rate    (routes[].rateLimit.maxBodyBytes, .requestsPerMinute)
  -> accepted: 202, event handed to routes[].target
```

A hard body-size ceiling also applies at the edge before step 1, because an HMAC cannot be computed without reading the body. Step 4 is the per-route limit.

| Check                  | Gateway / ingress controller                                                                                                                                     | Receiver outside the guest (Decision 80 A)                                           | Engine or in-pod receiver                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Path and method        | Yes, always                                                                                                                                                      | Yes                                                                                  | Yes                                                                                           |
| Source allowlist       | Yes when the controller sees the client address (ingress-nginx `whitelist-source-range`). Not possible through the tunnel, where Cloudflare's edge is the source | Yes, from `X-Forwarded-For` or `CF-Connecting-IP`, trusted only from the known proxy | Unverified per engine                                                                         |
| API key header         | Only with implementation-specific policy (unverified per controller)                                                                                             | Yes                                                                                  | OpenClaw only, as `hooks.token`                                                               |
| HMAC and replay window | No                                                                                                                                                               | Yes                                                                                  | Hermes: HMAC yes, timestamp window unverified                                                 |
| Body size              | Yes (hard ceiling)                                                                                                                                               | Yes                                                                                  | [REMOVED 2026-11-13: depended on T3 (T3 server fixed body-size limit) — needs a new decision] |
| Rate limit             | Controller-specific                                                                                                                                              | Yes                                                                                  | [REMOVED 2026-11-13: depended on T3 (T3 server fixed rate limit) — needs a new decision]      |

`providerRanges` (for example GitHub's published hook ranges) are resolved by the operator into CIDRs on a timer; the refresh needs an egress allowance for the operator, not the bot.

#### Decision 80: Which component verifies webhook secrets (OPEN)

Why this is open: the HMAC secret and the API key must be readable by whatever verifies them, and the brief says secrets are never mounted into Kata pods. Native engine receivers run inside the guest.

|            | Option A: Operator-run receiver outside the bot pod                                                                                                                                                                                                                                                | Option B: Engine's native receiver verifies                                                                                                                                                                             | Option C: Split                                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | A receiver Deployment (per bot or per namespace) outside the guest holds both Secrets, runs all four checks, then forwards a pre-verified event to the engine over the pod network, authenticated by a per-bot token or mTLS.                                                                      | The operator renders the routes into the engine's own config. The HMAC secret (and OpenClaw's hook token) is delivered into the guest by the path Decision 22 chooses.                                                  | Allowlist and API key are checked outside the guest (gateway policy or a thin receiver). The HMAC secret goes into the guest and the engine verifies the payload. |
| Trade-offs | No webhook secret in the guest. One verification implementation for every engine, so behaviour is uniform. Costs a new component and image. Engine-native features (Hermes pinned schemes, filters, transforms) are bypassed or duplicated. The forward hop needs its own credential in the guest. | No new component. Uses what each engine ships. Verification order and errors differ per engine. Breaks the secrets rule for every webhook-enabled bot. No uniform API-key check: only OpenClaw has a second credential. | Auth key stays out of the guest. Payload integrity is checked next to the consumer. Two places to debug. Still puts one secret in the guest.                      |
| Fails when | The receiver is down: every bot behind it loses webhooks. The forward credential leaks from the guest: an in-cluster caller can inject events (limited by NetworkPolicy to the receiver's pods).                                                                                                   | The guest is compromised: the attacker reads the HMAC secret and can forge provider events from anywhere the route is reachable.                                                                                        | Same forgery risk as B for the HMAC secret, limited by the outer API key and allowlist.                                                                           |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A adds a receiver image and renderer (the Prime shim design below, moved out of the pod and made engine-neutral) and reduces `internal/webhooks/*.go` to forward-target config. Option C adds gateway auth policy rendering per supported controller, or the thin receiver from A without HMAC.

#### `spec.ingress.cloudflareTunnel`

When `ingress.cloudflareTunnel.enabled` is `true` the operator runs `cloudflared` and renders its ingress rules from `routes[]`: one rule per `hostname` plus the path of the named webhook, pointing at the `<agent>-webhooks` Service, and a final rule that returns 404. A route that names a webhook that is missing or disabled is rejected at admission. Nothing else is reachable through the tunnel: not the `exposure` Service, not [REMOVED 2026-11-13: depended on T3 (T3 server RPC port) — needs a new decision].

- **Credentials.** `credentialsRef` points at a Secret synced by the 1Password operator (`OnePasswordItem`). It is mounted into the `cloudflared` pod only. Never inline, never in the bot.
- **Auth.** API key only: the header named in `apiKey.header` (default `X-API-Key`) compared against `apiKey.secretRef`. The key is scoped per webhook, as decided: each `routes[]` entry carries its own `apiKey`, so one sender's key can be rotated or revoked without touching the others. No Cloudflare Access and no OIDC; both are on the deferred roadmap. `cloudflared` cannot check a header itself, so the check runs in the receiver chosen by Decision 80.
- **HMAC stays.** Per-webhook signatures remain as payload integrity, separate from the API key. A provider that cannot send a custom header (GitHub cannot) cannot pass the API-key check; for those routes the tunnel is unusable unless the key is carried another way. That narrower question is Decision 97.
- **No inbound ports.** The tunnel is an outbound connection, so no LoadBalancer, NodePort or public Ingress is needed. The NetworkPolicy ingress rule allows only the `cloudflared` pods to reach the receiver port.

**The egress exception, stated plainly.** `cloudflared` must reach Cloudflare's edge (port 7844 over TCP and UDP to the `argotunnel.com` regions; hostnames and ports unverified against the notes). The rule is added to the `cloudflared` pod's policy, never the bot's. The bot's egress still goes only through the Envoy proxy. But the namespace now contains a pod with a direct outbound path that bypasses the proxy and its DLP, and that pod can reach the bot's receiver port.

#### Decision 81: Where `cloudflared` runs and how its outbound connection is allowed (OPEN)

Why this is open: the brief allows "sidecar or Deployment", and each placement changes which pod holds the tunnel credential and which pod gets the egress exception.

|            | Option A: Separate Deployment, direct egress                                                                                                                                                            | Option B: Sidecar in the bot pod                                                                                                                                                  | Option C: Separate Deployment, egress through the Envoy proxy                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | One `cloudflared` Deployment per Agent, not under the Kata RuntimeClass. Its own CiliumNetworkPolicy allows `toFQDNs` for the tunnel edge plus DNS; plain NetworkPolicy falls back to Cloudflare CIDRs. | `cloudflared` is a container in the bot pod and reaches the receiver on localhost.                                                                                                | As A, but the pod's only egress is the Envoy proxy, which allowlists the edge hostnames.                                                                                   |
| Trade-offs | Tunnel credential stays out of the guest. The exception is on a pod that runs no agent code. Matches the decided `deployment.*` fields. One more workload per bot.                                      | No extra workload. The tunnel credential is a Secret in the guest. The egress exception lands on the bot pod itself, so the bot's own network namespace has a non-proxy path out. | No policy exception at all. Depends on `cloudflared` working through an HTTP CONNECT proxy, which is unverified; QUIC cannot be proxied this way, so HTTP/2 over TCP only. |
| Fails when | The CNI has no FQDN rules and Cloudflare changes its ranges: the tunnel drops until the CIDR list is refreshed.                                                                                         | The guest is compromised: the attacker holds the tunnel credential and an unproxied egress path.                                                                                  | `cloudflared` does not support the proxy: the tunnel never connects.                                                                                                       |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B moves rendering from a Deployment into the pod template and needs an exemption from the secrets rule. Option C removes the egress policy from `cloudflared.go` and adds edge hosts to the proxy allowlist renderer.

#### Decision 82: Where a webhook route gets its class, hostname and certificate (OPEN)

Why this is open: the decided `webhooks.routes[]` fields have no Gateway or ingress class, hostname or TLS reference, yet the operator must render a working route.

|            | Option A: Reuse `exposure.gateway` / `exposure.ingress` / `exposure.tls`                                                  | Option B: [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (defaults on the PlatformProfile) — how the capability profile is represented needs a new decision] | Option C: New fields under `webhooks`                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Mechanism  | Webhook routes attach to the same Gateway or ingress class and host as the desktop path, on different paths.              | —                                                                                                                                                                       | `webhooks.gateway`, `webhooks.ingress`, `webhooks.tls`, mirroring `exposure`.        |
| Trade-offs | No new fields. Forces `exposure` on for a bot that only wants webhooks, and puts public webhooks on the desktop hostname. | —                                                                                                                                                                       | Full separation of the two paths. Duplicates a field group; changes a decided shape. |
| Fails when | A bot wants webhooks but no desktop exposure.                                                                             | —                                                                                                                                                                       | Authors set `webhooks` and `exposure` routes inconsistently.                         |

Drafting baseline: [REMOVED 2026-11-13: baseline depended on the unconfirmed PlatformProfile CRD kind (Option B) — needs a new decision]

With the tunnel on and no Gateway or Ingress wanted, no route object is needed at all; `cloudflared` targets the Service directly.

#### Decision 83: A webhook arrives for a suspended bot (OPEN)

Why this is open: `lifecycle` idle suspend scales the bot to zero, so the in-pod receiver is gone exactly when an event might be the reason to wake.

|            | Option A: Reject                                                           | Option B: Wake and rely on provider retry                                                                                            | Option C: Buffer and wake                                                               |
| ---------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Mechanism  | The route returns 503 while `Suspended` is true.                           | A component outside the pod sees the request, resumes the bot, returns 503 with `Retry-After`.                                       | An outside receiver verifies, stores the event, resumes the bot, delivers when `Ready`. |
| Trade-offs | Nothing new. Webhooks and idle suspend are mutually exclusive in practice. | No event storage. Depends on each provider's retry policy. Unverified requests can wake a bot unless verification also runs outside. | No lost events. Needs Decision 80 Option A and durable storage that holds payloads.     |
| Fails when | The event mattered.                                                        | The provider does not retry, or retries after the bot idles out again.                                                               | The buffer fills, or the bot never becomes ready.                                       |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Options B and C both need the outside receiver from Decision 80 Option A; C also needs a store and a retention rule under `dataRetention`.

#### Per-engine rendering

Customers write the same `spec.webhooks` and `spec.ingress.cloudflareTunnel` fields for every engine. The operator renders them differently.

| Engine      | Native receiver                                                                                                                                                                               | Rendered into                                                                                        | Notes                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hermes      | Webhook adapter on port 8644, `/webhooks/<route>`, per-route HMAC, pinned signature schemes (generic, github, gitlab, linear), event and payload filters, script transforms, prompt templates | `platforms.webhook` in `config.yaml`, or `WEBHOOK_ENABLED` / `WEBHOOK_PORT` / `WEBHOOK_SECRET`       | All unverified (brief only). `signature.header` and `.algorithm` must map onto a pinned scheme; a combination with no scheme is rejected at admission. `routes[].path` is rewritten to `/webhooks/<name>`. |
| OpenClaw    | Gateway `/hooks`: `/hooks/wake`, `/hooks/agent`, `hooks.mappings`; off by default; dedicated bearer token `hooks.token`; `allowedAgentIds`; `Idempotency-Key`                                 | `hooks.enabled`, `hooks.path`, `hooks.token`, `hooks.mappings` in `openclaw.json`                    | All unverified (brief only). Auth is a bearer token, not HMAC, so `routes[].signature` has no native target and needs Decision 80 Option A or C. Config can be read-only (`OPENCLAW_CONFIG_READONLY=1`).   |
| Prime Agent | None                                                                                                                                                                                          | Shim config                                                                                          | Future work; next subsection. Until built, admission rejects `webhooks.enabled: true` with engine `prime`.                                                                                                 |
| Claude Code | No native webhook receiver is known (headless CLI and SDK only)                                                                                                                               | [REMOVED 2026-11-13: depended on T3 (T3 server scheduled-task webhook route) — needs a new decision] | —                                                                                                                                                                                                          |

[REMOVED 2026-11-13: depended on T3 (description of the T3 server scheduled-task webhook route `/api/hooks/...` and its fixed limits) — needs a new decision]

### Prime Agent webhook gap (FUTURE IMPLEMENTATION, out of smoke-test scope)

**Nothing in this subsection is built for the smoke test.** It records the gap and the brief's design so the CRD shape does not have to change later.

**1. The gap.** Prime Agent (commit `ad16133`) has no HTTP server. It offers a local Unix socket (daemon mode) and, per the brief, ACP over stdio (`prime-agent --mode acp`). `research_engines.md` could not confirm `--mode acp` from any primary source: the README and launch post do not mention ACP, and the one third-party walkthrough that lists it uses a different binary name and cites paths that return 404. The confirmed modes are `-p`, `--mode json` and `--mode rpc` (third-party). The shim's forward path must be confirmed against `prime-agent --help` before any work starts; if ACP is absent, the forward path becomes `--mode rpc` or the daemon socket.

**2. Comparison.**

| Engine   | Native inbound webhooks                                                                                                                                                                                                                                                                      |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hermes   | Native webhook adapter, port 8644, `/webhooks/<route>`, per-route HMAC, pinned signature schemes (generic / github / gitlab / linear), event and payload filters, script transforms, prompt templates. Config: `platforms.webhook` or `WEBHOOK_ENABLED` / `WEBHOOK_PORT` / `WEBHOOK_SECRET`. |
| OpenClaw | Gateway `/hooks` (`/hooks/wake`, `/hooks/agent`, `hooks.mappings`), off by default, dedicated bearer token (`hooks.token`), `allowedAgentIds`, `Idempotency-Key`. Config: `hooks.enabled`, `hooks.path`.                                                                                     |
| Prime    | None. Needs the shim.                                                                                                                                                                                                                                                                        |

**3. The brief's shim design.** The brief calls this the recommended design. It is recorded here as the brief's design, not as a choice made by this part.

- A small receiver container alongside the Prime pod, injected by the operator only when `spec.webhooks.enabled` is `true` AND the engine is `prime`.
- Its config is generated from `spec.webhooks`.
- Per-webhook route matching: path, method, optional event-type header and filters.
- Verification order: source allowlist → API key header → provider HMAC signature with timestamp replay window → body-size and rate limits.
- A payload-to-prompt template per route.
- Idempotency-key dedupe.
- Forward to Prime by opening or reusing an ACP session (`session/new` or `session/prompt`) over stdio or the local socket.
- Returns 202 with a `runId`; optional wait-for-completion mode.
- Status, metrics and audit logging.
- A dead-letter path on failure.

```text
provider / caller
   |  HTTPS
   v
Gateway, Ingress or cloudflared        path + method match, hard body ceiling
   |  (NetworkPolicy: receiver port only)
   v
+------------------------- Prime bot pod (Kata guest) -------------------------+
|  webhook shim                                                                |
|   1 source allowlist      -> 403                                             |
|   2 API key header        -> 401                                             |
|   3 HMAC + timestamp      -> 401 / 410                                       |
|   4 body size, rate limit -> 413 / 429                                       |
|   5 idempotency key seen? -> 200, original runId                             |
|   6 render prompt from template                                              |
|   7 forward ---- ACP session/new or session/prompt ----> prime-agent         |
|        |          (stdio or local Unix socket)            daemon + kernel    |
|        +--> 202 {runId}   (or hold open in wait mode)                        |
|        +--> on failure: dead-letter record, metric, audit line               |
+------------------------------------------------------------------------------+
```

Weak points of this design:

- A sidecar in the same pod shares the guest. The HMAC secret and API key are therefore in the guest, which is Decision 80 Option B by construction. Moving the shim outside the pod (Option A) loses stdio and the Unix socket, so it would need a network forward path that Prime does not have.
- A stdio ACP session has one owner. The shim and the harness cannot both hold it. Either [REMOVED 2026-11-13: depended on T3 (T3 server as bot harness, and the shim forwarding through the T3 server's webhook route) — what the bot harness is needs a new decision], or Prime's daemon socket must accept a second client, which is unverified.
- Prime has no approval system. A webhook-triggered run is ungated except by the sandbox and the egress policy. `approvalPolicy` has nothing to attach to.
- The dead-letter record and idempotency store hold payloads on the bot's volume; `dataRetention` must cover them.

**4. CRD mapping.** The same `spec.webhooks` and `spec.ingress.cloudflareTunnel` fields apply to all three engines. The operator renders them into Hermes routes, OpenClaw `hooks.*`, or shim config, so customers configure webhooks identically regardless of engine. No Prime-specific field is added.

**5. Open questions.**

- Session reuse versus a new session per event. Reuse keeps context but lets one payload influence later runs; a new session isolates events but loses memory.
- Concurrency limits per webhook and per bot, and how they interact with `budgets` (subagent count).
- Ordering: whether events on one route are delivered in arrival order when runs overlap.
- Back-pressure: queue depth, and whether a full queue answers 429 or 503.
- Replay storage: where idempotency keys and seen timestamps live, for how long, and whether they survive a pod restart.
- Suspended bots: wake on webhook or reject (Decision 83). A sidecar cannot answer when the pod is scaled to zero.
- Wait-for-completion mode: maximum hold time against gateway and tunnel timeouts.
- What `target: handler` means for an engine with no handler concept.

**Nothing in this subsection is built for the smoke test.** The smoke test does not enable `spec.webhooks` for any engine unless Decision 6 says otherwise.

### Agent: the main CRD

**Critique first.** The decision owner's rule is that every field group in section 6a of the brief is REQUIRED: not optional, not proposed. Taken at face value this has three costs.

1.  **The smallest valid `Agent` is long.** Section 6a lists 21 groups (the 17 counted in the Overview plus four added on 13 Nov 2026: the air-gapped network posture, `webhooks`, `ingress.cloudflareTunnel` and `auth`). On top sit the six groups decided earlier (`engine`, the provider profile reference and [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`platformProfileRef` field) — needs a new decision], `workload`, `storage`, `sandbox`).
2.  **"Required" in a Kubernetes CRD interacts with defaulting.** The API server applies schema defaults before it checks `required`. A required field with a default can never be missing, so "required" on such a field tells the user nothing. The only reading that can be checked is: **every group is present in the stored object after defaulting**, so `kubectl get agent -o yaml` always shows the full parameter set and no controller branches on "is this group nil".
3.  **Present is not the same as active.** A group whose default is "off" (`lifecycle.idleSuspendAfter: 0s`, `webhooks.enabled: false`) satisfies the rule and does nothing. Other groups have no safe static default at all (a cost cap, an owner, a storage class). Which of those the user must write is Decision 31. Which groups a controller acts on in the smoke test is Decision 6. How defaults that depend on the platform capability profile [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision] are applied is Decision 10, because schema defaults can only be constants.

**Shape.** One `Agent` is one bot. The operator renders it into one StatefulSet with `replicas: 1` (or `0` when suspended) and one PVC from `volumeClaimTemplates`. The spec is grouped by concern: what runs (`engine`, `image`, `models`, `rollout.versions`), where it runs (`workload`, `storage`, `sandbox`, `resources`, `scheduling`, `securityContext`, `identity`), what it may do (`budgets`, `approvalPolicy`, `sandbox.network`), how it is reached (`exposure`, `auth`, `webhooks`, `ingress.cloudflareTunnel`), what it keeps (`workspace`, `dataRetention`), how it changes over time (`lifecycle`, `probes`, `rollout`) and who owns it (`tenancy`). The common-pattern additions (`env` through `terminationGracePeriodSeconds`) and `Agent.status` are specified in the next section and are only referenced here.

The table shows, against the Decision 31 drafting baseline, who fills each group.

| Group                                                                                                                                | Who fills it                                                                                          | Note                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `engine`                                                                                                                             | User writes `type`                                                                                    | `configRef` optional                                       |
| `providerProfileRef`, [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`platformProfileRef` field) — needs a new decision] | User writes                                                                                           | Names of existing objects                                  |
| `workload`                                                                                                                           | Default (`mode: stateful`)                                                                            |                                                            |
| `storage`                                                                                                                            | User writes `storageClassName`; rest defaulted                                                        | Decision 5                                                 |
| `sandbox`                                                                                                                            | User writes `isolation.runtimeClassName`; rest defaulted                                              | Class names are cluster-specific                           |
| `resources`                                                                                                                          | User writes                                                                                           | No safe constant; a wrong default starves or wastes a node |
| `scheduling`                                                                                                                         | Default (empty)                                                                                       |                                                            |
| `securityContext`                                                                                                                    | Default (hardened)                                                                                    |                                                            |
| `identity`                                                                                                                           | Default (own ServiceAccount, no RBAC, no token mount)                                                 |                                                            |
| `image`                                                                                                                              | User writes `registry`, `repository`, and `tag` or `digest`                                           | No registry default is allowed                             |
| `lifecycle`                                                                                                                          | Default (all three timers off)                                                                        | Present, inert                                             |
| `budgets`                                                                                                                            | User writes at least one cap                                                                          | A default of "no cap" would be a label, not a control      |
| `models`                                                                                                                             | User writes `fallbackChain` (one entry minimum)                                                       |                                                            |
| `approvalPolicy`                                                                                                                     | Default (every class `always`)                                                                        |                                                            |
| Network posture                                                                                                                      | Default (deny both directions)                                                                        | Not a key of its own                                       |
| `webhooks`, `ingress.cloudflareTunnel`, `exposure`                                                                                   | Default (`enabled: false`)                                                                            |                                                            |
| `auth`                                                                                                                               | Default (`mode: apiKey`); `secretRef` required only when `exposure.enabled`                           |                                                            |
| `workspace`                                                                                                                          | Default (no repo, no snapshots)                                                                       |                                                            |
| `dataRetention`                                                                                                                      | Default                                                                                               |                                                            |
| `probes`                                                                                                                             | [REMOVED 2026-11-13: depended on T3 (T3 descriptor endpoint as probe default) — needs a new decision] |                                                            |
| `rollout`                                                                                                                            | User writes `versions.engine` and `versions.harness`; rest defaulted                                  | A defaulted version is not a pin                           |
| `tenancy`                                                                                                                            | User writes                                                                                           |                                                            |

### Previously decided fields

Types are Go/kubebuilder types. "Honored by" says which sandbox provider or platform feature makes the field real. A field a provider or platform cannot honor is rejected at admission, never ignored (survey mapping rule; CUJ 5).

#### `engine`

| Path                            | Type                                                                      | Default           | What it does                                                                                                                      | Honored by    |
| ------------------------------- | ------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `engine.type`                   | enum `claude-code` \| `hermes` \| `openclaw` \| `prime-agent` \| `cursor` | none (required)   | Selects the engine CLI the harness starts. `cursor` is reserved and rejected at admission.                                        | All providers |
| `engine.configRef.name`, `.key` | ConfigMap key reference, same namespace                                   | unset             | Engine configuration file. Never a Secret and never an inline value; credentials come through `providerProfileRef` (Decision 22). | All           |
| `engine.configMode`             | enum `readOnly` \| `seed` \| `overwrite`                                  | per engine, below | `readOnly`: mount the ConfigMap. `seed`: copy to the PVC on first start only. `overwrite`: copy on every start.                   | All           |

| Engine        | Format                                   | Default `configMode` | Reason                                                                                                                                                                          |
| ------------- | ---------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hermes`      | YAML (`config.yaml` under `HERMES_HOME`) | `seed`               | Hermes writes its allowlist, skills and memories back into its home (`research_engines.md`). The brief records only "YAML"; the writable-home requirement is from the research. |
| `openclaw`    | JSON5                                    | `readOnly`           | Read-only ConfigMap works when the process environment sets the engine's read-only config flag; the state directory still needs the PVC.                                        |
| `prime-agent` | JSON                                     | `seed`               | Needs a writable location on the PVC. Path and environment override are unverified.                                                                                             |
| `claude-code` | settings JSON                            | `readOnly`           | Mounted as managed settings; the writable config directory is placed on the PVC.                                                                                                |

Weak point: with `seed`, later ConfigMap edits never reach the bot; with `overwrite`, anything the engine wrote into its config (for example an "always allow" entry) is lost at restart. Neither is silent only if the field is visible, which is why it is a field and not an internal rule.

#### `providerProfileRef`

| Path                                                                                                                                                     | Type                 | Default         | What it does                                                                                                                              | Honored by |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `providerProfileRef.name`                                                                                                                                | LocalObjectReference | none (required) | Default `ProviderProfile` (same namespace) for model endpoints and credential references. `models.fallbackChain` entries may name others. | All        |
| [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`platformProfileRef` field) — how the capability profile is represented needs a new decision] | —                    | —               | —                                                                                                                                         | —          |

#### `workload`

| Path            | Type                           | Default    | What it does                                                                                                     | Honored by                                                       |
| --------------- | ------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `workload.mode` | enum `stateful` \| `ephemeral` | `stateful` | `stateful` renders a StatefulSet with one replica. `ephemeral` is reserved and rejected at admission. Immutable. | All (Decision 2 decides what the pod holds for remote providers) |

#### `storage`

| Path                       | Type              | Default           | What it does                                                               | Honored by                                              |
| -------------------------- | ----------------- | ----------------- | -------------------------------------------------------------------------- | ------------------------------------------------------- |
| `storage.storageClassName` | string            | see Decision 5    | Class of the bot's PVC. Immutable (`volumeClaimTemplates` cannot change).  | Any CSI class listed in the platform capability profile |
| `storage.size`             | resource.Quantity | `20Gi`            | PVC size. May only grow; growth needs a class with `allowVolumeExpansion`. | Same                                                    |
| `storage.accessModes`      | []string          | `[ReadWriteOnce]` | PVC access modes. Immutable.                                               | Same                                                    |

Kata compatibility: a Kata pod mounts a PVC through the guest (virtio-fs or a block device). Admission checks the pair (`storageClassName`, `sandbox.isolation.runtimeClassName`) against the platform capability profile's list of classes confirmed to work under each RuntimeClass. A pair not on the list is rejected. Filesystem-mode PVCs are mounted on the host by the kubelet and shared into the guest over virtio-fs, so most CSI classes should work, but no per-driver compatibility matrix exists (`research_infra.md` item 1). The list for servers.com is unverified until the Verification Plan check runs.

#### Decision 5: Behaviour when `storage.storageClassName` is omitted (OPEN)

Why this is open: the brief says the storage class is a CRD input and leaves "cluster default versus required" open. The three behaviours differ in what a user must know and in whether the Kata compatibility check can run at admission.

|            | Option A: reject at admission                                                                            | Option B: cluster default StorageClass                                                                                                                                           | Option C: [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (default storage class named in a PlatformProfile field) — needs a new decision] |
| ---------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The field is required with no default. An `Agent` without it is refused with a message naming the field. | The operator leaves `storageClassName` out of the claim template; Kubernetes binds to the class annotated as cluster default. The resolved class is recorded in `status.volume`. | —                                                                                                                                                    |
| Trade-offs | No hidden behaviour; the Kata check always has a name to check. Every user must know a class name.       | Shortest spec. The class is not visible in the spec, and the Kata check needs a live lookup of the default class.                                                                | —                                                                                                                                                    |
| Fails when | A user copies a sample between clusters with different class names; the error is immediate.              | The cluster has no default class (PVC stays `Pending`), has two, or the default is a class that does not work under Kata; found only at pod start.                               | —                                                                                                                                                    |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to B, remove the required marker, add the default-class lookup to the capability check and one status field; to C, [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (Option C removed) — needs a new decision].

#### `sandbox`

Starting point is the survey's "Draft CRD sandbox spec". Changes: both AWS-only providers and the `isolation.mode` field are removed; `isolation.class` and `isolation.modalRuntime` are removed because they belong to providers not in scope; the survey's `sandbox.resources` and `sandbox.lifecycle` move to the top-level `resources` and `lifecycle` groups; `defaultEgress` and `network.egress` merge into `network.egress.mode`.

| Path                                     | Type                                                               | Default                                   | What it does                                                                                                                                                                      | Honored by                                                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sandbox.provider`                       | enum `kata` \| `opensandbox` \| `e2b`                              | `kata`                                    | Where untrusted code is isolated.                                                                                                                                                 | `kata`: pod under a Kata RuntimeClass. `opensandbox`: lifecycle API, pinned to `kata` / `kata-fc`. `e2b`: Cloud or Embed.                              |
| `sandbox.requireOwnKernel`               | bool                                                               | `true`                                    | Refuses any runtime that shares the host kernel. May be `false` only when the platform capability profile turns the rule off (Decision 4).                                        | Admission check; all providers                                                                                                                         |
| `sandbox.isolation.runtimeClassName`     | string                                                             | none (required for `kata`, `opensandbox`) | RuntimeClass of the pod: `kata`, `kata-clh`, `kata-fc`, `kata-qemu`, or `gvisor` when the own-kernel rule is off. Must be listed in the platform capability profile.              | `kata`, `opensandbox`. Rejected for `e2b` (no pod runtime to choose).                                                                                  |
| `sandbox.isolation.vmm`                  | enum `qemu` \| `cloud-hypervisor` \| `firecracker` \| `dragonball` | unset                                     | Asserts which VMM the RuntimeClass uses. The operator does not configure the VMM; it checks the value against the profile's record for that class.                                | `kata`, `opensandbox`. For `e2b` only `firecracker` is accepted (fixed by the provider).                                                               |
| `sandbox.network.egress.mode`            | enum `deny-all` \| `allowlist`                                     | `deny-all`                                | Outbound policy. `allow-all` is not in the enum.                                                                                                                                  | All three                                                                                                                                              |
| `sandbox.network.egress.allowDomains`    | []string (FQDN or `*.` pattern)                                    | `[]`                                      | Hosts the bot may reach. Requires `mode: allowlist`.                                                                                                                              | `kata`/`opensandbox`: Cilium FQDN policy plus the egress proxy; rejected when the profile reports no FQDN support. `e2b`: provider domain allowlist.   |
| `sandbox.network.egress.allowCIDRs`      | []CIDR                                                             | `[]`                                      | IP ranges the bot may reach.                                                                                                                                                      | NetworkPolicy on any CNI; `e2b`                                                                                                                        |
| `sandbox.network.egress.denyCIDRs`       | []CIDR                                                             | `[169.254.169.254/32]`                    | Ranges denied even if an allow rule matches. The operator always adds the link-local metadata address; admission rejects an `allowCIDRs` entry that overlaps it.                  | In-cluster: Cilium deny policy (plain NetworkPolicy has no deny rule, so on other CNIs the range is carved out of the allow rules). `e2b`: unverified. |
| `sandbox.network.egress.interceptTLS`    | bool                                                               | `false`                                   | Egress proxy terminates TLS to inspect and rewrite requests. Depth is Decision 8. Needs the proxy CA in `trust`.                                                                  | In-cluster egress proxy; `e2b` request transforms                                                                                                      |
| `sandbox.network.egress.secretInjection` | bool                                                               | `false`                                   | Tool and model credentials are added at the proxy and never enter the guest. If set and the provider cannot do it, reconcile fails; it does not fall back to mounting the secret. | Same as `interceptTLS` (injection into HTTPS needs interception)                                                                                       |
| `sandbox.credentialsRef.name`, `.key`    | SecretKeySelector, same namespace                                  | unset                                     | API key for a remote provider. Read by the operator only; never mounted into the bot (Decision 22).                                                                               | Required for `e2b`; `opensandbox` when its API needs a key (unverified); rejected for `kata`                                                           |

Reserved, not implemented (accepted by no admission path today): `daytona`, `modal`, `prime`, `cloudflare`, `vercel`, `fly-sprites`, `northflank`, `edera`, `microsandbox`, `unikraft`, `flintlock`, `peerspan`.

### The decided main parameter set (brief section 6a)

Each group gives the brief's justification, a field table, the component that enforces it, and a weak point. "Enforced by" separates a real control from a label. Whether the enforcing component exists in the smoke test is Decision 6.

#### `resources`

Justification (brief): "Stops one bot from starving the node."

| Path                            | Type                | Default                                                      | What it does                                                                                                                   |
| ------------------------------- | ------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `resources.requests`, `.limits` | corev1.ResourceList | none (required: `cpu` and `memory` requests, `memory` limit) | Applied to the bot container. Keys: `cpu`, `memory`, `ephemeral-storage`, and extended GPU resources such as `nvidia.com/gpu`. |

Enforced by: kubelet and the container runtime through the pod spec; for `e2b` the operator maps CPU and memory to the provider's sandbox size.

Weak point: under Kata the limit sizes the guest VM, and the VM's own overhead is charged through the RuntimeClass `overhead`, not this field. GPU passthrough into a Kata guest is unverified on our nodes.

#### `scheduling`

Justification (brief): "Pins heavy bots to the right nodes and keeps critical ones running."

| Path                                   | Type                              | Default | What it does                  |
| -------------------------------------- | --------------------------------- | ------- | ----------------------------- |
| `scheduling.nodeSelector`              | map[string]string                 | `{}`    | Node label match.             |
| `scheduling.tolerations`               | []corev1.Toleration               | `[]`    | Taints the bot tolerates.     |
| `scheduling.affinity`                  | corev1.Affinity                   | unset   | Node and pod affinity.        |
| `scheduling.topologySpreadConstraints` | []corev1.TopologySpreadConstraint | `[]`    | Spread across nodes or zones. |
| `scheduling.priorityClassName`         | string                            | unset   | Preemption priority.          |

Enforced by: the scheduler through the pod spec. Ignored for `e2b`; setting any field there is rejected.

Weak point: a RuntimeClass can carry its own `scheduling.nodeSelector`. If it conflicts with this group the pod stays `Pending`, and the cause is in a different object from the one the user edited. With one replica, topology spread only matters relative to other bots.

#### `securityContext`

Justification (brief): "Baseline hardening under the sandbox."

| Path                                                   | Type                                 | Default                                            | What it does                                  |
| ------------------------------------------------------ | ------------------------------------ | -------------------------------------------------- | --------------------------------------------- |
| `securityContext.runAsNonRoot`                         | bool                                 | `true`                                             | Refuses UID 0.                                |
| `securityContext.runAsUser`, `.runAsGroup`, `.fsGroup` | int64                                | image default; `fsGroup` = group of the image user | Process identity and PVC ownership.           |
| `securityContext.allowPrivilegeEscalation`             | bool                                 | `false`                                            | Blocks setuid gain.                           |
| `securityContext.capabilities.drop`                    | []string                             | `[ALL]`                                            | Capabilities removed. `add` is not exposed.   |
| `securityContext.seccompProfile.type`                  | enum `RuntimeDefault` \| `Localhost` | `RuntimeDefault`                                   | Syscall filter.                               |
| `securityContext.readOnlyRootFilesystem`               | bool                                 | `true`                                             | Root filesystem mounted read-only.            |
| `securityContext.writablePaths`                        | []string                             | `[/tmp]`                                           | Paths outside the PVC that get an `emptyDir`. |

Enforced by: kubelet and the runtime through the pod spec. Admission rejects `privileged`, host namespaces and added capabilities, which have no field here.

Weak point: `readOnlyRootFilesystem` breaks any engine that writes outside the PVC unless each path is declared in `writablePaths`. Read-only root is documented for OpenClaw and undocumented for Hermes (`research_engines.md`), so the default may need to be `false` for some engines until tested. Inside a Kata guest these settings restrict the workload in the guest, not the VM boundary.

#### `runtimeClassName`

Justification (brief): "Kernel isolation per bot, tied to the sandbox provider and capability profiles."

The field lives at `sandbox.isolation.runtimeClassName` (table above). It is not repeated at the top level for two reasons. A pod has exactly one runtime class, so two fields could disagree and one would have to win without the user seeing which. And the valid values depend on `sandbox.provider` and `sandbox.requireOwnKernel`; keeping the three together lets one validation rule cover them.

Enforced by: an admission check against the platform capability profile (class exists, class satisfies the own-kernel rule), then kubelet through `pod.spec.runtimeClassName`.

Weak point: the RuntimeClass name is only a name. Admission trusts the profile's statement that `kata` maps to a VM runtime; if a node's handler is misconfigured, the pod runs under whatever that handler is. The brief lists gVisor as a value while the survey rejects it as a boundary; this design allows `gvisor` only when the profile turns the own-kernel rule off (Decision 4).

#### `identity`

Justification (brief): "Least-privilege Kubernetes API access, so a compromised bot can't reach the cluster."

| Path                                    | Type                       | Default        | What it does                                                   |
| --------------------------------------- | -------------------------- | -------------- | -------------------------------------------------------------- |
| `identity.serviceAccount.create`        | bool                       | `true`         | Operator creates one ServiceAccount per bot.                   |
| `identity.serviceAccount.name`          | string                     | `<agent name>` | Name to create or, with `create: false`, to use.               |
| `identity.serviceAccount.annotations`   | map[string]string          | `{}`           | Workload-identity annotations.                                 |
| `identity.automountServiceAccountToken` | bool                       | `false`        | Whether the pod gets an API token.                             |
| `identity.rbac.scope`                   | enum `none` \| `namespace` | `none`         | `none`: no Role. `namespace`: a Role with exactly `rules`.     |
| `identity.rbac.rules`                   | []rbacv1.PolicyRule        | `[]`           | Rules of the generated Role. Cluster-wide rules have no field. |

Enforced by: the operator's reconciler (creates ServiceAccount, Role, RoleBinding) and the API server's RBAC authorizer.

Weak point: `none` conflicts with any engine or tool that needs the Kubernetes API (a deploy tool, `kubectl` in a task). Such a bot needs `namespace` scope and a mounted token, and then the default-deny network policy must also allow the API server address. With `create: false` the operator cannot know what the named ServiceAccount is already bound to, so the field no longer proves least privilege.

#### `image`

Justification (brief): customers bring their own registry "and only images they trust and that pass verification run."

| Path                                                                  | Type                                         | Default              | What it does                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | -------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `image.registry`                                                      | string                                       | none (required)      | Registry host and optional path prefix, for example `registry.example.com/agents`.                                                                                                                                                                                 |
| `image.repository`                                                    | string                                       | none (required)      | Repository under the registry, for example `bot-claude-code`.                                                                                                                                                                                                      |
| `image.tag`                                                           | string                                       | unset                | Tag. `latest` is rejected.                                                                                                                                                                                                                                         |
| `image.digest`                                                        | string (`sha256:…`)                          | unset                | Digest pin. At least one of `tag`, `digest` is required. With both, the operator resolves the tag and fails if it does not match the digest. With tag only, the operator resolves it once and renders the pod by digest; the resolved value is recorded in status. |
| `image.pullPolicy`                                                    | enum `IfNotPresent` \| `Always` \| `Never`   | `IfNotPresent`       | Container pull policy.                                                                                                                                                                                                                                             |
| `image.pullSecrets`                                                   | []LocalObjectReference                       | `[]`                 | Pull secrets, added to every pod the operator renders.                                                                                                                                                                                                             |
| `image.rewrite[]`                                                     | list of `{sourcePrefix, targetPrefix}`       | `[]`                 | Mirror rewrite. Applied to every image reference the operator renders: bot, sidecars, init containers, egress proxy, tunnel. First match wins.                                                                                                                     |
| `image.allowedRegistries`                                             | []string (prefixes)                          | `[<image.registry>]` | After rewrite, every rendered image must match one prefix or reconcile fails.                                                                                                                                                                                      |
| `image.verification.cosign.keys[]`                                    | list of `{secretRef \| configMapRef, key}`   | `[]`                 | Public keys; one valid signature passes.                                                                                                                                                                                                                           |
| `image.verification.cosign.keyless[]`                                 | list of `{issuer, subject \| subjectRegExp}` | `[]`                 | Accepted signing identities.                                                                                                                                                                                                                                       |
| `image.verification.cosign.rekorURL`, `.ignoreTlog`                   | string, bool                                 | public log, `false`  | Transparency log to check, or skip it for offline sites.                                                                                                                                                                                                           |
| `image.verification.notation.trustStoreRef`, `.trustPolicyRef`        | ConfigMap references                         | unset                | Notation trust store and trust policy.                                                                                                                                                                                                                             |
| `image.verification.slsa.builderID`, `.sourceRepository`, `.minLevel` | string, string, int                          | unset                | Required provenance attestation content.                                                                                                                                                                                                                           |
| `image.verification.mode`                                             | enum `enforce` \| `warn` \| `off`            | `off`                | `enforce` blocks rendering on failure; `warn` sets `ImageVerified=False` and continues.                                                                                                                                                                            |
| `image.caBundleRef`                                                   | ConfigMap key reference                      | unset                | CA for a private registry.                                                                                                                                                                                                                                         |
| `image.insecureRegistries`                                            | []string                                     | `[]`                 | Hosts where plain HTTP or unverified TLS is accepted.                                                                                                                                                                                                              |

The verification block is optional content inside a required group, as the brief words it ("an optional signature/provenance verification block"); `mode: off` is the stored default.

What a pod spec can carry, and what it cannot (`research_infra.md` item 8: registry mirrors, CA trust and `skip_verify` are containerd node configuration under `/etc/containerd/certs.d/<registry>/hosts.toml`, not CRD or pod fields; a Kata guest-pull path may also need the CA inside the guest, unverified):

| Field                                                | Honored from the pod spec                                                                | Needs something else                                                                                                           |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `registry`, `repository`, `tag`, `digest`, `rewrite` | Yes. They only change the image string, and the kubelet pulls by digest.                 | Nothing.                                                                                                                       |
| `pullPolicy`, `pullSecrets`                          | Yes.                                                                                     | Nothing.                                                                                                                       |
| `allowedRegistries`                                  | Only for pods this operator renders.                                                     | A cluster policy engine to cover pods created any other way.                                                                   |
| `verification.*`                                     | No. Neither the kubelet nor the pod spec has a signature check.                          | The operator or a policy engine (Decision 14).                                                                                 |
| `caBundleRef`, `insecureRegistries`                  | No. They configure the operator's own registry client (tag resolution, signature fetch). | Node-level container runtime configuration so the node itself trusts or tolerates that registry. The operator cannot set this. |

That gap is the reason for Decision 14.

Enforced by: the operator's reconciler (rewrite, allowlist, digest resolution) and kubelet (pull by digest); verification per Decision 14.

Weak point: `caBundleRef` and `insecureRegistries` read as if they make a private registry work. They do not: if the nodes do not trust the registry, the operator verifies the image and the pull still fails. Keyless verification needs egress from the operator to the issuer and the log, which an air-gapped site does not have.

#### Decision 14: Who verifies image signatures and provenance (OPEN)

Why this is open: the pod spec cannot express verification, so some component must do it before the pod exists. The candidates differ in what the customer must already run and in which pods are covered.

|            | Option A: operator verifies                                                                                                                                                            | Option B: delegate to a cluster policy engine                                                                                                                                                                                | Option C: both                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Before rendering the StatefulSet the operator fetches signatures and attestations, checks them against `image.verification`, pins the digest, and sets `ImageVerified`.                | The operator translates `image.verification` into the policy objects of an engine the customer runs (Sigstore policy-controller or Ratify) and reads back the result. The engine's admission webhook blocks unverified pods. | A, plus generated policy objects where the platform capability profile reports an engine.                                       |
| Trade-offs | No cluster prerequisite; identical on every cluster. The operator needs registry credentials, verification libraries and their CVE upkeep. Only pods the operator renders are covered. | Covers every pod in the namespace, and customers who already run an engine keep one source of truth. Needs one renderer per engine and RBAC to write policy objects, which are often cluster-scoped.                         | Works with or without an engine. Two code paths, and two verdicts that can disagree.                                            |
| Fails when | Someone edits the StatefulSet directly, or the registry content changes between verification and a later mutable-tag pull (closed only because the pod is pinned by digest).           | No engine is installed, the engine's webhook is set to fail open, or the engine's policy schema changes under the generated objects.                                                                                         | The operator passes an image the engine rejects (different trust roots); the pod is blocked while the `Agent` reports verified. |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to B, drop the verifier package and add one policy renderer per supported engine plus the RBAC for it; to C, keep A and add the renderers behind a platform capability profile flag.

#### `lifecycle`

Justification (brief): "Scales idle bots to zero and kills runaway tasks."

| Path                         | Type            | Default    | What it does                                                                                                          |
| ---------------------------- | --------------- | ---------- | --------------------------------------------------------------------------------------------------------------------- |
| `lifecycle.idleSuspendAfter` | metav1.Duration | `0s` (off) | After this long idle, scale the StatefulSet to zero, keep the PVC, set `Suspended=True`.                              |
| `lifecycle.ttl`              | metav1.Duration | `0s` (off) | Age from creation after which the bot is suspended; what happens to the object and PVC then follows `deletionPolicy`. |
| `lifecycle.maxRuntime`       | metav1.Duration | `0s` (off) | Upper bound on running time. What is bounded is Decision 30.                                                          |

"Idle" means no running turn and no pending approval, measured from `status.lastActivityTime`. A bot waiting for approval is not idle: suspending it would drop the pending request without telling the approver. If `ttl` or `maxRuntime` expires during a pending approval, the operator suspends, sets `AwaitingApproval=False` with reason `ExpiredWhileSuspending`, and emits an Event, so the loss is stated.

Enforced by: the operator's reconciler, using an activity signal from the harness.

Weak point: the operator cannot see turns by itself. It depends on the harness reporting activity; if that signal is missing or stale, the choice is between suspending a working bot and never suspending. `maxRuntime` stops a pod mid-write: files half-written and uncommitted git state stay on the PVC as they were, limited only by `terminationGracePeriodSeconds`.

#### Decision 30: What `lifecycle.maxRuntime` bounds (OPEN)

Why this is open: the brief says "max runtime" kills "runaway tasks". A task is a turn, but the object the operator can stop is a pod. The two readings need different enforcers.

|            | Option A: per turn                                                               | Option B: per pod session                                                                                     | Option C: two fields                                                         |
| ---------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Mechanism  | The harness cancels a turn that runs longer than the limit. The pod stays up.    | The operator scales the StatefulSet to zero when the pod has run longer than the limit since it last started. | `lifecycle.maxTurnDuration` (harness) and `lifecycle.maxRuntime` (operator). |
| Trade-offs | Matches "runaway task"; no state is lost. Needs harness support for each engine. | Needs only the operator. Kills healthy long-lived bots on a timer, which contradicts "long-lived bot".        | Both meanings are available. One more field, and two timers to explain.      |
| Fails when | The engine ignores cancellation or the harness itself is wedged.                 | A legitimate long turn is cut mid-write.                                                                      | Users set one and expect the behaviour of the other.                         |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to A, move enforcement from the reconciler to the harness and add a cancel path per engine; to C, add one field and both enforcers.

#### `budgets`

Justification (brief): "A bad loop can't burn credits, which matters since speed beats cost."

| Path                                   | Type                   | Default | What it does                                                                                          |
| -------------------------------------- | ---------------------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `budgets.tokens.perTurn`, `.perDay`    | int64                  | unset   | Token caps (input plus output).                                                                       |
| `budgets.cost.currency`                | string (ISO 4217)      | `USD`   | Currency of the caps.                                                                                 |
| `budgets.cost.perDay`, `.perMonth`     | decimal string         | unset   | Spend caps. Strings, because CRDs should not carry floats.                                            |
| `budgets.rateLimits.requestsPerMinute` | int32                  | unset   | Model calls per minute.                                                                               |
| `budgets.maxConcurrentSubagents`       | int32                  | `4`     | Subagents running at once.                                                                            |
| `budgets.onExceeded`                   | enum `pause` \| `stop` | `pause` | `pause`: refuse new model calls, keep the pod, set `BudgetExceeded=True`. `stop`: also scale to zero. |

Admission requires at least one of the token or cost caps.

Enforced by: Decision 12 (the metering point). The operator sets the condition from `status.usage`.

Weak point: a token or cost cap is only as good as the metering point, and that point must see every model call. An engine that calls a provider directly, or a fallback entry that routes through a different provider, is not counted. Cost needs a price table per model that goes stale. `maxConcurrentSubagents` can only be enforced inside the engine; engines without such a setting make it a label.

#### `models`

Justification (brief): "Fable, then Cursor, then others, plus per-call timeouts. An outage doesn't stall bots."

| Path                          | Type                                                            | Default                   | What it does                                                   |
| ----------------------------- | --------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------- |
| `models.fallbackChain[]`      | ordered list, min 1                                             | none (required)           | Tried in order.                                                |
| `…[].providerProfileRef.name` | LocalObjectReference                                            | `spec.providerProfileRef` | Provider for this entry.                                       |
| `…[].model`                   | string                                                          | none (required)           | Model id; must be listed in that `ProviderProfile`.            |
| `…[].perCallTimeout`          | metav1.Duration                                                 | `models.perCallTimeout`   | Timeout for one call to this entry.                            |
| `…[].maxRetries`              | int32                                                           | `models.maxRetries`       | Retries on this entry before moving on.                        |
| `models.perCallTimeout`       | metav1.Duration                                                 | `120s`                    | Default per-call timeout.                                      |
| `models.totalTimeout`         | metav1.Duration                                                 | `10m`                     | Bound across the whole chain for one call.                     |
| `models.maxRetries`           | int32                                                           | `2`                       | Default retries per entry.                                     |
| `models.fallbackOn`           | []enum `http429` \| `http5xx` \| `timeout` \| `connectionError` | all four                  | What moves to the next entry. A 4xx other than 429 never does. |

```yaml
models:
  fallbackChain:
    - model: claude-fable-5-2 # default ProviderProfile
    - providerProfileRef: { name: cursor }
      model: cursor-default
    - providerProfileRef: { name: other }
      model: other-default
```

Enforced by: the engine harness, which renders the chain into the engine's own fallback setting, or the egress proxy if model calls are routed through it (follows Decision 12 and Decision 22).

Weak point: engines differ. Claude Code accepts at most three fallback models and Prime Agent's fallback is undocumented (`research_engines.md`); a chain the engine cannot express must be rejected, not truncated. Cursor is an agent product, not a model endpoint, so "then Cursor" may mean a different engine; that cannot be done by a model chain inside one bot (unverified how the owner intends it). Fallback mid-turn changes model behaviour with no user action.

#### `approvalPolicy`

Justification (brief): "The enforcement point for the EGM decision gates."

| Path                                       | Type                                            | Default             | What it does                                                                                              |
| ------------------------------------------ | ----------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------- |
| `approvalPolicy.actions.<class>.require`   | enum `always` \| `never` \| `outside-allowlist` | `always`            | Classes: `shell`, `push`, `deploy`, `spend` (from the brief), plus `fileWrite` and `network`.             |
| `approvalPolicy.actions.<class>.allowlist` | []string                                        | `[]`                | Class-specific patterns: command prefixes, git remotes, path globs, hosts. Used with `outside-allowlist`. |
| `approvalPolicy.actions.spend.threshold`   | decimal string                                  | `0`                 | Spend above this needs approval.                                                                          |
| `approvalPolicy.approvers`                 | []string                                        | `[<tenancy.owner>]` | Identities allowed to approve.                                                                            |
| `approvalPolicy.timeout`                   | metav1.Duration                                 | `30m`               | How long a request waits.                                                                                 |
| `approvalPolicy.onTimeout`                 | enum `decline`                                  | `decline`           | Only value. A timeout never approves.                                                                     |

A pending request sets `AwaitingApproval=True`. Voice can never satisfy the policy (Decision 9). Where the check runs is Decision 13.

Enforced by: Decision 13 (engine harness permission hook, [REMOVED 2026-11-13: depended on T3 (T3 server as approval enforcement point) — needs a new decision]).

Weak point: the classes are the operator's vocabulary and each engine has its own. Mapping "this tool call is a deploy" is a guess for anything run through a shell. Prime Agent has no approval hook (`research_engines.md`), so for that engine only the sandbox limits actions. `approvers` means little while `auth` has only an API key: whoever holds the key is the approver.

#### Network posture

Justification (brief): "air-gapped by default. NO inbound and NO outbound access unless explicitly allowed."

This group has no key of its own. It is the combination of defaults in other groups, plus one rule: the operator always renders a default-deny policy for both directions, and no field turns that off.

| Path                               | Default    | Effect                                                                       |
| ---------------------------------- | ---------- | ---------------------------------------------------------------------------- |
| `sandbox.network.egress.mode`      | `deny-all` | No outbound traffic except DNS to the cluster resolver and the egress proxy. |
| `exposure.enabled`                 | `false`    | No Service route from outside the namespace.                                 |
| `webhooks.enabled`                 | `false`    | No webhook routes.                                                           |
| `ingress.cloudflareTunnel.enabled` | `false`    | No tunnel.                                                                   |

Enforced by: the CNI, from a NetworkPolicy and (on Cilium) a CiliumNetworkPolicy rendered by the operator; the egress proxy for allowlisted hosts.

Weak point: on a CNI that does not enforce NetworkPolicy the objects exist and do nothing; the platform capability profile must report enforcement and `EgressEnforced` must reflect it. With all four defaults in place nothing can reach the bot, including the desktop app, so the smoke test needs the decided desktop-to-bot transport (Cloudflare Tunnel; Simon, 2026-11-13) turned on.

#### `webhooks`

Justification (brief): "opt-in inbound webhook receiver, disabled by default."

| Path                                               | Type                            | Default                   | What it does                            |
| -------------------------------------------------- | ------------------------------- | ------------------------- | --------------------------------------- |
| `webhooks.enabled`                                 | bool                            | `false`                   | Turns the receiver on.                  |
| `webhooks.routes[].name`, `.path`                  | string                          | none                      | One Ingress or Gateway route per entry. |
| `…[].sourceAllowlist.cidrs`, `.providerRanges`     | []CIDR, []string                | `[]`                      | Allowed callers.                        |
| `…[].signature.secretRef`, `.header`, `.algorithm` | SecretKeySelector, string, enum | none, none, `hmac-sha256` | Payload integrity check.                |
| `…[].replayWindow`                                 | metav1.Duration                 | `5m`                      | Timestamp tolerance; `0s` disables.     |
| `…[].rateLimit.requestsPerMinute`, `.maxBodyBytes` | int32, int64                    | `60`, `1048576`           | Limits.                                 |
| `…[].target`                                       | enum `eventQueue` \| `handler`  | `eventQueue`              | Where the payload goes.                 |

Enforced by: the route (Ingress or Gateway controller) for path and source; the engine's native receiver for Hermes and OpenClaw; a receiver sidecar for Prime Agent, which is future work (brief section 8a).

Weak point: three receivers implement the same fields, so verification order and failure responses can differ per engine. Source allowlists by CIDR see the proxy's address unless the route preserves the client IP.

#### `ingress.cloudflareTunnel`

Justification (brief): "optional external access via Cloudflare Tunnel, opt-in, disabled by default."

| Path                                            | Type                                     | Default                                | What it does                                                                                                                                                             |
| ----------------------------------------------- | ---------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ingress.cloudflareTunnel.enabled`              | bool                                     | `false`                                | Operator runs `cloudflared`.                                                                                                                                             |
| `….tunnelId`                                    | string                                   | none                                   | Tunnel to join.                                                                                                                                                          |
| `….credentialsRef`                              | SecretKeySelector                        | none                                   | Tunnel credentials; never inline.                                                                                                                                        |
| `….routes[].hostname`, `.webhook`               | string, string                           | none                                   | Public hostname mapped to one `webhooks.routes[].name`. Only enabled webhook paths can be routed.                                                                        |
| `….routes[].apiKey.secretRef`, `.header`        | SecretKeySelector, string                | none (required per route), `X-API-Key` | The only auth for calls through the tunnel. One key per webhook route, as decided: scoped to that webhook, synced from 1Password, rotated without touching other routes. |
| `….deployment.image`, `.replicas`, `.resources` | image block, int32, ResourceRequirements | operator default, `1`, small           | The `cloudflared` workload. Its image passes through `image.rewrite` and `allowedRegistries`.                                                                            |

Enforced by: the operator's reconciler (renders `cloudflared` and its config) and the webhook receiver (API key check).

Weak point: the tunnel is an outbound connection from `cloudflared`, so the default-deny egress policy must allow that one workload to reach the tunnel service; "air-gapped" then has a standing exception. The top-level key `ingress` holds only the tunnel while `exposure.ingress` holds a Kubernetes Ingress; the two names are easy to confuse.

#### `exposure`

Justification (brief): "How the desktop app reaches each bot"; "off by default (air-gapped), opt-in."

| Path                                                                                                               | Type                                                         | Default                         | What it does                                         |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------- | ---------------------------------------------------- |
| `exposure.enabled`                                                                                                 | bool                                                         | `false`                         | Renders the objects below and an ingress allow rule. |
| `exposure.service.type`, `.port`, `.annotations`                                                                   | enum `ClusterIP` \| `LoadBalancer` \| `NodePort`, int32, map | `ClusterIP`, harness port, `{}` | Service in front of the pod.                         |
| [REMOVED 2026-11-13: unconfirmed Gateway API (`exposure.gateway` rendering an `HTTPRoute`) — needs a new decision] | —                                                            | —                               | —                                                    |
| `exposure.ingress.className`, `.host`                                                                              | string                                                       | unset                           | Renders an `Ingress`.                                |
| `exposure.tls.secretRef`                                                                                           | LocalObjectReference                                         | unset                           | Existing certificate.                                |
| [REMOVED 2026-11-13: unconfirmed cert-manager (`exposure.tls.issuerRef`) — needs a new decision]                   | —                                                            | —                               | —                                                    |

Who may call is `auth`. The network path from the Mac Mini is decided: Cloudflare Tunnel (Simon, 2026-11-13; see "DECIDED: Desktop-to-bot transport is Cloudflare Tunnel").

Enforced by: the operator's reconciler (Service, route, policy) and the Gateway or Ingress controller.

Weak point: [REMOVED 2026-11-13: depended on T3 (T3 server HTTP behaviour) — needs a new decision] TLS ends at the route, and the hop from route to pod is clear text unless a mesh covers it. A `LoadBalancer` Service with no route has no TLS at all; admission rejects that combination.

#### `auth`

Justification (brief): "scoped API key ONLY for now."

| Path                                             | Type              | Default                                                                                 | What it does                    |
| ------------------------------------------------ | ----------------- | --------------------------------------------------------------------------------------- | ------------------------------- |
| `auth.mode`                                      | enum `apiKey`     | `apiKey`                                                                                | Only value.                     |
| `auth.apiKey.secretRef`                          | SecretKeySelector | none; required when `exposure.enabled`                                                  | Bearer key for the desktop app. |
| `auth.apiKey.scopes`                             | []string          | [REMOVED 2026-11-13: depended on T3 (T3 scope names as default) — needs a new decision] | Allowed scopes.                 |
| `auth.apiKey.expiresAfter`, `.rotation.interval` | metav1.Duration   | `720h`, `0s` (off)                                                                      | Expiry and rotation.            |

There is no `auth.oidc` field. The owner's decision is that OAuth, OIDC, device-code and browser login stay out of the CRD in this scope and are listed only under the deferred roadmap. The task brief for this part asked for `exposure.auth.oidc`; that conflicts with the owner's decision and is not written.

Enforced by: [REMOVED 2026-11-13: depended on T3 (T3 server as auth enforcement point) — needs a new decision]

Weak point: [REMOVED 2026-11-13: depended on T3 (T3 token issuing and session bridging) — needs a new decision]

#### `workspace`

Justification (brief): "Reproducible bots plus backup and restore for StatefulSets."

| Path                                          | Type              | Default                         | What it does                                                       |
| --------------------------------------------- | ----------------- | ------------------------------- | ------------------------------------------------------------------ |
| `workspace.git.repo`, `.branch`               | string            | unset, `main`                   | Cloned into the workspace on first start.                          |
| `workspace.git.credentialsRef`                | SecretKeySelector | unset                           | Clone credential, used at the proxy when `secretInjection` is on.  |
| `workspace.homeSize`                          | resource.Quantity | `storage.size`                  | Soft quota for the home directory; must not exceed `storage.size`. |
| `workspace.snapshots.schedule`                | cron string       | unset (none)                    | When to take a `VolumeSnapshot` of the PVC.                        |
| `workspace.snapshots.volumeSnapshotClassName` | string            | unset; required with `schedule` | Snapshot class.                                                    |
| `workspace.snapshots.retain`                  | int32             | `7`                             | Snapshots kept.                                                    |
| `workspace.restoreFrom.volumeSnapshotName`    | string            | unset                           | Creates the PVC from a snapshot. Only read at creation.            |

Enforced by: an init step in the pod (clone); the operator's reconciler (snapshot objects, pruning, `dataSource` on the claim).

Weak point: a snapshot schedule needs the CSI snapshot controller, its CRDs and a `VolumeSnapshotClass` for the driver; the platform capability profile must list one or admission rejects the schedule. A snapshot of a running bot is crash-consistent only. `homeSize` is not a real quota on one shared PVC unless the filesystem supports project quotas. The clone needs the git host on the egress allowlist. `backup` (other part) covers off-cluster copies; snapshots stay on the same storage system.

#### `dataRetention`

Justification (brief): "Compliance and disk control."

| Path                                          | Type                                        | Default                                    | What it does                 |
| --------------------------------------------- | ------------------------------------------- | ------------------------------------------ | ---------------------------- |
| `dataRetention.transcripts.maxAge`, `.action` | metav1.Duration, enum `delete` \| `archive` | `2160h`, `delete`                          | Thread and session history.  |
| `dataRetention.memory.maxAge`, `.action`      | same                                        | `0s` (keep), `delete`                      | Engine memory files.         |
| `dataRetention.auditLogs.maxAge`, `.action`   | same                                        | `8760h`, `delete`                          | Approval and action records. |
| `dataRetention.objectStoreRef`                | LocalObjectReference                        | unset; required if any action is `archive` | Target for archived data.    |

Enforced by: the engine harness, running a periodic job inside the pod, because the data is on the PVC and the operator cannot read it.

Weak point: each engine stores transcripts and memory in its own layout [REMOVED 2026-11-13: depended on T3 (T3 SQLite thread store) — needs a new decision]; deleting "transcripts older than N" means engine-specific code. A suspended bot runs no job, so its data ages past the limit. Snapshots keep data the retention job has deleted. Audit logs on the bot's own PVC can be altered by the bot.

#### `probes`

Justification (brief): "Lets Kubernetes restart wedged harness processes."

| Path               | Type         | Default                                                                                                                                           | What it does                           |
| ------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `probes.startup`   | corev1.Probe | [REMOVED 2026-11-13: depended on T3 (T3 descriptor endpoint as probe target for all three probes) — needs a new decision]; 5s period, 60 failures | Covers slow first boot (clone, index). |
| `probes.liveness`  | corev1.Probe | 30s period, 3 failures                                                                                                                            | Restart on failure.                    |
| `probes.readiness` | corev1.Probe | 10s period                                                                                                                                        | Gates the Service and `Ready`.         |

Enforced by: kubelet through the pod spec.

Weak point: [REMOVED 2026-11-13: depended on T3 (what the T3 descriptor endpoint proves) — needs a new decision] A liveness restart during a long turn loses that turn.

#### `rollout`

Justification (brief): "Safe, deliberate upgrades without dropping live sessions."

| Path                                  | Type                               | Default         | What it does                                                                                                                                           |
| ------------------------------------- | ---------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rollout.updateStrategy.type`         | enum `RollingUpdate` \| `OnDelete` | `OnDelete`      | StatefulSet update strategy.                                                                                                                           |
| `rollout.podDisruptionBudget.enabled` | bool                               | `false`         | Renders a PDB with `maxUnavailable: 0`.                                                                                                                |
| `rollout.versions.engine`             | string                             | none (required) | Engine CLI version the image must contain.                                                                                                             |
| `rollout.versions.harness`            | string                             | none (required) | Harness version the image must contain. [REMOVED 2026-11-13: depended on T3 (T3 server as bot harness) — what the bot harness is needs a new decision] |
| `rollout.deferWhileBusy`              | bool                               | `true`          | An update does not restart a bot that has a running turn or a pending approval.                                                                        |
| `rollout.force`                       | bool                               | `false`         | Overrides `deferWhileBusy` for the current generation.                                                                                                 |

The operator compares `versions` with labels on the resolved image and with what the harness reports in `status.versions`; a mismatch sets `Degraded` and does not start the pod.

Enforced by: the operator's reconciler (holds the pod deletion until idle) and the StatefulSet controller.

Weak point: with one replica every update is downtime; the rule only chooses when. A PDB with `maxUnavailable: 0` blocks node drains until someone removes it, which is why it defaults to off. `deferWhileBusy` uses the same activity signal as idle detection and inherits its failure modes; a bot that is always busy never updates. Image labels are written by whoever built the image, so version checking proves consistency, not origin (that is `image.verification`).

#### Status conditions

Justification (brief): "Gives the desktop app and Argo something to show and alert on."

The four decided condition types, `Ready`, `Suspended`, `BudgetExceeded` and `AwaitingApproval`, are specified in the status section together with the additional types. This part only fixes which spec group drives each: `probes` and the child objects drive `Ready`; `lifecycle` and `suspend` drive `Suspended`; `budgets` drives `BudgetExceeded`; `approvalPolicy` drives `AwaitingApproval`.

Enforced by: the operator's reconciler writes them.

Weak point: `BudgetExceeded` and `AwaitingApproval` describe state inside the bot. They are only as fresh as the harness's last report, and a suspended bot reports nothing.

#### `tenancy`

Justification (brief): "Cost attribution and later multi-tenant isolation."

| Path              | Type   | Default         | What it does                                                     |
| ----------------- | ------ | --------------- | ---------------------------------------------------------------- |
| `tenancy.owner`   | string | none (required) | Rendered as label `<api-group TBD>/owner` on every child object. |
| `tenancy.team`    | string | none (required) | Label `<api-group TBD>/team`.                                    |
| `tenancy.project` | string | none (required) | Label `<api-group TBD>/project`.                                 |

Values must be valid label values: at most 63 characters, alphanumeric at both ends, with `-`, `_` and `.` allowed inside. An email address is not a valid label value, so `owner` is a short identifier.

Enforced by: the operator's reconciler (labels on StatefulSet, pod, PVC, Service, policies, ServiceAccount) and an admission check on the value format.

Weak point: these are labels. They isolate nothing; any user who can create an `Agent` can write any owner. Isolation between tenants comes from namespaces, RBAC and network policy. PVCs created from a claim template keep the labels they were created with, so a later change does not reach them without a separate patch.

#### Decision 31: What "required" means for groups with no safe constant default (OPEN)

Why this is open: the owner's rule says no group is optional. For `budgets`, `resources`, `tenancy`, `rollout.versions` and `image` there is no constant that is right for every bot, so either the user writes them every time or a default comes from somewhere.

|            | Option A: present after defaulting; user writes only what has no safe constant                                  | Option B: user writes every group                                                                                                                   | Option C: defaults from a per-namespace or platform object                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Schema defaults fill every group that has a safe constant. The groups named above are required with no default. | No defaults for groups. Admission rejects an `Agent` missing any of them.                                                                           | Missing groups are copied from [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`spec.agentDefaults` on it) — needs a new decision] (or a namespaced defaults object) at admission. |
| Trade-offs | Shortest spec that still stores every group. Several stored groups are present but inert.                       | Nothing is implicit; every bot's settings were typed by someone. The minimal `Agent` is well over 100 lines and samples get copied without thought. | Short specs and site-specific values. Needs a mutating step that reads another object (Decision 10) and one more schema to maintain.                                                          |
| Fails when | A reader takes "present in the object" for "enforced" (see Decision 6).                                         | Users paste a large sample and never review values such as budgets.                                                                                 | The defaults object changes: existing bots keep old values, new ones differ, with no visible spec difference.                                                                                 |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to B, remove the default markers and lengthen the samples; to C, add the defaults schema and a defaulting step in the admission mechanism.

#### Decision 20: Typed fields only versus a `podTemplate` override escape hatch (OPEN)

Why this is open: typed fields let the operator guarantee isolation, but every pod feature not yet typed needs an API change. Comparable projects chose both ways: agent-sandbox (`Sandbox.spec.podTemplate`, a full PodSpec, required) and Kubeflow Notebooks v1 (`spec.template.spec`) pass the pod through, while CloudNativePG and prometheus-operator expose typed fields only, and Argo Workflows and Keycloak add a patch field (`research_operator_conventions.md`, `research_crd_a.md`, `research_crd_b.md`).

|            | Option A: typed fields only                                                                                                                   | Option B: `podTemplateOverrides`, unrestricted                                                                                                                          | Option C: `podTemplateOverrides`, restricted and re-asserted                                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The pod is built only from the typed groups in this section and the next.                                                                     | A partial `PodTemplateSpec` is strategic-merged over the rendered pod and wins.                                                                                         | The same merge, but applied before the operator's security fields, which are then set again: runtime class, host namespaces, security context, proxy environment, egress sidecar, token automount. Admission also rejects those paths in the patch. |
| Trade-offs | Every invariant holds by construction, and validation and docs are complete. Lags Kubernetes; users wait for a release for each missing knob. | No lag and a small API. A user can set `hostNetwork`, remove the proxy or change the runtime class, so the isolation claims in this design no longer hold for that bot. | Covers missing knobs while keeping the invariants. Merge semantics are subtle (list merge keys, container matching by name), and the deny-list must track every new security-relevant pod field.                                                    |
| Fails when | A customer needs a field on day one and no release carries it.                                                                                | Any bot uses it against policy; nothing in `status` would show that isolation was changed.                                                                              | A new Kubernetes pod field with security impact appears that the deny-list does not know.                                                                                                                                                           |

If Decision 3 selects the agent-sandbox `Sandbox` as the workload object, its `podTemplate` is still rendered by the operator and this decision is unchanged.

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to B, add one field and a merge step in `internal/render/`, and remove the isolation guarantees from the documentation; to C, add the field, the merge step, a re-assert step, and a deny-list in validation with tests for each denied path.

### Minimal valid Agent (sketch)

Written against the drafting baselines of Decision 5 (class required) and Decision 31 (Option A). Every group not shown is filled by a default and appears in the stored object.

```yaml
apiVersion: <api-group TBD>/v1alpha1
kind: Agent
metadata:
  name: example-bot
  namespace: agents
spec:
  engine:
    type: claude-code # configRef optional; configMode defaulted per engine
  providerProfileRef:
    name: default-provider
  # [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (platformProfileRef field) — needs a new decision]
  storage:
    storageClassName: example-block # Decision 5; size and accessModes defaulted
  sandbox:
    isolation:
      runtimeClassName: kata # provider: kata, requireOwnKernel: true, egress deny-all defaulted
  resources:
    requests: { cpu: "1", memory: 2Gi }
    limits: { memory: 4Gi }
  image:
    registry: registry.example.com/agents
    repository: bot-claude-code
    digest: sha256:0000000000000000000000000000000000000000000000000000000000000000
  budgets:
    cost: { perDay: "25.00" } # currency, onExceeded, maxConcurrentSubagents defaulted
  models:
    fallbackChain:
      - model: claude-fable-5-2 # timeouts, retries, fallbackOn defaulted
  rollout:
    versions: { engine: "2.1.320", harness: "0.1.0" } # strategy OnDelete, PDB off defaulted
  tenancy:
    owner: example-owner
    team: example-team
    project: example-project
  # Defaulted, present in the stored object:
  #   workload (mode: stateful)        scheduling (empty)
  #   securityContext (hardened)       identity (own ServiceAccount, no RBAC, no token)
  #   lifecycle (timers off)           approvalPolicy (every class: always)
  #   exposure, webhooks, ingress.cloudflareTunnel (enabled: false)
  #   auth (mode: apiKey)              workspace (no repo, no snapshots)
  #   dataRetention                    probes
```

This bot is air-gapped: with `egress.mode: deny-all` it cannot reach its model provider, and with `exposure.enabled: false` the desktop app cannot reach it. A bot that does work adds at least `sandbox.network.egress` with `mode: allowlist` and the provider host, and `exposure` with `auth.apiKey.secretRef`.

### Common-pattern additions to the main parameter set

The scope principle (brief section 6a) says: if a setting is common across similar agent platforms or Kubernetes deployments, it goes in the main parameter set. The principle has no stopping rule. Applied as written, it turns `Agent` into a re-statement of `PodSpec`: Kubeflow Notebooks v1 and kubernetes-sigs/agent-sandbox both expose a raw pod template, so every pod field is "common" by that measure. A raw pod template is also the shape under which the operator cannot hold its own rules (Kata RuntimeClass, default-deny egress, no secrets in the guest).

The inclusion test applied here is narrower. A field is added when one of these holds:

1. It is present in at least two of the nine compared systems (see the coverage matrix at the end of this section).
2. It is a standard operator convention that a bot under Kata with default-deny egress needs in order to work (for example a CA bundle when the egress proxy intercepts TLS).

Every addition sits in the main `spec`, is optional, and has a default. The smallest valid `Agent` therefore does not grow: it still contains only the decided required groups from part 1.

Notes on reading the table:

- "Part 1 group" means the field is a sub-field of a group that part 1 of this section defines (`scheduling`, `securityContext`, `identity`, `image`, `storage`, `lifecycle`, `probes`, `rollout`, `exposure`). It is listed here because the scope rule found it, not because it is a new top-level key.
- Names after "Conv.:" come from `research_operator_conventions.md`, which was written from memory. They are all marked `(unverified)`. Names without that marker were read in a primary source in `research_crd_a.md` or `research_crd_b.md`.
- "a-s" is kubernetes-sigs/agent-sandbox, which exposes these fields only through its raw `podTemplate`.

| `spec` path                                                                           | Type                                                                                                                            | Default                           | Justification                                                                                                                                                                                                                                           | Commonly found in                                                                                                                                         |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`                                                                                 | `[]corev1.EnvVar`                                                                                                               | empty                             | Inject configuration without rebuilding the bot image.                                                                                                                                                                                                  | kagent, Coder, Kubeflow v2 (`extraEnv`), Daytona (`envVars`), E2B (`envs`), OpenHands, LangGraph (`commonEnv`), a-s                                       |
| `envFrom`                                                                             | `[]corev1.EnvFromSource`                                                                                                        | empty                             | Load a whole ConfigMap as environment.                                                                                                                                                                                                                  | kagent, Coder; a-s; Kubeflow PodDefault (unverified)                                                                                                      |
| `volumes`, `volumeMounts`                                                             | `[]corev1.Volume`, `[]corev1.VolumeMount` (restricted source types)                                                             | empty                             | Mount extra config, caches and shared data next to the workspace PVC.                                                                                                                                                                                   | kagent, Coder, Kubeflow v2 (`extraVolumes`), Daytona, OpenHands, LangGraph (`commonVolumes`), Argo, a-s                                                   |
| `sidecars`                                                                            | `[]corev1.Container`                                                                                                            | empty                             | Log shippers and tool servers beside the engine. Rendered as native sidecars (init containers with `restartPolicy: Always`, stable in Kubernetes 1.33) so they start before the engine and stop after it.                                               | kagent (`extraContainers`), Kubeflow v1, a-s. Conv.: prometheus-operator, OpenTelemetry operator, Zalando postgres-operator, Argo Workflows (unverified)  |
| `initContainers`                                                                      | `[]corev1.Container`                                                                                                            | empty                             | Repo clone, permission fix, tool bootstrap before the engine starts.                                                                                                                                                                                    | Coder, Kubeflow v1, a-s; kagent (skills only)                                                                                                             |
| `podMetadata.labels`, `podMetadata.annotations`                                       | `map[string]string`                                                                                                             | empty                             | Mesh, backup, cost and policy tools select on pod metadata.                                                                                                                                                                                             | kagent, Coder (`podLabels`), Kubeflow v2 (`podMetadata`), LangGraph (`commonLabels`), Argo (`podMetadata`), a-s; Daytona and E2B (flat labels / metadata) |
| `exposure.service.annotations` (part 1 group)                                         | `map[string]string`                                                                                                             | empty                             | Load balancer and DNS controllers are driven by Service annotations.                                                                                                                                                                                    | Coder (`service.*`). Conv.: Zalando postgres-operator, Strimzi (unverified)                                                                               |
| `hostAliases`                                                                         | `[]corev1.HostAlias`                                                                                                            | empty                             | Pin internal names when DNS is restricted.                                                                                                                                                                                                              | Coder, Argo, Kubeflow v1, a-s                                                                                                                             |
| `dns.policy`, `dns.config`                                                            | `corev1.DNSPolicy`, `corev1.PodDNSConfig`                                                                                       | `ClusterFirst`, unset             | Default-deny egress often needs a specific resolver or `ndots` value.                                                                                                                                                                                   | LangGraph (`commonDnsConfig`), Argo, a-s; E2B (`network.dnsServers`)                                                                                      |
| `proxy.httpProxy`, `proxy.httpsProxy`, `proxy.noProxy`                                | string, string, `[]string`                                                                                                      | unset                             | Address of an upstream corporate proxy. See the note under this table.                                                                                                                                                                                  | Daytona (`outboundProxyUrl`), kagent (Helm `proxy.url`); Coder via env (unverified). Conv.: OpenShift `Proxy`, Keycloak, Flux (unverified)                |
| `trust.bundles[]`                                                                     | list of `{configMapRef \| secretRef \| bundleName, key}`                                                                        | empty (image trust store only)    | A private registry or a TLS-intercepting proxy needs a custom root. The operator mounts one merged PEM file and exports `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`, `REQUESTS_CA_BUNDLE` and `GIT_SSL_CAINFO`. `bundleName` names a trust-manager `Bundle`. | Coder (`certs.secrets`), kagent (`tls.caCertSecretRef`, per model). Conv.: trust-manager, Keycloak, ECK (unverified)                                      |
| `locale.timezone`, `locale.lang`                                                      | string (IANA name), string                                                                                                      | `UTC`, `C.UTF-8`                  | Sets `TZ` and `LANG` so logs, schedules and git timestamps are predictable. Meets test 2 only; rare in the compared systems.                                                                                                                            | Coder (quiet-hours timezone only). Conv.: Argo cron timezone (unverified)                                                                                 |
| `terminationGracePeriodSeconds`                                                       | int64                                                                                                                           | 120                               | Time for a running turn to end before SIGKILL.                                                                                                                                                                                                          | LangGraph, Argo, a-s. Conv.: prometheus-operator, Strimzi (unverified)                                                                                    |
| `lifecycle.preStop` (part 1 group)                                                    | `{drain: bool, timeoutSeconds}`                                                                                                 | `drain: true`                     | Drain hook: stop accepting new turns, wait for the running turn, flush state.                                                                                                                                                                           | Coder (`lifecycle.preStop`), LangGraph (`BG_JOB_SHUTDOWN_GRACE_PERIOD_SECS`)                                                                              |
| `probes.startup` (part 1 group)                                                       | `corev1.Probe`                                                                                                                  | operator-set, 5 min budget        | A slow first boot (clone, index) must not trip the liveness probe.                                                                                                                                                                                      | Kubeflow v2 (`startupProbe`), a-s. Conv.: Strimzi, KubeVirt (unverified)                                                                                  |
| `scaling.vertical`                                                                    | `{mode: Off \| InPlace}` [REMOVED 2026-11-13: unconfirmed VPA (`Auto` mode, `minAllowed`, `maxAllowed`) — needs a new decision] | `Off`                             | Vertical is the only scaling axis a one-identity bot has. Mechanism is Decision 36.                                                                                                                                                                     | Conv.: CloudNativePG, ECK (unverified); none of the nine                                                                                                  |
| `backup.export`                                                                       | `{destination, credentialsRef, schedule}`                                                                                       | unset                             | Copy of the workspace outside the cluster's storage system.                                                                                                                                                                                             | Daytona (archive to cold storage), kagent (`snapshotsConfig.location`)                                                                                    |
| `backup.velero`                                                                       | `{include: bool, labels}`                                                                                                       | `include: true`                   | Sets Velero include or exclude labels on the pod and PVC.                                                                                                                                                                                               | Conv.: Velero pod labels (unverified)                                                                                                                     |
| `backup.quiesce`                                                                      | `{exec, timeoutSeconds}`                                                                                                        | unset                             | Flush SQLite and stop writes before a snapshot is cut.                                                                                                                                                                                                  | Conv.: Velero hooks, CloudNativePG (unverified)                                                                                                           |
| `backup.restoreFrom`                                                                  | `{volumeSnapshotRef \| exportRef}`                                                                                              | unset                             | Create a bot from an earlier snapshot or export.                                                                                                                                                                                                        | Daytona (`snapshot`), E2B (`connect()` to a paused sandbox). Conv.: CloudNativePG (unverified)                                                            |
| `clusterRef`                                                                          | `{name}`                                                                                                                        | `local`                           | Reserved for multi-cluster. Only `local` is accepted now; any other value is rejected at admission.                                                                                                                                                     | Coder (workspace proxies, external provisioners). Conv.: Flux `kubeConfig`, Argo CD cluster secrets, Karmada/OCM (unverified)                             |
| `deletionPolicy`                                                                      | `{volume: Retain \| Delete \| Snapshot}`                                                                                        | Decision 37                       | What the finalizer does with the PVC. Remote sandboxes and issued tokens are always cleaned up.                                                                                                                                                         | a-s (`shutdownPolicy`), Daytona (`autoDeleteInterval`), E2B (`onTimeout`), Argo (`volumeClaimGC`). Conv.: Crossplane (unverified)                         |
| `suspend`                                                                             | bool                                                                                                                            | `false`                           | Declarative pause: scale to zero, keep the PVC, until a human flips it back.                                                                                                                                                                            | Kubeflow v2 (`spec.paused`), Coder (`start_count`), Daytona, E2B (`pause()`), Argo (`suspend`), a-s (`operatingMode`)                                     |
| `mcp`                                                                                 | `{gatewayRef, servers[]{name, toolNames, requireApproval}}`                                                                     | no servers                        | Which MCP servers and tools the bot may call, through the gateway.                                                                                                                                                                                      | kagent (`tools[].mcpServer`, `RemoteMCPServer`), E2B (`mcp`); Coder (CIDR allowlist only)                                                                 |
| `observability.metrics`                                                               | `{podMonitor: bool}`                                                                                                            | `false`                           | Create a PodMonitor when the Prometheus operator CRD exists.                                                                                                                                                                                            | kagent (Helm `serviceMonitor`), Coder, Argo (`metrics`)                                                                                                   |
| `observability.otlp`                                                                  | `{endpoint, protocol, headersFrom}`                                                                                             | unset                             | Where traces, metrics and logs are pushed.                                                                                                                                                                                                              | LangGraph (`LANGSMITH_TRACING`), Coder (`CODER_TRACE_ENABLE`), kagent (`config.telemetry`)                                                                |
| `observability.logLevel`                                                              | enum                                                                                                                            | `info`                            | One log-level switch for harness and engine.                                                                                                                                                                                                            | LangGraph (`LOG_LEVEL`), kagent, Coder                                                                                                                    |
| `podTemplateOverrides`                                                                | strategic-merge patch                                                                                                           | absent                            | Exists only if Decision 20 chooses the escape hatch.                                                                                                                                                                                                    | Argo (`podSpecPatch`), Kubeflow v1, a-s                                                                                                                   |
| `securityContext.shareProcessNamespace` (part 1 group)                                | bool                                                                                                                            | `false`                           | Lets a debug sidecar see the engine process; weakens isolation between containers.                                                                                                                                                                      | a-s. Conv.: OpenTelemetry operator (unverified)                                                                                                           |
| `identity.automountServiceAccountToken` (part 1 group)                                | bool                                                                                                                            | `false`                           | A bot holding a Kubernetes API token is an escalation path.                                                                                                                                                                                             | LangGraph, Argo, a-s (defaults off)                                                                                                                       |
| `securityContext.fsGroup`, `fsGroupChangePolicy` (part 1 group)                       | int64, enum                                                                                                                     | image UID group, `OnRootMismatch` | PVC ownership without a slow recursive chown on a large workspace.                                                                                                                                                                                      | Coder (`fs_group`), Kubeflow v1 (`ADD_FSGROUP`)                                                                                                           |
| `scheduling.topologySpreadConstraints`, `scheduling.priorityClassName` (part 1 group) | corev1 types                                                                                                                    | unset                             | Listed for completeness; decided fields.                                                                                                                                                                                                                | Coder, Argo, a-s                                                                                                                                          |
| `storage.retentionPolicy.whenScaled` (part 1 group)                                   | fixed `Retain`                                                                                                                  | `Retain`                          | StatefulSet `persistentVolumeClaimRetentionPolicy`. Scale-to-zero must never delete the workspace, so this half is not configurable. The `whenDeleted` half is driven by `deletionPolicy.volume`.                                                       | Argo (`volumeClaimGC`), a-s (volumes kept on suspend)                                                                                                     |
| `storage.size` growth (part 1 group)                                                  | quantity, grow-only                                                                                                             | n/a                               | Volume expansion: the operator patches the PVC and re-creates the StatefulSet with orphan deletion, because `volumeClaimTemplates` are immutable.                                                                                                       | Conv.: CloudNativePG, Strimzi (unverified)                                                                                                                |
| `rollout.revisionHistoryLimit` (part 1 group)                                         | int32                                                                                                                           | 10                                | Bounds stored ControllerRevisions.                                                                                                                                                                                                                      | Argo Rollouts                                                                                                                                             |
| `image.pullSecrets` (part 1 group)                                                    | `[]LocalObjectReference`                                                                                                        | empty                             | Listed for completeness; decided field.                                                                                                                                                                                                                 | kagent, Coder, LangGraph, Argo, a-s                                                                                                                       |
| `rollout.restartOnSecretChange` (part 1 group)                                        | `Never \| WhenIdle \| Immediately`                                                                                              | `WhenIdle`                        | Roll the pod when a referenced Secret or ConfigMap changes, using a hash annotation on the pod template.                                                                                                                                                | kagent (`status.secretHash`). Conv.: Strimzi, ECK, Reloader (unverified)                                                                                  |
| `lifecycle.failedPodPolicy` (part 1 group)                                            | `Recreate \| Retain`                                                                                                            | `Recreate`                        | `Recreate` restarts with backoff (5 s to 5 min). `Retain` scales to zero after repeated failure and keeps the PVC for inspection.                                                                                                                       | a-s (`failedPodPolicy`), Argo (`retryStrategy`), OpenHands and LangGraph (retry counts)                                                                   |
| `scaling.warmPool`                                                                    | reserved, not in the schema                                                                                                     | n/a                               | See below.                                                                                                                                                                                                                                              | a-s (`SandboxWarmPool`), OpenHands (`warmRuntimes`)                                                                                                       |
| `hostNetwork`, `hostPID`, `hostIPC`                                                   | not exposed                                                                                                                     | always `false`                    | They break the sandbox boundary and bypass NetworkPolicy.                                                                                                                                                                                               | Exposed by Argo and a-s; OpenHands has `use_host_network`                                                                                                 |

**`proxy` and the operator's own egress proxy.** When the Envoy egress proxy is on (Decision 8), the operator sets `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` (both letter cases) in every container itself, pointing at that proxy. `spec.proxy` does not change those variables. It tells the egress proxy which upstream corporate proxy to chain to. When the egress proxy is off, `spec.proxy` is rendered directly into the pod environment. The research note for operator conventions describes `proxy` as pointing at the Envoy proxy; that reading is not used here, because it would let a user repoint the bot around the enforcement point.

**`trust` when secrets may not enter the guest.** CA certificates are public material. A `secretRef` bundle is still a Secret mount, so it is rejected when the platform capability profile forbids Secrets in the guest (Decision 22). [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision] Use `configMapRef` or `bundleName` in that case.

**`terminationGracePeriodSeconds` and the drain hook.** [REMOVED 2026-11-13: depended on T3 (T3 server restart behaviour and SQLite flush as the basis of the drain hook) — needs a new decision] The hook can stop new turns and wait for the running one up to the grace period. A turn longer than the grace period is still cut.

**`scaling`: why `replicas` is not exposed.** One `Agent` is one bot with one PVC, one environment identity and one set of credentials. A second replica would be a different bot with a different volume. The only horizontal states are 0 and 1, and they are set by `suspend` and `lifecycle` idle suspend. The CRD has no `replicas` field and no `scale` subresource. An HPA or KEDA object that targets an `Agent` fails because the subresource is absent, and `scaling.horizontal` or `replicas` in a manifest is rejected with the message "an Agent is a single-identity bot; create more Agents, or use scaling.vertical". For comparison: kagent exposes `replicas` (default 1) with no HPA because its agents keep state in Postgres; LangGraph Platform scales stateless workers with HPA or KEDA on queue depth; Kubeflow Notebooks and Coder workspaces are fixed at one replica.

**`backup`.** The VolumeSnapshot schedule is `workspace.snapshots` (part 1). `backup` covers what leaves the cluster. The export runs as an operator-owned Job that mounts a volume cloned from the latest VolumeSnapshot, so the object-store credential is never present in the bot pod.

**`suspend` versus the two similar mechanisms.**

| Mechanism                                             | Set by                  | Effect                                                                          | Ends when                                  |
| ----------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------- | ------------------------------------------ |
| `spec.suspend: true`                                  | human or GitOps         | StatefulSet scaled to zero, PVC kept, `Suspended=True` reason `SuspendedBySpec` | the field is set back to `false`           |
| `lifecycle` idle suspend (part 1)                     | operator, on inactivity | same, reason `Idle`                                                             | the desktop app or a webhook wakes the bot |
| annotation `<api-group TBD>/reconcile-paused: "true"` | human, for debugging    | the operator stops touching the object; the bot keeps running                   | the annotation is removed                  |

**`mcp`.** [REMOVED 2026-11-13: depended on T3 (T3 server having no MCP gateway registry as the reason for this rendering) — needs a new decision] The operator renders `spec.mcp` into the engine's MCP config file and adds the gateway to the egress allowlist. Per-engine config detail is unverified. Whether the gateway is in the smoke test is Decision 19.

**`observability`.** [REMOVED 2026-11-13: depended on T3 (T3 server OTLP-only telemetry and `T3CODE_OTLP_*` variables) — needs a new decision] `observability.otlp` is rendered into the standard `OTEL_EXPORTER_OTLP_*` variables for the engine, and the endpoint is added to the egress allowlist. `metrics.podMonitor` only scrapes containers that do expose metrics, such as the egress proxy sidecar.

**Warm pools.** A warm pool keeps pre-started pods ready to be claimed. A bot's pod is bound to its own PVC and identity, and agent-sandbox notes that per-claim env or volume overrides force a cold start. A warm pod could not be handed to a bot without re-attaching its volume, which is the slow part. The name is reserved for the later ephemeral-pod mode.

#### Decision 36: How `scaling.vertical` changes a running bot's resources (OPEN)

Why this is open: three mechanisms exist, and the one that avoids a restart is not confirmed to work inside a Kata guest.

|            | Option A: in-place resize                                                                                                                         | Option B: [REMOVED 2026-11-13: unconfirmed VPA (generated VPA object) — needs a new decision] | Option C: restart on change only                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Mechanism  | `mode: InPlace`. The operator patches the pod's `resize` subresource when `spec.resources` changes (GA in Kubernetes 1.35 per the research note). | —                                                                                             | `scaling.vertical` is in the schema, only `Off` is accepted. A resources change rolls the pod under the `rollout` rules. |
| Trade-offs | No restart, so a running turn survives. Needs Kubernetes 1.35 and a VMM that can hot-plug CPU and memory.                                         | —                                                                                             | Works on every cluster. Every change interrupts the bot.                                                                 |
| Fails when | The Kata guest cannot resize (unverified); the node has no headroom.                                                                              | —                                                                                             | A long turn needs more memory and cannot get it without losing its work.                                                 |

Drafting baseline: Option C. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A adds a resize path in the controller and a platform capability profile capability flag. Option B: [REMOVED 2026-11-13: unconfirmed VPA — needs a new decision]

#### Decision 37: Default for `deletionPolicy.volume` (OPEN)

Why this is open: the default decides whether deleting an `Agent` by mistake loses the bot's memory, or whether deleted bots leave storage behind.

|            | Option A: `Retain`                                                                                                | Option B: `Snapshot`                                                                                 | Option C: `Delete`                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Mechanism  | The finalizer removes the pod, remote sandbox and tokens. The PVC stays, un-owned and labelled with the bot name. | The finalizer cuts a final VolumeSnapshot, waits for `readyToUse`, then deletes the PVC.             | The PVC is deleted with the bot.                                             |
| Trade-offs | No data loss by mistake. Orphaned PVCs accumulate and cost storage.                                               | Cheaper to keep than a PVC; restore is possible. Deletion is slower and needs a VolumeSnapshotClass. | Clean cluster. A mistaken delete or an Argo CD prune destroys the workspace. |
| Fails when | Nobody cleans up; a new bot with the same name re-binds an old volume by accident.                                | The storage class has no snapshot support; the finalizer blocks until the snapshot is ready.         | A GitOps prune removes the `Agent`.                                          |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B needs the platform capability profile to report snapshot support and a finalizer timeout. Option C is a one-line default change.

Whatever the volume policy, the finalizer always deletes the remote sandbox (`opensandbox`, `e2b`) and revokes tokens issued for the bot. If that cleanup fails, the finalizer stays and `Degraded=True` reason `CleanupFailed` is set.

**Considered and left out of the main spec, with reason:**

- `replicas`, HPA, KEDA: one identity, one PVC (see `scaling`).
- `hostNetwork`, `hostPID`, `hostIPC`, `nodeName`: bypass the sandbox, NetworkPolicy or the scheduler.
- `podManagementPolicy`, `minReadySeconds`: only matter with more than one replica.
- Canary and blue-green strategies (Argo Rollouts): need two live copies of one bot.
- `spot` / preemptible capacity and region `target` (Daytona only): covered by `scheduling` selectors.
- GPU model fallback list (Daytona only).
- Per-host request header transforms (E2B beta only): belongs to the egress proxy, Decision 8.
- Chat channel tokens (kagent `AgentHarness.channels` only).
- System prompt fields (kagent only): engine configuration on the PVC or in `engine`.
- Admin-defined option menus (Kubeflow v2, Coder parameters): the platform capability profile already restricts allowed values.
- CORS origins, encryption-at-rest key (LangGraph only).
- `schedulerName`: one system each in the notes; reachable through `podTemplateOverrides` if Decision 20 allows it.

### Security-relevant additions and what the operator re-asserts

Several additions let a user change the pod in ways that weaken the isolation the decided groups set up. Each one has a rule. "Reject" happens at admission (mechanism is Decision 10). "Re-assert" means the operator writes its own value after merging user input, in `internal/render/podspec_additions.go`.

| Addition                                | Risk                                                                                                                                                               | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sidecars`                              | Extra code in the bot's pod with its own security settings.                                                                                                        | Sidecars share the pod, so they inherit the bot's RuntimeClass and NetworkPolicy. Re-assert the bot's container `securityContext` on each. Reject `privileged`, added capabilities, `hostPort`. Proxy and trust variables are injected into every sidecar. Images must pass the same `image` rules (allowed registries, verification per Decision 14).                                                                                                      |
| `initContainers`                        | Runs before the egress proxy sidecar is ready, or prepares the volume with wider rights.                                                                           | Same rules as `sidecars`. Rendered after the operator's own init containers, so the egress proxy is already running.                                                                                                                                                                                                                                                                                                                                        |
| `volumes`                               | `hostPath` reaches the node; Secret volumes bring secrets into the guest; projected service-account tokens give API access.                                        | Reject `hostPath`, node-local device types, and projected `serviceAccountToken` sources. Reject `secret` sources and Secret-backed `csi` sources when the platform capability profile forbids Secrets in the guest (Decision 22). Reject mounts over operator-owned paths (workspace, trust bundle, engine config). Allowed: `configMap`, `emptyDir`, `persistentVolumeClaim`, `ephemeral`.                                                                 |
| `env`, `envFrom`                        | Overriding proxy variables sends traffic around the egress proxy; overriding trust variables hides the interception CA; `secretRef` brings secrets into the guest. | When the egress proxy is on, reject user entries named `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `ALL_PROXY` in either case. Reject the four trust variables when `trust` is set. [REMOVED 2026-11-13: depended on T3 (`T3CODE_` operator variable prefix) — needs a new decision] Reject `secretKeyRef` and `envFrom.secretRef` when the platform capability profile forbids Secrets in the guest. Operator-owned variables are appended last, so they win. |
| `dns`                                   | A user-chosen resolver bypasses FQDN-based egress policy, which depends on the cluster DNS proxy.                                                                  | Reject `dns.policy: Default` and `None` while `sandbox.network.egress` uses FQDN rules. `dns.config.nameservers` must be in the platform capability profile's resolver list.                                                                                                                                                                                                                                                                                |
| `hostAliases`                           | Maps an allowlisted name to an address that is not allowlisted.                                                                                                    | Allowed. Enforcement is by address at the CNI and by the proxy's own name resolution, not by the pod's `/etc/hosts`. Reject aliases for the operator's own service names.                                                                                                                                                                                                                                                                                   |
| `proxy`                                 | An upstream proxy outside the allowlist becomes an open exit.                                                                                                      | The upstream proxy host must appear in the egress allowlist; otherwise reject. Rendered into the egress proxy configuration, not into the pod, when the egress proxy is on.                                                                                                                                                                                                                                                                                 |
| `trust`                                 | A user-added root CA lets an on-path party read the bot's TLS traffic.                                                                                             | Allowed for same-namespace references only. `EgressEnforced` and audit logs record the bundle hash. `secretRef` rejected under the Decision 22 rule. The platform capability profile may forbid user bundles.                                                                                                                                                                                                                                               |
| `podTemplateOverrides`                  | A raw patch can change anything.                                                                                                                                   | Only if Decision 20 allows it. Applied before operator-owned fields. Reject patches touching `runtimeClassName`, host namespaces, `serviceAccountName`, `automountServiceAccountToken`, `securityContext`, and operator-owned containers. Then re-assert all of them.                                                                                                                                                                                       |
| `securityContext.shareProcessNamespace` | Containers can read each other's process environment.                                                                                                              | Reject when `sidecars` is non-empty and the platform capability profile sets `requireOwnKernel`.                                                                                                                                                                                                                                                                                                                                                            |

Re-assert is the second line of defence. Admission rejects what it can see; the renderer writes the operator's values regardless, and `EgressEnforced` goes `False` if the rendered pod and the live pod differ.

### Agent status

Weak point first. The brief wants `BudgetExceeded` and `AwaitingApproval` in status so that the desktop app and Argo CD have something to show. Both facts live inside the bot. The operator sees Kubernetes objects, not engine state. Status for these two types is therefore only as fresh and as honest as the reporting path (Decision 35). The desktop app should keep reading approvals from its own connection to the bot and treat the CRD condition as a summary for dashboards and alerts.

All conditions are `metav1.Condition` with `observedGeneration` set.

| Type                         | `True` means                                                                                                                                            | Reasons                                                                                                          | Set by                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `Ready` (decided)            | The pod is running, probes pass, and the harness answers on `endpoint`.                                                                                 | `Available`, `PodNotReady`, `HarnessUnreachable`, `Suspended`, `SandboxNotReady`, `ImageNotVerified`             | Agent controller                                                                                     |
| `Suspended` (decided)        | The bot is scaled to zero on purpose and its PVC is kept.                                                                                               | `SuspendedBySpec`, `Idle`, `TTLExpired`, `MaxRuntimeReached`, `BudgetExceeded`                                   | Agent controller                                                                                     |
| `BudgetExceeded` (decided)   | A cap in `budgets` was hit in the current window.                                                                                                       | `TokenCap`, `CostCap`, `RateLimit`, `SubagentCap`                                                                | Agent controller, from the report path in Decision 35 and the enforcement point in Decision 12       |
| `AwaitingApproval` (decided) | At least one action is blocked on a human under `approvalPolicy`. The message carries the count and the oldest request time, never the request content. | `PendingApproval`, `NoneWaiting`                                                                                 | Agent controller, from Decision 35; enforcement point is Decision 13                                 |
| `Progressing`                | The operator is moving the bot toward the spec.                                                                                                         | `Creating`, `RollingOut`, `Resuming`, `ResizingVolume`, `Deleting`, `Complete`                                   | Agent controller                                                                                     |
| `Degraded`                   | The bot cannot reach the spec without a human.                                                                                                          | `CrashLoop`, `ProgressDeadlineExceeded`, `QuotaDenied`, `VolumeFailed`, `CleanupFailed`, `CapabilityUnsupported` | Agent controller; child failures are copied up because Argo CD does not inherit health from children |
| `EgressEnforced`             | The egress policy objects exist and match the spec, and the proxy variables in the live pod are the operator's.                                         | `PolicyApplied`, `PolicyMissing`, `Drifted`, `CNIUnsupported`                                                    | Agent controller                                                                                     |
| `ImageVerified`              | Every image in the pod passed the `image` provenance rules.                                                                                             | `Verified`, `SignatureMissing`, `RegistryNotAllowed`, `VerificationSkipped`                                      | Agent controller or the policy engine, per Decision 14                                               |
| `SandboxReady`               | The sandbox provider reports the isolation that was asked for.                                                                                          | `RuntimeClassReady`, `RemoteSandboxReady`, `ProviderError`, `OwnKernelUnavailable`                               | Sandbox provider via the controller                                                                  |

Other status fields:

```yaml
status:
  observedGeneration: 7 # last spec generation the controller acted on
  phase: Running # derived, for humans only; never branch on it
  endpoint: https://bot-a.agents.svc # URL the desktop app connects to; empty while suspended and exposure is off
  versions:
    engine: "<engine version>"
    harness: "<harness version>"
    operator: "<operator version>"
    imageDigest: sha256:... # resolved digest of the running bot image
  usage:
    window: { start: "...", end: "..." }
    tokens: { input: 0, output: 0 }
    cost: { amount: "0.00", currency: USD }
    activeSubagents: 0
  lastActivityTime: "..." # input to idle suspend
  volume:
    claimName: workspace-bot-a-0
    capacity: 50Gi
    lastSnapshot: { name: "...", time: "...", readyToUse: true }
```

`phase` is computed from conditions, first match wins: `Terminating` (deletion timestamp), `Failed` (`Degraded=True`), `Suspended`, `BudgetExceeded`, `AwaitingApproval`, `Running` (`Ready=True`), `Provisioning` (`Progressing=True`), otherwise `Pending`.

#### Decision 35: How `AwaitingApproval`, `BudgetExceeded`, `usage` and `lastActivityTime` reach the status (OPEN)

Why this is open: the facts are inside the bot, the operator is outside it, and each path between them trades freshness against how much the guest is trusted and what network path is opened.

|            | Option A: operator polls the harness                                                                                                                                                                                                                                                          | Option B: reporter in the pod pushes                                                                                 | Option C: enforcement point outside the guest reports                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The operator holds a read-only session for each bot [REMOVED 2026-11-13: depended on T3 (T3 scope and T3 session issue as the polling credential, T3 server API as the polled surface) — needs a new decision] and reads pending requests and usage over the harness HTTP API on an interval. | An operator-owned native sidecar watches the harness locally and posts signed status events to an operator endpoint. | The component that enforces budgets and approvals (Decisions 12 and 13), such as the egress proxy or a model gateway, writes the facts to the operator. |
| Trade-offs | No extra code in the guest. Needs an ingress rule from the operator to every bot and one credential per bot. Staleness equals the poll interval.                                                                                                                                              | Near real time. Opens a path from every guest to the operator and puts an operator credential in the guest.          | The guest cannot falsify it. Only covers what the outside component can see; an approval prompt raised inside the engine is invisible to a proxy.       |
| Fails when | The harness is wedged (status goes stale; `Ready` turns `False`). A compromised bot returns false data.                                                                                                                                                                                       | The reporter dies and no heartbeat check exists. A compromised guest floods or forges events.                        | Decisions 12 or 13 place enforcement inside the engine.                                                                                                 |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds a reporter image, an operator ingest endpoint and an egress rule to the operator. Option C adds a reporting API on the enforcement component and leaves `AwaitingApproval` uncovered unless approvals are also enforced there.

**Argo CD health.** Argo CD has no built-in health for a custom kind and reports `Healthy` as soon as the object exists. It needs a custom Lua health check that reads `Ready`, `Suspended`, `Degraded` and `observedGeneration`. The check is evaluated top to bottom:

| State of the `Agent`                                                    | Argo CD health                        |
| ----------------------------------------------------------------------- | ------------------------------------- |
| No `status`, or `observedGeneration` differs from `metadata.generation` | Progressing                           |
| `metadata.deletionTimestamp` set                                        | Progressing                           |
| `Degraded=True`                                                         | Degraded (message from the condition) |
| `Suspended=True`                                                        | Suspended                             |
| `Ready=True`                                                            | Healthy                               |
| `Ready=False` and `Progressing=True`                                    | Progressing                           |
| Anything else                                                           | Progressing                           |

`BudgetExceeded` and `AwaitingApproval` do not change Argo CD health while `Ready` stays `True`. Argo CD health answers "does the deployment match the intent", and a sync wave waits on anything that is not `Healthy`. A bot waiting for a human would otherwise block a sync. If the budget action in `budgets` is to stop the bot, `Suspended=True` reason `BudgetExceeded` is set and Argo CD shows Suspended. Alerts on the two decided types come from operator metrics and Argo CD notifications on the condition, not from health.

**Printer columns for `kubectl get agents`:**

| Column        | Source                              | Shown     |
| ------------- | ----------------------------------- | --------- |
| `PHASE`       | `.status.phase`                     | always    |
| `READY`       | `Ready` condition status            | always    |
| `ENGINE`      | `.spec.engine` type                 | always    |
| `SANDBOX`     | `.spec.sandbox.provider`            | always    |
| `APPROVAL`    | `AwaitingApproval` condition status | always    |
| `LAST-ACTIVE` | `.status.lastActivityTime`          | always    |
| `AGE`         | `.metadata.creationTimestamp`       | always    |
| `ENDPOINT`    | `.status.endpoint`                  | `-o wide` |
| `IMAGE`       | `.status.versions.imageDigest`      | `-o wide` |
| `COST`        | `.status.usage.cost.amount`         | `-o wide` |

### Coverage matrix

This table is the evidence for the "commonly found in" notes. Cells come from `research_crd_a.md` and `research_crd_b.md` only. `yes` = a setting with the same purpose exists. `partial` = exists at install level, in a narrower form, or only for some object kinds. `no` = not found in the API surface the notes read, which is not proof of absence. `unverified` = the notes mark the claim unverified or do not cover it. For agent-sandbox, `yes` usually means "through the raw `podTemplate`". For Coder, settings are Helm values or Terraform template fields, not a CRD. "Argo" is Workflows and Rollouts.

No compared system has signature or provenance verification in its own API; the `image` row reflects registry, pull policy and pull secrets only.

| `spec` key                                                                                                                                      | kagent     | Coder      | Kubeflow Notebooks | Daytona | E2B        | OpenHands  | LangGraph Platform | Argo       | agent-sandbox |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------- | ------------------ | ------- | ---------- | ---------- | ------------------ | ---------- | ------------- |
| `engine`                                                                                                                                        | partial    | no         | no                 | no      | partial    | yes        | no                 | no         | no            |
| `providerProfileRef`                                                                                                                            | yes        | partial    | no                 | no      | no         | partial    | no                 | no         | no            |
| platform capability profile [REMOVED 2026-11-13: unconfirmed `platformProfileRef` field of the PlatformProfile CRD kind — needs a new decision] | no         | partial    | yes                | no      | no         | no         | partial            | no         | yes           |
| `workload`                                                                                                                                      | partial    | partial    | partial            | partial | no         | no         | partial            | partial    | partial       |
| `storage`                                                                                                                                       | no         | yes        | partial            | yes     | no         | unverified | partial            | yes        | yes           |
| `sandbox`                                                                                                                                       | partial    | unverified | partial            | yes     | yes        | yes        | no                 | no         | yes           |
| `resources`                                                                                                                                     | yes        | yes        | yes                | yes     | unverified | yes        | yes                | yes        | yes           |
| `scheduling`                                                                                                                                    | partial    | yes        | partial            | partial | no         | partial    | unverified         | yes        | yes           |
| `securityContext`                                                                                                                               | yes        | yes        | yes                | partial | no         | partial    | yes                | yes        | yes           |
| `identity`                                                                                                                                      | yes        | yes        | yes                | no      | no         | yes        | yes                | yes        | yes           |
| `image`                                                                                                                                         | yes        | yes        | partial            | yes     | partial    | yes        | yes                | partial    | yes           |
| `lifecycle`                                                                                                                                     | partial    | yes        | yes                | yes     | yes        | unverified | partial            | yes        | yes           |
| `budgets`                                                                                                                                       | no         | yes        | no                 | no      | no         | yes        | partial            | partial    | no            |
| `models`                                                                                                                                        | partial    | partial    | no                 | no      | no         | partial    | no                 | no         | no            |
| `approvalPolicy`                                                                                                                                | partial    | no         | no                 | no      | no         | yes        | no                 | partial    | no            |
| `exposure`                                                                                                                                      | yes        | yes        | yes                | yes     | yes        | yes        | yes                | partial    | partial       |
| `auth`                                                                                                                                          | partial    | partial    | partial            | partial | yes        | partial    | unverified         | no         | no            |
| `webhooks`                                                                                                                                      | no         | no         | no                 | no      | no         | no         | no                 | no         | no            |
| `ingress` (cloudflareTunnel)                                                                                                                    | no         | no         | no                 | no      | no         | no         | no                 | no         | no            |
| `workspace`                                                                                                                                     | partial    | partial    | partial            | partial | partial    | partial    | no                 | no         | no            |
| `dataRetention`                                                                                                                                 | partial    | no         | no                 | partial | no         | no         | yes                | partial    | no            |
| `probes`                                                                                                                                        | no         | yes        | yes                | no      | no         | unverified | unverified         | unverified | yes           |
| `rollout`                                                                                                                                       | no         | partial    | partial            | no      | no         | no         | partial            | yes        | partial       |
| `tenancy`                                                                                                                                       | partial    | yes        | unverified         | partial | partial    | no         | partial            | partial    | partial       |
| `env`                                                                                                                                           | yes        | yes        | yes                | yes     | yes        | yes        | yes                | yes        | yes           |
| `envFrom`                                                                                                                                       | yes        | yes        | unverified         | no      | no         | no         | partial            | unverified | yes           |
| `volumes`                                                                                                                                       | yes        | yes        | yes                | yes     | no         | yes        | yes                | yes        | yes           |
| `volumeMounts`                                                                                                                                  | yes        | yes        | yes                | yes     | no         | yes        | yes                | yes        | yes           |
| `sidecars`                                                                                                                                      | yes        | no         | partial            | no      | no         | no         | no                 | unverified | yes           |
| `initContainers`                                                                                                                                | partial    | yes        | partial            | no      | no         | no         | no                 | unverified | yes           |
| `podMetadata`                                                                                                                                   | yes        | yes        | yes                | partial | partial    | no         | yes                | yes        | yes           |
| `hostAliases`                                                                                                                                   | no         | yes        | partial            | no      | no         | no         | no                 | yes        | yes           |
| `dns`                                                                                                                                           | no         | no         | partial            | no      | partial    | no         | yes                | yes        | yes           |
| `proxy`                                                                                                                                         | partial    | unverified | no                 | yes     | no         | partial    | no                 | unverified | no            |
| `trust`                                                                                                                                         | partial    | yes        | no                 | no      | no         | no         | no                 | no         | no            |
| `locale`                                                                                                                                        | no         | partial    | no                 | no      | no         | no         | no                 | unverified | no            |
| `mcp`                                                                                                                                           | yes        | partial    | no                 | no      | yes        | unverified | no                 | no         | no            |
| `observability`                                                                                                                                 | partial    | partial    | partial            | no      | no         | partial    | yes                | yes        | no            |
| `scaling`                                                                                                                                       | partial    | partial    | no                 | no      | no         | yes        | yes                | yes        | partial       |
| `backup`                                                                                                                                        | partial    | no         | no                 | partial | partial    | no         | no                 | no         | no            |
| `clusterRef`                                                                                                                                    | no         | partial    | no                 | partial | no         | no         | no                 | unverified | no            |
| `deletionPolicy`                                                                                                                                | unverified | partial    | unverified         | partial | partial    | partial    | no                 | yes        | yes           |
| `suspend`                                                                                                                                       | no         | yes        | yes                | yes     | yes        | no         | no                 | yes        | yes           |
| `terminationGracePeriodSeconds`                                                                                                                 | no         | partial    | no                 | no      | no         | no         | yes                | yes        | yes           |
| `podTemplateOverrides`                                                                                                                          | no         | partial    | yes                | no      | no         | no         | partial            | yes        | yes           |

Reading the matrix against the inclusion test: `trust`, `locale`, `backup` and `clusterRef` are the thinnest rows. `trust` and `locale` are in under test 2. `backup` is in because the workspace volume is the bot's memory and two systems archive it. `clusterRef` is in only as a reserved name, so that adding multi-cluster later is not a breaking change. `scaling` scores high in the matrix for horizontal scaling, which is the part this design rejects; only the vertical half is kept.

### ProviderProfile

A `ProviderProfile` (namespaced) describes one model provider: where it is, which models it offers, and which Secret holds its credential. An `Agent` points at it with `spec.providerProfileRef`. The profile never contains a secret value.

Two weak points. The brief says secrets are readable only from the controller or gateway namespace, yet the kubelet can only inject a Secret that lives in the pod's own namespace, so `injection.mode: env` forces the Secret into the bot's namespace. And to report `CredentialsAvailable` the operator needs `get` on Secrets wherever a profile lives, which is a wide permission.

| Field                        | Type                                                                            | Required?                                            | What it does                                                                                                                                         | Justification                              |
| ---------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `spec.type`                  | enum `anthropic` \| `openai-compatible` \| `cursor` \| `openrouter` \| `custom` | Yes, immutable                                       | Selects wire format and default auth header                                                                                                          | Proxy and engine must know the protocol    |
| `spec.endpoint.baseURL`      | https URL                                                                       | For `openai-compatible` and `custom`; else defaulted | Where requests go                                                                                                                                    | Private gateways, self-hosted models       |
| `spec.models[]`              | `{name, aliases[], requestTimeout}`                                             | Yes, one or more                                     | Models an `Agent` may name; an alias maps a stable name to a vendor ID                                                                               | Unknown models are rejected early          |
| `spec.credentials.secretRef` | `{name, key}`                                                                   | Yes                                                  | Secret and key, in the profile's namespace                                                                                                           | Reference only (G7)                        |
| `spec.credentials.header`    | `{name, prefix}`                                                                | No; from `type`                                      | Header carrying the credential                                                                                                                       | `x-api-key` versus `Authorization: Bearer` |
| `spec.allowedNamespaces`     | `{from: Same \| Selector \| All, selector}`                                     | No; default `Same`                                   | Which namespaces' Agents may reference the profile                                                                                                   | One tenant cannot use another's key        |
| `spec.injection.mode`        | enum `proxy-header` \| `env`                                                    | Yes                                                  | `proxy-header`: the egress proxy adds the header; the bot never holds the key. `env`: the key is an environment variable in the bot. See Decision 22 | States where the credential ends up        |
| `spec.rateLimits`            | `{requestsPerMinute, tokensPerMinute}`                                          | No                                                   | Ceiling shared by all Agents on the profile                                                                                                          | One key has one vendor quota               |
| `spec.timeouts`              | `{connect, request, streamIdle}`                                                | No; 10s, 600s, 120s                                  | Defaults that `Agent.spec.models` may shorten                                                                                                        | A stalled stream must fail over            |
| `spec.tls`                   | `{caBundleRef, serverName}`                                                     | No                                                   | CA and server name for private endpoints                                                                                                             | Internal gateways use private CAs          |
| `status.conditions`          | `[]metav1.Condition`                                                            | n/a                                                  | `CredentialsAvailable` (Secret and key exist); `Ready`                                                                                               | The Agent controller waits on `Ready`      |

`env` with `allowedNamespaces.from` other than `Same` is rejected. There is no `insecureSkipVerify` field. The Secret is normally produced by the 1Password operator from a `OnePasswordItem`; the profile only sees a Secret, so a Bitwarden-produced one works unchanged.

```yaml
apiVersion: <api-group TBD>/v1alpha1
kind: ProviderProfile
metadata: { name: anthropic, namespace: agents-system }
spec:
  type: anthropic
  models: [{ name: claude-fable-5-2, aliases: [fable] }]
  credentials:
    secretRef: { name: anthropic-api, key: api-key } # created by a OnePasswordItem
  allowedNamespaces: { from: Selector, selector: { matchLabels: { team: hedgehog } } }
  injection: { mode: proxy-header }
  rateLimits: { requestsPerMinute: 600 }
```

### Platform capability profile

Every platform and CNI option stays in the `Agent` CRD on every cluster. Each platform has a capability profile that says which options this cluster can enforce. An `Agent` that asks for an unsupported option is rejected with a message naming the field.

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (its spec/status field table, `platformProfileRef` selection and the detection-versus-declaration machinery) — how the capability profile is represented (object, field, config) needs a new decision]

| `Agent` option                                                                                       | Required capability          | When absent                                                              |
| ---------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------ |
| Egress `allowlist` with domain names                                                                 | `fqdnEgress` (Cilium)        | Rejected, naming `spec.sandbox.network.egress`; IP ranges still accepted |
| Any `Agent`                                                                                          | `networkPolicy`              | Rejected: deny-all cannot be enforced                                    |
| Default-deny NetworkPolicy on a CNI that does not enforce it (Kind with kindnet before Kind v0.24.0) | `networkPolicy`              | Refuse or warn: see Decision 85                                          |
| L7 rules (HTTP method or path)                                                                       | `l7Policy`                   | Rejected, naming the rule                                                |
| Fixed egress source IP                                                                               | `egressGateway`              | Rejected                                                                 |
| `runtimeClassName: kata`                                                                             | Class listed and present     | Rejected; message lists available classes                                |
| `runtimeClassName: gvisor`                                                                           | `requireOwnKernel: false`    | Rejected: class is `userspace`                                           |
| `sandbox.provider: kata`                                                                             | `kvm.available`              | Rejected                                                                 |
| Storage class not listed for the RuntimeClass                                                        | Entry in `storageClasses`    | Rejected, naming both fields                                             |
| `workspace` snapshot schedule                                                                        | `volumeSnapshot` and a class | Rejected                                                                 |
| [REMOVED 2026-11-13: unconfirmed Gateway API — needs a new decision]                                 | —                            | —                                                                        |

Kind is a supported local and dev platform with its own profile; see "Kind as a supported local and dev cluster type".

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (internal servers.com YAML example) — how the capability profile is represented (object, field, config) needs a new decision]

#### Decision 40: What happens to a running bot when a capability it depends on stops being effective (OPEN)

Why this is open: admission only checks writes. If Cilium's CRDs or a RuntimeClass disappear, existing bots keep running unless the controller acts, and acting stops work in progress.

|            | Option A: Report only                                                                         | Option B: Suspend                                           |
| ---------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Mechanism  | Set `Degraded=True` and `EgressEnforced=False` or `SandboxReady=False`; leave the pod running | Same conditions, then scale to zero and keep the PVC        |
| Trade-offs | No lost sessions. A bot may run without its egress rules                                      | Fail-closed. A probe error stops every bot                  |
| Fails when | Nobody watches the condition                                                                  | The probe is wrong or the API server is briefly unreachable |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds a debounce and a suspend path to the Agent controller.

### gVisor and the own-kernel rule

The brief lists gVisor as a `runtimeClassName` value. The survey says gVisor is not an isolation boundary under an own-kernel policy. Both hold once the kernel attribute is explicit. Each RuntimeClass in the platform capability profile declares `kernel`: `own` (a guest kernel in a VM, such as Kata), `userspace` (gVisor, a kernel reimplemented in a user process) or `shared` (the host kernel, runc). When `requireOwnKernel` is true, `userspace` and `shared` classes are rejected. When it is false they are accepted, and the `Agent` gets `SandboxReady=True` with reason `SharedKernelPermitted` so the weaker isolation is visible. In every option below, `Agent.spec.sandbox.requireOwnKernel: true` can tighten a permissive cluster.

The weak point: `kernel` is a declaration. Nothing stops an administrator labelling a runc class `own`.

#### Decision 4: Who may turn off the own-kernel rule (OPEN)

Why this is open: the rule protects the cluster from the bot, so whoever relaxes it should answer for the cluster. Teams without KVM nodes still need a way to run.

|            | Option A: Platform capability profile only                                                                                                       | Option B: Per-namespace override                                                                                         | Option C: Per-Agent field with audit                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Only the platform capability profile setting `requireOwnKernel: false` relaxes it. An `Agent` setting `false` under a `true` profile is rejected | Profile gains `policy.namespaceOverrides[]: {namespaceSelector, requireOwnKernel}`, written by the cluster administrator | `Agent.spec.sandbox.requireOwnKernel: false` is accepted when the profile sets `policy.allowAgentOverride: true`; a condition and an event record it |
| Trade-offs | One switch, one owner. All-or-nothing per cluster                                                                                                | One namespace can use gVisor while others stay strict. More to audit                                                     | Most flexible. The bot's author relaxes the bot's own boundary                                                                                       |
| Fails when | One team needs gVisor on a strict cluster                                                                                                        | Tenants can edit namespace labels                                                                                        | Any developer can write Agents                                                                                                                       |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds one list field and a selector lookup in `internal/policy/`. Option C adds one profile field, one condition reason and an audit event.

### API conventions and versioning

**Required groups and defaults.** The brief makes every decided field group required. Read word for word, the smallest valid `Agent` would be hundreds of lines. The rule here: a group must be present after defaulting. The API server applies defaults before it validates. A group whose sub-fields all have defaults carries `default: {}`, so the user may omit it and the stored object still contains it. A group with a sub-field that has no safe default carries no group default, and omitting it fails with `spec.<group>: Required value`. Defaulted (shapes are in the agent-crd part): `workload.mode: stateful`, `sandbox.requireOwnKernel: true`, `sandbox.network.egress: deny-all`, [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`platformProfileRef` default) — needs a new decision], `securityContext`, `probes`, `rollout`, `lifecycle`, `dataRetention`, `approvalPolicy`, `exposure` (off), `suspend: false`, `deletionPolicy: Retain`. Written by the user: `engine`, `providerProfileRef.name`, `image`, `storage.size` (and `storage.storageClassName`, subject to Decision 5), `resources`, `budgets`, `models`, `tenancy.owner`. Cost: defaults are persisted, so changing one later affects only new objects.

**Immutable fields** use CEL transition rules (`self == oldSelf`): `storage.storageClassName`, `workload.mode`, `sandbox.provider`, `clusterRef`, the service account name under `identity`, and `ProviderProfile.spec.type`. `storage.size` may only grow. For an optional field the rule sits on the parent, because a rule on an absent field does not run.

**Enums** are closed lists. `allow-all` is not in the egress enum, so the schema rejects it with no extra rule. Surveyed providers that are not implemented are not in the `sandbox.provider` enum; adding a value later is additive. A boolean that may gain a third state is an enum from the start.

**Secret references** are always `{name, key}` in the object's own namespace, with no `namespace` field. `ProviderProfile.allowedNamespaces` is the only cross-namespace path, and it shares a profile, not a Secret.

**Status.** All kinds enable the `status` subresource, use `[]metav1.Condition` and set `observedGeneration` at the top level and per condition. `phase` is for people; no code branches on it. Printer columns: `Agent`: Engine, Phase, Ready, Runtime, Suspended, Age. `ProviderProfile`: Type, Ready, Credentials, Age. [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (printer columns) — needs a new decision] The `scale` subresource is not enabled in `v1alpha1`: it needs an integer replicas field, which would be a second way to say what `spec.suspend` says, and a user could ask for 2. Enabling it later (so `kubectl scale` or KEDA can drive 0↔1) is additive. This is deferred, not settled.

**Finalizer and deletion order.** `Agent` carries `<api-group TBD>/cleanup` for state that garbage collection cannot reach. On delete the controller: (1) scales the StatefulSet to zero; (2) deletes remote sandboxes at `opensandbox` or `e2b`; (3) revokes tokens it issued; (4) applies `deletionPolicy` to the PVC and VolumeSnapshots (`Retain`, the default, keeps them, and they carry no owner reference; `Delete` removes them); (5) removes the finalizer. If a step fails the finalizer stays and `Degraded=True` with reason `CleanupFailed` names the step. `ProviderProfile` has no finalizer: deleting one in use turns its Agents `Ready=False` and leaves running pods alone.

**Owner references and events.** The `Agent` is controller-owner of every child in its namespace (StatefulSet, Services, ConfigMaps, network policies, ServiceAccount, Role, RoleBinding, PodDisruptionBudget). Children in another namespace cannot have a namespaced owner; they are labelled and removed by the finalizer. Events record reconcile-time facts (`CapabilityMissing`, `CredentialsUnavailable`, `QuotaExceeded`, `CleanupFailed`). Admission rejections go to the client and are not events.

**Versions and conversion.** `v1alpha1` is the only served version and the storage version. The CRDs set `conversion.strategy: None` now. Later, `v1beta1` becomes the hub and storage version and `v1alpha1` a spoke behind a conversion webhook. Nothing is built for the smoke test. To keep that conversion lossless: change by addition, never reuse a field name with a new meaning, never encode two facts in one string, and keep units in types (`metav1.Duration`, `resource.Quantity`).

**Tenancy scope.** `Agent` and `ProviderProfile` are namespaced. [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (cluster-scoped scope statement) — how the capability profile is represented needs a new decision] A `--watch-namespaces` flag limits which namespaces are reconciled; the operator still needs cluster-wide read on RuntimeClass, StorageClass and CRDs. The operator sets requests and limits on every container it renders, because a namespace with a ResourceQuota refuses pods without them. A quota refusal appears on the StatefulSet; the controller copies it to `Progressing=False` with reason `QuotaExceeded`.

**Leader election** is on by default with a Lease in the operator's namespace. The smoke test runs one replica.

#### Decision 10: Admission mechanism (OPEN)

Why this is open: G5 and CUJ 5 need rejection at admission. CEL rules embedded in a CRD see only the object being written, so they cannot compare an `Agent` with its platform capability profile or `ProviderProfile`.

|                     | Option A: Webhooks                                                                                                                                                                    | Option B: CEL plus ValidatingAdmissionPolicy, no webhook                                                                                                                                                                                                                    | Option C: Hybrid                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Mechanism           | Defaulting and validating webhooks in the operator; [REMOVED 2026-11-13: unconfirmed cert-manager as certificate issuer — how the webhook certificate is issued needs a new decision] | Single-object rules and defaults in the CRD. Cross-object rules in a ValidatingAdmissionPolicy [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind as `paramKind` with one binding per profile — how the policy reads the capability profile needs a new decision]    | CRD CEL for single-object rules; one validating webhook for cross-object rules; no defaulting webhook |
| Cross-object checks | All: the webhook reads both profiles                                                                                                                                                  | The platform capability profile only, through params [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`status.effective` read through params) — needs a new decision]. `ProviderProfile` checks run at reconcile: the object is accepted, then goes `Ready=False` | All, as in A                                                                                          |
| Trade-offs          | Computed defaults, any check. Needs a webhook certificate and a reachable operator for every write                                                                                    | No certificates, no availability dependency. Needs Kubernetes 1.30 or later (cluster version unverified). Static defaults only                                                                                                                                              | Fewer webhook rules; still one certificate                                                            |
| Fails when          | Operator down: with `failurePolicy: Fail` no Agent can be written; with `Ignore` bad objects get in                                                                                   | A rule needs an object params cannot reach                                                                                                                                                                                                                                  | As A, for cross-object rules                                                                          |

In every option the controller re-checks the same rules at reconcile, because a profile can change after an `Agent` is admitted.

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A adds `internal/webhook/v1alpha1/`, `config/webhook/` and [REMOVED 2026-11-13: unconfirmed cert-manager — needs a new decision], and removes `config/admission/`. Option C adds the same webhook files for one validator and keeps the CRD rules.

#### Decision 11: Operator repository location, API group and kind names (OPEN)

Why this is open: the survey's wording ("put this on Architecture, with Bot-level overrides", "beside EngineAdapter") implies earlier agent-operator work. No such repository was found on this machine (the lead's search; not re-checked here), and the GitHub repositories were deleted on 12 Nov.

|            | Option A: New standalone repository in Entire                                 | Option B: [REMOVED 2026-11-13: depended on T3 (T3 fork as product repository) — needs a new decision] | Option C: Existing agent-operator repository                                    |
| ---------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Mechanism  | New Go repository with its own Buildkite pipeline and Argo CD source          | —                                                                                                     | Add the kinds to what exists                                                    |
| Trade-offs | Own history and release cadence. Desktop and operator changes land separately | —                                                                                                     | Reuses prior `Bot`, `Architecture` and `EngineAdapter` work, if any             |
| Fails when | A change must land in both halves at once                                     | —                                                                                                     | The repository cannot be located, or its types conflict with the decided fields |

Two sub-questions to answer with the location:

1.  **API group.** `<api-group TBD>`: the survey's draft group [REMOVED 2026-11-13: unconfirmed API group name — which group to use needs a new decision] or a Hedgehog-owned domain. A conversion webhook converts between versions, not groups, so renaming a group after objects exist means recreating every object. Settle it before anything outside our cluster installs the CRDs.
2.  **Kind name.** `Agent` (one object per bot) or the survey's `Architecture` plus `Bot` pair (a shared template and an instance that overrides it). The pair removes repetition across many bots and adds a second controller and merge rules. kagent also has a kind named `Agent` in its own group (unverified here); nothing collides, but `kubectl get agent` is ambiguous on a cluster with both.

Drafting baseline: Option A, with group `<api-group TBD>` and kind `Agent`. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B: [REMOVED 2026-11-13: depended on T3 (T3 fork as product repository) — needs a new decision]. Option C needs a mapping from `Agent` to the existing kinds, written once that repository is found.

### Kind as a supported local and dev cluster type

Kind (Kubernetes in Docker) runs each cluster node as a Docker container. It is a supported local and dev cluster type with its own platform capability profile. The primary smoke-test target stays the servers.com cluster.

**What is weak about this.** A green run on Kind is easy to misread. Kind nodes are containers that share the host's kernel (on a Mac, the kernel of Docker's Linux VM). Kata usually cannot run there, so the bot runs under runc, which is the isolation level the own-kernel rule exists to forbid. Stock Kind has no Cilium, so domain-name egress rules and the Cilium half of the air-gapped default do not exist. Kind also has no Argo CD, no Zot and usually no 1Password Connect.

One correction to the brief. The brief says the default CNI, kindnet, does not enforce NetworkPolicy. That was true before Kind v0.24.0. The v0.24.0 release notes state "Out-of-the-box support for network policy via sigs.k8s.io/kube-network-policies" (read from the Kind releases page on 13 Nov; latest release is v0.33.0). So on Kind v0.24.0 or later, stock kindnet enforces standard `NetworkPolicy`: default-deny in both directions and IP-range allows work. It still has no `CiliumNetworkPolicy`, no FQDN rules and no L7 rules. How complete the kindnet implementation is (for example `endPort`, or behaviour under load) is unverified. Kind before v0.24.0, and any CNI that ignores NetworkPolicy (flannel is one), remain the unenforced case that Decision 85 covers.

**What a Kind run proves:** the CRDs install; defaults and admission rules behave; the operator renders the StatefulSet, PVC, Services, ServiceAccount and policies; the pod starts and the engine runs; the desktop app can connect, stream, show an approval and finish a task; suspend and resume keep the volume.

**What a Kind run does not prove:** own-kernel isolation; Kata with the chosen storage class; FQDN egress (stock) or the Envoy and Cilium path as built on servers.com; pulling through our internal registry; Argo CD delivery; 1Password sync; image signature verification; anything about GPU nodes, snapshots or volume expansion.

| Capability                | Default Kind                                                                                             | With what added                                                                                                                                                                                                                                           | What the operator does when absent                                                                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NetworkPolicy enforcement | Enforced by kindnet on Kind v0.24.0 or later. Not enforced on older Kind                                 | Upgrade Kind, or set `disableDefaultCNI: true` and install Cilium or Calico (the Kind project calls third-party CNIs unsupported)                                                                                                                         | Decision 85                                                                                                                                                                         |
| FQDN egress               | No                                                                                                       | Cilium only. Calico's open-source edition has no domain rules (unverified)                                                                                                                                                                                | Rejects an allowlist with domain names, naming `spec.sandbox.network.egress`; IP ranges still accepted                                                                              |
| L7 rules, egress gateway  | No                                                                                                       | Cilium (`l7Policy`); egress gateway is not worth setting up on Kind                                                                                                                                                                                       | Rejected                                                                                                                                                                            |
| LoadBalancer              | Services stay `Pending`                                                                                  | cloud-provider-kind or MetalLB                                                                                                                                                                                                                            | No effect on a default `Agent`: `exposure` is off. A `LoadBalancer` exposure waits, with `Progressing` reason `LoadBalancerPending`                                                 |
| Ingress                   | No controller                                                                                            | An ingress controller plus `extraPortMappings` to reach it from the host [REMOVED 2026-11-13: unconfirmed Gateway API — needs a new decision]                                                                                                             | `exposure`, `webhooks` and `ingress` routes that need a missing class are rejected                                                                                                  |
| GPU                       | None                                                                                                     | Out of scope for Kind                                                                                                                                                                                                                                     | An `Agent` requesting a GPU resource stays unschedulable; no special handling                                                                                                       |
| Storage                   | One class, `standard` (local-path provisioner): no VolumeSnapshot, no expansion, volume tied to one node | Nothing recommended                                                                                                                                                                                                                                       | Snapshot schedules rejected. Growing `storage.size` is accepted by the schema and then fails at the PVC; the controller reports `Degraded` with reason `VolumeExpansionUnsupported` |
| RuntimeClasses            | No RuntimeClass objects; containerd runs runc                                                            | gVisor: `runsc` baked into a custom node image plus a containerd patch (unverified). Kata: needs `/dev/kvm` inside the node container, so a Linux host with KVM or nested virtualization; not expected to work under Docker Desktop on macOS (unverified) | See "Own-kernel rule on Kind" below                                                                                                                                                 |
| Image loading             | Nodes cannot see the host's Docker images                                                                | `kind load docker-image`, or a local registry container with a containerd registry patch                                                                                                                                                                  | Nothing; a missing image is `ImagePullBackOff`, copied to `Progressing=False`                                                                                                       |
| 1Password Connect         | Absent                                                                                                   | Optional: install Connect and the operator as on servers.com. Otherwise create plain Secrets with the names the profiles reference                                                                                                                        | Nothing; the operator only sees Secrets. Plain Secrets are a dev-only stand-in and must not be used on a shared cluster                                                             |

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (YAML sketches of the stock Kind and Kind + Cilium profiles) — how the capability profile is represented (object, field, config) needs a new decision]

#### Decision 85: What the operator does on a platform that cannot enforce default-deny NetworkPolicy (OPEN)

Why this is open: the brief says the operator "should refuse or warn". Refusing keeps the air-gapped default honest. Warning lets a developer on an old Kind or a non-enforcing CNI work on everything except egress. The API cannot prove enforcement either way (see the detection note in the file list).

|                                           | Option A: Refuse                                                                                                                | Option B: Warn, when the platform capability profile opts in                                                                                                                                                                | Option C: Refuse, except in a development namespace                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Mechanism                                 | Every `Agent` is rejected when `networkPolicy` is not effective. This is the existing "Any `Agent`" row of the capability table | New opt-in `allowUnenforcedNetwork: true` in the platform capability profile. The `Agent` is admitted and runs with `EgressEnforced=False`, reason `NetworkPolicyNotEnforced`, and a warning event. Without the field: as A | As A, unless the `Agent`'s namespace carries a label such as `<api-group TBD>/environment: development`; then as B |
| Trade-offs                                | One rule, no unenforced bot anywhere. A developer must upgrade Kind or install a CNI before anything runs                       | The cluster administrator owns the relaxation, in the same profile as `requireOwnKernel`. A bot runs with open egress and only a condition says so                                                                          | Scoped per namespace. Adds a second place to audit, and the admission rule must read namespace labels              |
| Fails when                                | The detection is wrong and blocks a cluster that does enforce                                                                   | Someone copies the Kind profile to a shared cluster                                                                                                                                                                         | Tenants can label their own namespaces                                                                             |
| CUJ 2 egress check on an unenforcing Kind | Cannot start: the `Agent` is rejected. CUJ 2 needs Kind v0.24.0 or later, or Cilium                                             | `Agent` reaches `Ready`; "a request to any other host fails" does not hold. CUJ 2 is recorded as partial, egress not tested                                                                                                 | As B in a labelled namespace; as A elsewhere                                                                       |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds one profile field, one condition reason, one event and one rule change in `internal/policy/capabilities.go`. Option C adds the same plus a namespace-label lookup in the admission policy and the controller.

**Own-kernel rule on Kind.** Under the Decision 4 baseline only the profile can relax the rule, so a Kind profile sets `requireOwnKernel: false` and lists `runc` as `kernel: shared`. Each `Agent` then reports `SandboxReady=True` with reason `SharedKernelPermitted`, which is the visible record that the run proves nothing about isolation. If Decision 4 goes to Option B or C the relaxation moves to a namespace or to the `Agent`, and the Kind profile can stay strict. An `Agent` that sets `sandbox.requireOwnKernel: true` is rejected on Kind, as designed.

That leaves a gap in the capability table: `sandbox.provider: kata` requires `kvm.available`, and no other in-scope provider value means "a pod under whatever RuntimeClass the platform lists".

#### Decision 86: How an `Agent` asks for a pod on a platform without KVM (OPEN)

Why this is open: on Kind the only local provider is `kata`, and the capability table rejects it without KVM. As written, no `Agent` can run on a typical Kind cluster.

|            | Option A: Tie the KVM check to the class                                                                                      | Option B: Add a provider value                                                                                               | Option C: Kind needs KVM                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Mechanism  | `sandbox.provider: kata` is read as "pod under a RuntimeClass". KVM is required only when the selected class is `kernel: own` | A new enum value (for example `runtimeclass`) for pods under a non-Kata class, allowed only when `requireOwnKernel` is false | Kind is supported only on Linux hosts where Kata runs in the node container |
| Trade-offs | No schema change. The name `kata` is misleading for a runc pod                                                                | Says what it is. One more value to carry forever; the Kind sample differs from the servers.com sample in one more field      | Kind runs keep real isolation. Excludes the Mac Mini and most laptops       |
| Fails when | A reader assumes `provider: kata` implies a VM                                                                                | A customer uses it in production because it is easier                                                                        | Kata in Kind does not work in practice (unverified)                         |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds one enum value and one rule. Option C removes the runc entries from both Kind profiles and adds a KVM pre-check to `hack/kind-up.sh`.

### Optional: run the smoke test locally on Kind

This path is for developing the operator and the desktop connection without touching the servers.com cluster. It does not replace CUJ 1 to CUJ 4 on servers.com (G1).

1.  **Cluster config.** Two files under `test/kind/`. Both declare one control-plane node and one worker (so node-local storage and scheduling behave as on a real cluster), `extraPortMappings` from host ports to the node that runs the ingress controller, and a containerd patch that turns on per-registry host configuration for the local registry. The Cilium variant also sets `disableDefaultCNI: true`; its nodes stay `NotReady` until Cilium is installed.

    ```yaml
    kind: Cluster
    apiVersion: kind.x-k8s.io/v1alpha4
    networking: { disableDefaultCNI: true } # Cilium variant only
    nodes:
      - role: control-plane
        extraPortMappings: [{ containerPort: 443, hostPort: 8443 }]
      - role: worker
    containerdConfigPatches:
      - |-
        [plugins."io.containerd.grpc.v1.cri".registry]
          config_path = "/etc/containerd/certs.d"
    ```

2.  **CNI (Cilium variant).** Install Cilium with Helm, with the L7 proxy on (FQDN rules need it). Whether Cilium's eBPF datapath runs in Docker Desktop's VM on the Mac Mini is unverified.
3.  **Images.** Either `kind load docker-image <operator image> <bot image>`, which copies images into every node, or a local registry container attached to the Kind network. With `kind load`, use a fixed tag: a `latest` tag makes the kubelet pull, and the pull fails. Only the local registry exercises the generic registry path (prefix and pull secret) that CUJ 1 checks.
4.  **Operator.** Create the `runc` RuntimeClass, [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (applying a Kind profile object) — how the Kind capability profile is supplied needs a new decision], then install the Helm chart with the generic `image.registry` value set to the local registry (or to the prefix the loaded images were tagged with). Nothing in the chart is Kind-specific.
5.  **Secrets and profile.** Create the model provider Secret by hand (dev-only stand-in for a `OnePasswordItem`) and apply the sample `ProviderProfile`.
6.  **Bot.** Apply `config/samples/agent_kind.yaml`: `storage.storageClassName: standard`, `sandbox.isolation.runtimeClassName: runc`, egress `allowlist` with IP ranges (stock) or domain names (Cilium).
7.  **Desktop.** `exposure` stays off. Reach the bot with `kubectl port-forward`, or enable `exposure` through the ingress controller and the mapped host port. This is a local-dev test aid on Kind only; the product desktop-to-bot transport is decided as Cloudflare Tunnel (Simon, 2026-11-13). Authentication is the scoped API key, as on servers.com.

| CUJ                                  | Kind stock (v0.24.0+)                                                                                                                                                                                          | Kind + Cilium                                                         | servers.com       |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------- |
| 1. Deploy operator                   | Partial: Helm, not Argo CD. Registry path only with the local registry                                                                                                                                         | Partial, same                                                         | Full              |
| 2. Create one bot                    | Partial: StatefulSet, PVC and `Ready` pass. Egress passes for IP-range rules only; whether the proxy-based allowlist of Decision 8 works without Cilium is unverified. Runtime is runc. Secrets are stand-ins  | Partial: egress check passes with domain names. Runtime is still runc | Full              |
| 3. Drive from desktop with approval  | Pass                                                                                                                                                                                                           | Pass                                                                  | Full              |
| 4. Voice issues task, cannot approve | Pass (desktop-side)                                                                                                                                                                                            | Pass                                                                  | Full              |
| 5. Disallowed spec rejected          | Partial: `allow-all` is rejected by the schema. The gVisor case needs a second, strict profile, because the Kind profile relaxes own-kernel. An FQDN allowlist is rejected here, which servers.com cannot show | Partial: `allow-all` and the strict-profile case                      | Full              |
| 6. Idle suspend and resume           | Pass; the volume is node-local, so the pod returns to the same node                                                                                                                                            | Pass                                                                  | Full (post-smoke) |

A Kind run is reported as "Kind: N of 6, isolation not tested", never as a smoke-test pass.

### Desktop shell: what exists and what changes

[REMOVED 2026-11-13: depended on T3 (inventory of what the T3 fork already has and what changes in it) — needs a new decision]

### Engines: Hermes, OpenClaw, Prime Agent

[REMOVED 2026-11-13: depended on T3 (T3 provider driver event model and T3 per-instance provider settings) — needs a new decision]

**Config files.** In the cluster the operator renders the engines' own config files (Hermes YAML, OpenClaw JSON5, Prime JSON; see the operator section). On the Mac the user's existing engine config is used as is.

| Engine      | How it is driven                                                                                                                                                     | Approvals                                                                                                                                                             | Subagents                                                                                                                       | Own config file                                                                                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hermes      | `hermes acp` over stdio (native ACP). Also an HTTP runs API with SSE                                                                                                 | ACP permission prompt with allow once / session / always / deny. Default `approvals.mode` is `smart`, which lets a model decide; `manual` is needed for a real gate   | `delegate_task`. Visible in the HTTP API as `subagent.start` / `complete`. How it appears over ACP is undocumented (unverified) | `~/.hermes/config.yaml`, relocatable with `HERMES_HOME`. Hermes writes to it ("always allow" appends to `command_allowlist`), so the home must be writable |
| OpenClaw    | Gateway WebSocket (JSON frames, protocol 4). `openclaw acp` is a stdio bridge to the gateway that rejects per-session `mcpServers` and has no `fs/*` or `terminal/*` | Gateway event `exec.approval.requested`, answered with `approval.resolve` (scope `operator.approvals`). Over the bridge it is relayed as `session/request_permission` | `sessions_spawn`; child session keys with lineage fields. No dedicated spawn event documented (unverified)                      | `~/.openclaw/openclaw.json` (JSON5). Read-only mode exists (`OPENCLAW_CONFIG_READONLY=1`); the state directory still needs to be writable                  |
| Prime Agent | `--mode rpc` or `--mode json` (third-party source). `--mode acp` unverified                                                                                          | None. The engine has no approval prompt and no auto-approve flag. Isolation must come from the pod                                                                    | `rlm.spawn` children are separate `prime-agent` instances. Stream form undocumented (unverified)                                | JSON settings and `models.json`. Path and override undocumented (unverified). Writable state implied                                                       |

Two consequences follow. Prime Agent has no approval prompt, so every Prime thread is ungated on the desktop side [REMOVED 2026-11-13: depended on T3 (T3 `full-access` runtime mode and the T3-specific indirect path (iii) of Decision 9) — needs a new decision]. And for Hermes, the bot image must set `approvals.mode: manual`, or approvals shown in the desktop are only the ones a model chose to raise.

**Cursor and "fallback".** [REMOVED 2026-11-13: depended on T3 (T3 Cursor driver and T3 fallback settings analysis) — needs a new decision] Automatic fallback exists in the cluster, through `Agent.spec.models.fallbackChain`, and inside an engine that has its own chain (Hermes `fallback_providers`, OpenClaw `fallbacks[]`).

#### Decision 7: How much adapter code Hermes, OpenClaw and Prime Agent get (OPEN)

[REMOVED 2026-11-13: depended on T3 (every option was a T3 provider driver construct: generic ACP entry in T3, ACP flavor package, native T3 adapter) — needs a new decision with new options]

### Connecting the desktop app to a bot in the cluster

The brief says "the desktop app connects to that bot" and does not say how. There are three mechanisms with different amounts of new code and different failure behaviour.

#### Decision 1: How the desktop app reaches a bot (OPEN)

Why this is open: each option puts thread state, credentials and the approval gate in a different place, and each needs a different permission on the cluster.

|            | Option A: [REMOVED 2026-11-13: depended on T3 (T3 server in the bot) — needs a new decision] | Option B: ACP gateway                                                                                                                                                                                                                                                     | Option C: `kubectl exec` as the ACP command                                                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | —                                                                                            | The bot runs only the engine with an ACP endpoint. An operator-side gateway bridges ACP over WebSocket. [REMOVED 2026-11-13: depended on T3 (the Mac's local T3 server dialing the gateway through a new remote transport) — what dials the gateway needs a new decision] | `kubectl exec -i` into the pod is the stdio ACP command. [REMOVED 2026-11-13: depended on T3 (the Mac's local T3 server and its stdio ACP driver as the caller) — what runs the command needs a new decision] |
| Trade-offs | —                                                                                            | Thread state stays on the Mac. The bot image is small. Costs: a new transport (the ACP WebSocket transport is an unshipped proposal); a new gateway component; checkpoints and diffs run against the Mac's filesystem, not the bot's volume                               | Costs: kubeconfig on the Mac; `pods/exec` RBAC, which is a wide permission; no checkpoints or diffs of the bot's volume                                                                                       |
| Fails when | —                                                                                            | The Mac is offline: nothing runs unless the gateway queues. An engine without ACP (OpenClaw as shipped, possibly Prime) cannot be reached                                                                                                                                 | The exec session drops: the turn dies. Nothing runs without the desktop attached                                                                                                                              |

Drafting baseline: [REMOVED 2026-11-13: baseline depended on T3 (Option A, T3 server in the bot; the Option A explanation and the end-to-end flow diagram built on `t3 serve` are removed with it) — needs a new decision]

Decided since (Simon, 2026-11-13): the desktop-to-bot transport is Cloudflare Tunnel, and the bot-to-desktop API, if one is needed, will be designed in gRPC. See the two DECIDED entries below. Options B and C above were written before those decisions and assume ACP as the protocol between desktop and bot; they are left as written and no replacement is proposed here.

- The model provider credential lives in the bot when the engine runs there. That collides with "secrets never mounted into Kata pods" and is settled in Decision 22, not here.
- How the operator learns that a bot is awaiting approval (for the `AwaitingApproval` condition) is part of Decision 13.

#### Decision 63: How the `spec.auth` API key is honoured by a bot (OPEN, new)

Authentication itself is decided: a scoped API key only, synced from 1Password, sent as a bearer token over TLS. There is no OAuth, OIDC or browser login.

[REMOVED 2026-11-13: depended on T3 (premise was the T3 server's session model; every option was a T3 fork change or a T3 token flow) — needs a new decision with new options]

Decided since (Simon, 2026-11-13): any bot-to-desktop API, if one is needed, will be designed in gRPC, and the transport is Cloudflare Tunnel. See the two DECIDED entries below. How the API key is honoured is still open and no options are proposed here.

**Scope mapping.** `spec.auth` scope names belong to the `Agent` CRD part.

| `spec.auth` allows                                     | [REMOVED 2026-11-13: depended on T3 (T3 scope names granted) — needs a new decision] |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Read threads, status, usage                            | —                                                                                    |
| Send turns, stop turns, answer approvals and questions | —                                                                                    |
| See changed files and diffs                            | —                                                                                    |
| Edit files from the desktop                            | —                                                                                    |
| Open a shell in the bot                                | —                                                                                    |
| Push, open pull requests                               | —                                                                                    |
| Change providers, settings, access                     | —                                                                                    |

The baseline key for the smoke test carries the first three rows only, so a stolen desktop key cannot open a shell in the bot.

#### DECIDED: Desktop-to-bot transport is Cloudflare Tunnel

Desktop-to-bot transport: Cloudflare Tunnel (Simon, 2026-11-13).

This replaces the former Decision 15 (network path from the Mac Mini to a bot), which is removed. Its options (Gateway or Ingress with TLS, Tailscale, `kubectl port-forward`) are obsolete. Authentication is unchanged: the scoped API key of `spec.auth`.

Nothing is added here beyond what is already decided under `spec.ingress.cloudflareTunnel` (opt-in, `tunnelId`, credentials `secretRef`, API-key auth). [REMOVED 2026-11-13: former Decision 15 options and drafting baseline (port-forward for the smoke test) — how the desktop path is carried over the tunnel, given that the tunnel fields as written route only enabled webhook paths, needs a new decision]

#### DECIDED: The bot-to-desktop API, if one is needed, will be designed in gRPC

The bot-to-desktop API, if one is needed, will be designed in gRPC (Simon, 2026-11-13).

The API is not designed here: no methods, proto files, auth scheme or message layout. Passages that assumed another bot-to-desktop protocol (Decision 1, Decision 63) point at this entry.

### Cluster bots view

A new view lists `Agent` objects. Each row shows name, namespace, engine and version (`status.versions`), the four conditions the brief names (`Ready`, `Suspended`, `BudgetExceeded`, `AwaitingApproval`), usage (`status.usage`) and last activity (`status.lastActivityTime`). Row actions are Connect (to `status.endpoint`), Suspend and Resume (set `spec.suspend`). Connect authenticates to the bot with the `spec.auth` API key, entered once or read from the desktop's secret store. There is no browser login.

Suspend and Resume are a pair. A suspended bot is not running, so Resume cannot go through the bot itself. That rules out any design where the bot is the only source of data.

#### Decision 60: Where the cluster bots view gets its data (OPEN, new)

Why this is open: the three sources differ in what credential the Mac holds and in which surfaces can show the view.

|            | Option A: Desktop reads the Kubernetes API                                                      | Option B: Operator status API                                                                                                                                                                                                | Option C: [REMOVED 2026-11-13: depended on T3 (view derived from already-added T3 environments) — needs a new decision] |
| ---------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The desktop app uses a kubeconfig to list and watch `Agent` objects and to patch `spec.suspend` | The operator serves a small HTTP API: list, get, suspend, resume. [REMOVED 2026-11-13: depended on T3 (the local T3 server as the caller, holding the API key as a server secret) — what calls the API needs a new decision] | —                                                                                                                       |
| Trade-offs | No new operator component. Full status. Kubeconfig on the Mac                                   | Adds an operator endpoint that must itself be exposed and authenticated                                                                                                                                                      | —                                                                                                                       |
| Fails when | The user's RBAC cannot list `Agent` objects across namespaces                                   | The status API is unreachable under the default-deny network posture                                                                                                                                                         | —                                                                                                                       |

Drafting baseline: Option B, with the read path only in the smoke test (Suspend and Resume return "not enabled" until the operator implements them). This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to A, replace the HTTP client with a Kubernetes client and add a kubeconfig path setting.

[REMOVED 2026-11-13: depended on T3 (placement of the view in T3 Settings next to Environments, T3 routes, T3 contracts file and RPC scopes, T3 surfaces table) — where the view lives needs a new decision]

### Voice: generalize VoiceSpeechProvider

[REMOVED 2026-11-13: depended on T3 (T3's existing voice architecture: dictation, voice conversation, Realtime path, ElevenLabs implementation) — needs a new decision]

**The change.**

- **Vendor-neutral types.** [REMOVED 2026-11-13: depended on T3 (changes to T3's existing voice types) — needs a new decision]
- **Registry.** A `VoiceSpeechProviderRegistry` service maps vendor id to an implementation.
- **Settings migration.** [REMOVED 2026-11-13: depended on T3 (migration of T3's `elevenLabs` settings key) — needs a new decision]
- **Push-to-talk for conversation.** The change adds a hold-to-talk mode to the conversation session: audio is sent only while the key is held, and release commits the turn. An OS-global hotkey is left out of this scope, and the push-to-talk key works only while the app window has focus.
- **Read-back.** When a run that a spoken turn started ends, its final assistant text is spoken back.
- **macOS microphone permission.** [REMOVED 2026-11-13: depended on T3 (T3 desktop packaging and renderer microphone internals) — needs a new decision]

#### Decision 61: What happens to the Realtime path (OPEN, new)

[REMOVED 2026-11-13: depended on T3 (premise was T3's ElevenLabs Realtime voice path) — needs a new decision]

#### Decision 62: Where the voice session runs when the thread lives on a bot (OPEN, new)

[REMOVED 2026-11-13: depended on T3 (premise was T3 environments and Decision 1 Option A; options rested on the Mac's local T3 server, the bot's T3 server and T3 linked environments) — needs a new decision with new options]

#### Decision 18: Which speech vendors get the first two implementations (OPEN)

[REMOVED 2026-11-13: depended on T3 and unconfirmed ElevenLabs as first vendor (every option was "ElevenLabs plus X", resting on T3's existing ElevenLabs implementation) — needs a new decision with new options]

#### Decision 9: Exact rules that keep voice from approving (OPEN)

[REMOVED 2026-11-13: depended on T3 (analysis of T3's voice code and its three T3-specific indirect paths (i), (ii), (iii)) — needs a new decision]

Why this is open: "explicit spoken or typed confirmation" in the brief can mean no voice at all, a spoken challenge, or decline only.

|            | Option A: Voice never resolves an approval                                                                              | Option B: Two-step spoken challenge                                                                                                                                          | Option C: Voice may decline, never approve                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Mechanism  | A spoken "approve" or "decline" is a local command that focuses the pending row. A click or key press is required       | The app shows a short code and the action summary. The user reads the code back. The server checks it and records the decision as voice-confirmed in the audit log           | "Decline" by voice resolves the request with `decline`. "Approve" only focuses the row |
| Path (i)   | [REMOVED 2026-11-13: depended on T3 (rules for the T3-specific indirect paths (i), (ii), (iii)) — needs a new decision] | —                                                                                                                                                                            | —                                                                                      |
| Path (ii)  | —                                                                                                                       | —                                                                                                                                                                            | —                                                                                      |
| Path (iii) | —                                                                                                                       | —                                                                                                                                                                            | —                                                                                      |
| Trade-offs | Simplest to verify. Matches the Non-Goal "voice approval of any kind". Hands-free use stops at every gate               | Hands-free approval with a visible second step. A new server path that can approve, which must be tested against replay and overhearing. Contradicts the Non-Goal as written | Lets the user stop something by voice. A misheard "decline" cancels work               |
| Fails when | The user is away from the keyboard                                                                                      | The code is read aloud by the synthesizer and picked up by the open microphone                                                                                               | Background speech contains "decline"                                                   |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to B, add a challenge contract, a server verifier, an audit event and a UI step; to C, add one `decline` dispatch in the voice session.

**How the baseline is enforced.** [REMOVED 2026-11-13: depended on T3 (enforcement through T3 server commands, T3 dispatch mode limit, `t3_pending_request` and T3 voice turn filter) — needs a new decision]

In the cluster the gate does not depend on any of this. `Agent.spec.approvalPolicy` (Decision 13) decides which actions stop for sign-off, whatever the desktop does.

### UI mockups

The UI kit for new screens is affectUI. Which affectUI component each screen uses, and all connector screens (catalog, connect and auth, accounts, status, permissions), are specified in `.parts/31_affectui_connectors.md` and are not repeated here.

Screens this part needs mockups for:

| Screen                                           | Stand-in reference creation IDs         |
| ------------------------------------------------ | --------------------------------------- |
| Multi-engine thread list                         | `tCiSj27mZJ`, `ksD26du16B`              |
| Working thread with subagent work group          | `s7oWAmHl8e`, `ksD26du16B`              |
| Voice mode with live transcript and push-to-talk | `SytTnavUb8`; no transcript shot exists |
| Pending approval (dark)                          | `KLMZNXgkqp`, `CqGyUc7EEy` (light only) |
| Diff and changed files                           | `gOI0zaeSXO`, `If6gxZotvE`              |
| Engine and provider picker                       | `SytTnavUb8`, `VXU5QyJMMU`              |
| Cluster bot status view                          | `ksD26du16B` for chrome only            |

[REMOVED 2026-11-13: depended on T3 (table column mapping each screen to the existing T3 surface it extends) — needs a new decision]

Recipe, from `effect_ui_references_manifest.md`: Magnific `images_generate`, aspect ratio 16:9, `folderReference` `458c73d3-5fd5-4c14-abfb-e10074e38ee0`, references `{type: product, identifier: 2487586}` plus image references, twelve references at most.

Three limits apply. The ten reference images in the Magnific project (whose name is "Effect UI references") are T3 Code screenshots. They are a stand-in; affectUI captures are pending Simon's go-ahead and nobody captures or uploads anything until then. Mockup generation is a task in the plan, not done in this draft, and the Magnific connector is not authorized in this session; it must be authorized in the claude.ai connector settings first. Mockups are reference images only. The two known gaps (no voice live-transcript shot, approval only in light theme) [REMOVED 2026-11-13: depended on T3 (closing the gaps by capturing T3 components from the T3 dev build with the Replay provider) — needs a new decision].

### Dev environment rules for this work

- Never start a server against `~/.t3/userdata`, never open it read-write, never read `~/.t3/userdata/secrets`.
- [REMOVED 2026-11-13: depended on T3 (T3 dev build state directories, worktree rules, T3 dev variables, Replay provider and replay fixtures, `vp run` checks, `test-t3-app`) — needs a new decision]

### UI kit: affectUI

The decision owner has decided that the desktop app UI and all connector screens are built from affectUI components. This section does not reopen that. It maps each component to a screen.

**What the web check confirmed (affectui.com, 13 Nov 2026).**

| Claim                                                                                                                     | Status                                                                     |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 215 React components, screens, blocks, illustrations and motion effects                                                   | Confirmed                                                                  |
| 74 items are MIT; the others are affectUI Pro                                                                             | Confirmed                                                                  |
| Pro is a one-time purchase: Individual $249 ("for one person"), Team $699 ("for a team")                                  | Confirmed                                                                  |
| Pro includes "a commercial license for unlimited projects, for you and your clients"                                      | Confirmed (pricing page wording)                                           |
| Each item is "one .tsx file with its styles inside – no Tailwind, no animation library, no other dependencies"            | Confirmed (home page wording)                                              |
| Installed "with the shadcn CLI or by copying a single file", or through the MCP server                                    | Confirmed in prose only                                                    |
| Colours change through CSS variables, including dark mode; docs have a page on keyboard support, focus and reduced motion | Confirmed as page summaries; content not read                              |
| Exact shadcn CLI command, registry URL shape, how a Pro item authenticates at install, MCP server command or URL          | unverified (the docs pages did not render their content to the fetch)      |
| Which named components are MIT and which are Pro                                                                          | unverified (the site does not mark items individually in what was fetched) |
| Whether Pro source may be committed to a repository, shared with a team, or redistributed                                 | unverified (no licence or terms page was found)                            |
| React version required                                                                                                    | unverified                                                                 |

Voice Orb is listed under illustrations, not components. App Shell appears as two screens, "App Shell Inset" and "App Shell Flat". Agent and Settings screens appear as families (for example "Agent / Inbox", "Settings / Billing").

**Stress points.**

[REMOVED 2026-11-13: depended on T3 (stress points 1–3: the fork's own UI primitives and lint rule, React Compiler rule, no-continuous-repaint rule) — needs a new decision]

4. **Licence.** [REMOVED 2026-11-13: depended on T3 (T3 Code being open source with forks) — needs a new decision] An Individual licence covers "one person"; whether coding agents and other contributors working in the app's repository fall under it is unverified. See Decision 91.

[REMOVED 2026-11-13: depended on T3 (stress points 5–6: mobile React Native app, upstream merge cost) — needs a new decision]

**Mapping.** "MIT or Pro" is unverified for every row because the site did not mark items in what was fetched.

| affectUI component            | Screen it serves                                  | MIT or Pro |
| ----------------------------- | ------------------------------------------------- | ---------- |
| App Shell (Inset or Flat)     | Frame for every screen                            | unverified |
| Agent Inbox                   | Multi-engine thread list                          | unverified |
| Agent Tree                    | Working thread with subagent work group           | unverified |
| Tool Call Card                | Working thread                                    | unverified |
| Run Controls                  | Working thread; voice mode (stop)                 | unverified |
| Chat Composer                 | Working thread; voice mode                        | unverified |
| Model Picker                  | Engine / provider picker                          | unverified |
| Approval Card                 | Pending approval (dark)                           | unverified |
| Approval Gates                | Pending approval (dark)                           | unverified |
| Permission Request            | Pending approval; connector connect and auth flow | unverified |
| Voice Orb                     | Voice mode with live transcript and push-to-talk  | unverified |
| (no named affectUI component) | Voice mode: live transcript                       | n/a        |
| Integration Picker            | Connector catalog                                 | unverified |
| Integration Settings          | Connector account list, status, permissions       | unverified |
| Agent Crew                    | Cluster bot status view                           | unverified |
| Agent screens                 | Cluster bot status view                           | unverified |
| Settings screens              | Frame for connectors and cluster bots pages       | unverified |
| (no named affectUI component) | Diff / changed files                              | n/a        |

[REMOVED 2026-11-13: depended on T3 (mapping of each affectUI component to the T3 component it replaces or wraps, and to existing T3 client-runtime state) — needs a new decision]

Two gaps follow from the table. affectUI has no named diff component. [REMOVED 2026-11-13: depended on T3 (T3's `DiffPanel` / `ChangedFilesTree` staying) — diff / changed-files screen has no named affectUI component — needs a new decision] affectUI has no named live-transcript component. [REMOVED 2026-11-13: depended on T3 (T3's `VoiceLiveTranscript` staying) — live-transcript surface has no named affectUI component — needs a new decision]

#### Decision 90: How affectUI is used in the desktop app (OPEN)

What is decided and not reopened here: the desktop app UI and all connector screens are built from affectUI components.

[REMOVED 2026-11-13: depended on T3 (replace / wrap and restyle / new-surfaces-first options for existing T3 screens, and the baseline) — needs a new decision]

#### Decision 91: Where Pro-licensed affectUI source lives (OPEN)

Why this is open: the web check found the price, the seat wording and a commercial-use sentence, and found no licence or terms page. Nothing found says whether Pro source may be committed to a repository, private or public. Whether the app's repository is private is also unverified.

|            | Option A: Committed in the app's repository                                                                                                                                                                                                     | Option B: Private package or registry                                                                                                                                                                                                                                                         | Option C: MIT components only for now                                                                                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Pro `.tsx` files are added with the shadcn CLI and committed in the app's repository. The repository must stay private                                                                                                                          | Pro files live in a separate private package, pulled at build time. The app's repository holds only our adapters and MIT items                                                                                                                                                                | Only the 74 MIT items are used until the licence terms are read and confirmed in writing                                                                                                                                                              |
| Trade-offs | One checkout builds. Files can be edited in place. Any push of the app's repository to a public remote publishes Pro source. [REMOVED 2026-11-13: depended on T3 (React Compiler and lint rules; contribution upstream) — needs a new decision] | The app's repository can be shared or made public without Pro source. [REMOVED 2026-11-13: depended on T3 (React Compiler and lint rules) — needs a new decision] Builds and CI need a credential for the private registry. A contributor without the credential cannot build the Pro screens | No licence exposure. Which of the named components are MIT is unverified, so the set of screens this covers is unknown. Screens that need a Pro item wait [REMOVED 2026-11-13: depended on T3 (T3 primitives as the fallback) — needs a new decision] |
| Fails when | The licence forbids committing source, or limits use to one person and several people or agents work in the repository                                                                                                                          | The package is unavailable at build time, or the ported files drift from affectUI's updates                                                                                                                                                                                                   | Most of the named components turn out to be Pro                                                                                                                                                                                                       |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to A, drop the private package and commit the files in the app's repository; to C, drop the private package and remove every screen component that depends on a Pro item.

#### Decision 94: Voice Orb motion (OPEN)

[REMOVED 2026-11-13: depended on T3 (T3's no-continuous-repaint rule as the premise) — needs a new decision]

### Connector screens (headless)

**The constraint and its consequence.** No connector provider's own UI is used: no OpenConnector or Nango prebuilt connect, auth or catalog widget. Every connector surface is ours. That moves three jobs into this design that a widget would have done: fetching and searching the catalog, running the connect flow and reporting its result, and showing account state. Each needs a headless operation on the backend, and the research confirmed only some of them.

**Assumption to confirm.** For a connector that uses OAuth, the user must approve access on the third party's own authorisation page (for example the page a code host or a mail provider serves). That page opens in the system browser. This design treats it as outside the constraint: it is the third party's consent page, not a "connector provider UI widget", and no OAuth provider allows it to be replaced. Everything before and after it (choosing the connector, showing the requested scopes, showing success or failure) is an affectUI screen. The decision owner should confirm this reading. Note that this is OAuth between the connector backend and a third party. It is separate from `spec.auth`, where OAuth stays excluded.

**Network weak point.** An OAuth flow ends with the third party redirecting the browser to a callback URL on the connector backend. Under the air-gapped default there is no inbound path to the cluster, so the callback cannot arrive unless a route is opened on purpose, and the backend's egress allowlist must include the third party's token endpoint. API-key connectors have neither problem. Which connectors are offered in the smoke test should follow from that; the route itself belongs to the operator part.

**Screens.**

| Screen                | affectUI components                                                                                                            | Data and operations                                                                                      | Headless source                                                                                                                                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalog               | Integration Picker, inside a Settings screen                                                                                   | List and search connectors; show name, category, auth type, and whether already connected                | ToolHive: list `MCPServer`, `MCPRemoteProxy`, `MCPServerEntry` and `VirtualMCPServer` objects (`MCPRegistry` exists but is deprecated). OpenConnector: MCP tools `list_apps` and `search_actions`; HTTP `/openapi.json` and `/v1/actions/*`. A catalog-listing HTTP route: unverified |
| Connect and auth flow | Permission Request (scopes being granted), Integration Settings (credential form or "continue in browser" step)                | Start a connection; return an authorisation URL or accept an API key; poll or receive the result; cancel | OpenConnector has a built-in OAuth 2.1 server and holds credentials server-side. An API to start a connection and read its result headlessly: unverified. ToolHive: `MCPExternalAuthConfig` references a Secret; creating it is a Kubernetes write                                    |
| Account list          | Integration Settings                                                                                                           | List connected accounts per connector; disconnect (the reverse of connect)                               | OpenConnector account listing and revocation API: unverified. ToolHive has no account concept; the nearest object is the auth config and its Secret reference                                                                                                                         |
| Status                | Integration Settings status row; [REMOVED 2026-11-13: depended on T3 (the fork's `ui/badge` for state) — needs a new decision] | Per connector: ready, degraded, auth expired, last error, last used                                      | ToolHive: status conditions on `MCPServer` and related objects (exact condition types unverified). OpenConnector health or per-account token state: unverified                                                                                                                        |
| Permissions           | Permission Request (review), Integration Settings (toggles per tool or action)                                                 | Show and change which tools or actions a bot may call; show which need approval                          | ToolHive: `MCPToolConfig` (tool filtering) and `MCPAuthzConfig`. OpenConnector: `OOMOL_CONNECT_ALLOWED_ACTIONS` and `OOMOL_CONNECT_BLOCKED_ACTIONS` are environment settings, so a change means a rollout; a runtime policy API is unverified                                         |

No single backend surface covers all five screens on confirmed operations. That is the reason for Decision 92.

**Data flow.**

```text
 Desktop UI (affectUI screens under Settings > Connectors)
        |
        |  [REMOVED 2026-11-13: depended on T3 (createEnvironmentRpcCommand, packages/contracts, T3 server hop in apps/server with its ws.ts handler and ConnectorService) — how the desktop UI reaches the connector backend needs a new decision]
        |
        |  ConnectorBackend interface (one implementation per Decision 92 option)
        v
 +-----------------------+-----------------------+---------------------------+
 | A: operator API ->    | B: OpenConnector      | C: MCP tool calls through |
 |    ToolHive objects   |    HTTP API           |    the ToolHive gateway   |
 |    (Kubernetes API)   |    (admin token)      |    (runtime token)        |
 +-----------------------+-----------------------+---------------------------+
        |
        v
 ToolHive / OpenConnector in the cluster
        |
        |  status and results return on the same path
        v
 UI updates (catalog, accounts, status, permissions)
```

**Which server holds the credential.** The connector screens change what tools bots can use, so the backend credential is an admin credential. It must not sit in a bot: the brief says secrets are never mounted into Kata pods. [REMOVED 2026-11-13: depended on T3 (the local T3 server holding the admin credential; a bot's own T3 server exposing read methods only) — where the admin credential is held needs a new decision]

[REMOVED 2026-11-13: depended on T3 (fork rules applied: `packages/contracts` connector contract, T3 server service, `createEnvironmentRpcCommand` client mutations, guarded RPC scopes) — needs a new decision]

- **Reverse states.** Connect has disconnect. Connect start has cancel. A permission turned off can be turned on.
- **Voice.** A spoken turn cannot connect an account or change a permission. These are not thread approvals, so they are outside Decision 9, and no voice tool is added for them.

**Surfaces.**

| Surface                                                                                                                                 | Supported                                             | Note                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop                                                                                                                                 | Yes                                                   | The OAuth step opens the system browser [REMOVED 2026-11-13: depended on T3 (same web code as the T3 web app; existing external-link path) — needs a new decision]  |
| [REMOVED 2026-11-13: depended on T3 (web served by local `t3`, hosted web app and React Native mobile surfaces) — needs a new decision] | —                                                     | —                                                                                                                                                                   |
| Agents (MCP)                                                                                                                            | List only                                             | One read tool; an agent cannot connect, disconnect or change permissions                                                                                            |
| Entry points                                                                                                                            | Settings page, settings search, command palette entry | No keybinding. The route is `/settings/connectors`. [REMOVED 2026-11-13: depended on T3 (existing `/settings/integrations` legacy redirect) — needs a new decision] |

#### Decision 92: Which backend API the connector screens talk to (OPEN)

Why this is open: three headless surfaces exist, each confirmed for only part of the five screens, and Decision 19 (whether OpenConnector is installed at all in the smoke test) changes which are available.

|            | Option A: ToolHive objects through the Kubernetes API                                                                                                                                                                                                                                                                                       | Option B: OpenConnector HTTP API                                                                                                                                                                                                                | Option C: MCP tool calls through the gateway                                                                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | [REMOVED 2026-11-13: depended on T3 (T3 server as the caller) — which component makes the call needs a new decision] The operator's API is called (the same one Decision 60 Option B uses for bot status). The operator lists and patches ToolHive objects: servers for the catalog, conditions for status, `MCPToolConfig` for permissions | [REMOVED 2026-11-13: depended on T3 (T3 server as the caller) — which component makes the call needs a new decision] OpenConnector's HTTP API is called with its admin token: actions and OpenAPI for the catalog, its OAuth server for connect | [REMOVED 2026-11-13: depended on T3 (T3 server as the caller) — which component makes the call needs a new decision] The caller acts as an MCP client of the ToolHive gateway and calls `list_apps`, `search_actions` and `get_action_guide` with a runtime token |
| Trade-offs | Confirmed object kinds. Works with ToolHive alone (Decision 19 Option B). No account concept, so the account list and connect flow are empty for credential-free servers. Needs new operator endpoints                                                                                                                                      | Closest to what a connect widget does. Account, connect-start and revoke routes are unverified. Requires OpenConnector installed (Decision 19 Option A) and its licence terms accepted. Bypasses ToolHive for management calls                  | Uses the same path the bots use, so what the screen shows is what a bot can call. Confirmed tools cover catalog only. No confirmed tool for accounts, status or permissions. Read-only in practice                                                                |
| Fails when | A connector needs per-user accounts, which ToolHive objects do not model                                                                                                                                                                                                                                                                    | The needed routes do not exist, or exist only inside OpenConnector's own UI                                                                                                                                                                     | Anything beyond browsing is needed                                                                                                                                                                                                                                |

Drafting baseline: Option A, reached through the operator's API, with the connect and account methods returning "not available with this backend". This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to B, add an `OpenConnectorBackend` implementation of the same interface and a server secret for the admin token; to C, add an MCP-client implementation and mark every write method unsupported.

### Mockups

**Recipe.** Mockups are generated with Magnific `images_generate`. The Magnific project is named "Effect UI references" and the library product is named "Effect-UI"; those names are kept only because the assets carry them.

```json
{
  "prompt": "<mockup request>, same UI style as @Effect-UI",
  "aspectRatio": "16:9",
  "folderReference": "458c73d3-5fd5-4c14-abfb-e10074e38ee0",
  "references": [
    { "type": "product", "identifier": "2487586" },
    { "type": "image", "identifier": "<creation id>" }
  ]
}
```

The product reference `2487586` is always first. Up to 12 references in total, so at most 11 images per call. `folderReference` is always passed. The one test generation (`If6gx81tvE`, 1k, 16:9, 50 credits) matched the stand-in look. Do not confuse it with the stand-in creation `If6gxZotvE`.

**Status.** The 10 reference images are T3 Code screenshots used as a stand-in. They show T3's look, not affectUI's. A mockup generated from them shows how a screen would look in T3's style. affectUI captures are pending the decision owner's go-ahead. Nobody captures or uploads anything until then. The Magnific connector was not authorised in the drafting session, so no mockup was generated for this document.

**Gaps in the stand-ins.** No screenshot shows a voice live-transcript surface, a settings page, or any connector screen. Pending approval exists only in the light theme. Mockups for those are designed from a prompt, not copied.

| Mockup                                           | References to use now (stand-in creation IDs)                              | affectUI captures needed later                                                                                                                           |
| ------------------------------------------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Multi-engine thread list                         | `tCiSj27mZJ`, `ksD26du16B`                                                 | Agent Inbox, App Shell                                                                                                                                   |
| Working thread with subagent work group          | `ksD26du16B`, `s7oWAmHl8e`, `If6gxZotvE`                                   | Agent Tree, Tool Call Card, Run Controls                                                                                                                 |
| Voice mode with live transcript and push-to-talk | `SytTnavUb8`, `ksD26du16B` (no transcript stand-in)                        | Voice Orb, Chat Composer                                                                                                                                 |
| Pending approval (dark)                          | `KLMZNXgkqp`, `CqGyUc7EEy` (both light), `ksD26du16B` for the dark palette | Approval Card, Approval Gates, Permission Request                                                                                                        |
| Diff / changed files                             | `gOI0zaeSXO`, `If6gxZotvE`, `8aNlrRFIrU`                                   | [REMOVED 2026-11-13: depended on T3 (T3's diff components staying) — diff / changed-files screen has no named affectUI component — needs a new decision] |
| Engine / provider picker                         | `SytTnavUb8`, `VXU5QyJMMU`                                                 | Model Picker                                                                                                                                             |
| Connector catalog                                | `ksD26du16B`, `tCiSj27mZJ` (no settings stand-in)                          | Integration Picker, a Settings screen                                                                                                                    |
| Connector connect and auth flow                  | `KLMZNXgkqp`, `CqGyUc7EEy`                                                 | Permission Request, Integration Settings                                                                                                                 |
| Connector account list, status and permissions   | `ksD26du16B`                                                               | Integration Settings, a Settings screen                                                                                                                  |
| Cluster bot status view                          | `ksD26du16B`, `tCiSj27mZJ`, `s7oWAmHl8e`                                   | Agent Crew, an Agent screen                                                                                                                              |

#### Decision 93: affectUI captures for Magnific (OPEN)

Why this is open: the stand-ins do not show the decided kit, capturing is blocked on a go-ahead, and capturing Pro components and uploading them to a third-party service is itself a licence question (see Decision 91).

|            | Option A: Capture first                                                                                                                                           | Option B: Stand-ins now, regenerate later                                                                                                                                            | Option C: Skip Magnific mockups                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | After the go-ahead, capture the named affectUI components, upload them as references, then generate every mockup                                                  | Generate the ten mockups from the T3 stand-ins now. Regenerate after captures are approved                                                                                           | Build the screens from affectUI components in a dev branch and review real screenshots                                                  |
| Trade-offs | Mockups show the decided look once. Nothing can start until the go-ahead and the Magnific authorisation. Uploading Pro component images needs the licence checked | Review of layout and content can start as soon as Magnific is authorised. The first set shows T3's look and may mislead on style. Credits are spent twice (about 50 per image at 1k) | No mockup step, no credits, no upload of Pro assets. Review happens later, on working code, and needs Decisions 90 and 91 settled first |
| Fails when | The go-ahead or the licence answer is slow                                                                                                                        | Reviewers approve a look that the build will not have                                                                                                                                | A layout problem is found only after the screen is built                                                                                |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to A, the mockup task waits for the go-ahead and gains a capture-and-upload step; to C, the mockup task is deleted and the review artefact becomes screenshots from the dev build.

### Smoke test: definition and pass criteria

The smoke test is one run on our servers.com cluster that proves the loop from image build to a spoken task. It maps to brief section 7 and to CUJ 1 to CUJ 5.

Weak points first.

1.  **The test proves less than it appears to if a pre-flight check fails.** If the nodes have no `/dev/kvm`, the test can still go green with the own-kernel rule turned off. That run proves the control loop and nothing about isolation. The evidence log must record which RuntimeClass the pod ran under.
2.  **Step 4 assumes push-to-talk submits a turn.** [REMOVED 2026-11-13: depended on T3 (T3 dictation / voice conversation internals) — needs a new decision] Step 4 passes only after the desktop part adds that path.
3.  [REMOVED 2026-11-13: depended on T3 (T3 server holding the speech vendor sockets; where the voice thread runs) — needs a new decision]
4.  [REMOVED 2026-11-13: depended on T3 (T3 runtime modes `full-access` / `approval-required`) — how the smoke `Agent` forces an approval in step 3 needs a new decision] (Decision 13).
5.  **The air-gapped default means the desktop cannot reach a bot at all.** `exposure` and `auth` are both off by default. The smoke `Agent` turns both on explicitly: one exposure route and one scoped API key (`spec.auth`, `apiKey` mode, the only mode). The key comes from a 1Password-synced Secret and travels as a bearer token over TLS. [REMOVED 2026-11-13: depended on T3 (T3 server TLS termination; mapping the API key onto a T3 session token with T3 scopes) — needs a new decision]

Excluded from the smoke test: `webhooks` and `ingress.cloudflareTunnel` (both stay `enabled: false`); the Prime Agent webhook shim, which is future implementation (see `.parts/12_webhooks.md`); the MCP gateway unless Decision 19 includes it; idle suspend (CUJ 6); snapshots; multi-cluster; anything on `main`.

Guardrails that apply to every step: work on branches only; never push or merge to `main` without Simon's explicit approval; no pull requests unless asked; any cluster change needs Simon's approval in Infra's chat; secrets are referred to by name only (1Password vault "Hedgehog Master Secrets") and no value is printed, logged or pasted into evidence; never read `/Users/edge/.t3/userdata/secrets`; never touch `~/.t3/userdata`; never run `op signin`; no AWS. The Mac Mini's reachability is intermittent, so a long headless run started from the Mini may drop; each step is written so it can be re-run from the last passed step.

| Step                      | What is done                                                                                                                                                                                                                                                                                                                                           | Pass criterion (observable)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Evidence captured                                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Build, publish, deploy | Buildkite builds the operator image and one bot image, signs them, pushes them to our internal Zot. An Argo CD `Application` that tracks the smoke branch and the `servers-com-smoke` overlay is synced by hand                                                                                                                                        | `kubectl get crd` lists `agents`, `providerprofiles` in `<api-group TBD>` [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision]. `kubectl -n agent-operator-system get deploy` shows `Available=True`. The operator pod's image reference is `<registry>/<repo>@sha256:...`, produced by the generic `image.registry` value. Argo CD shows `Synced` and `Healthy` with `targetRevision` equal to the branch                                      | Buildkite build URL and image digests; `kubectl` output saved to the run log; Argo CD application screenshot                                                                                                   |
| 2. One bot                | A `OnePasswordItem`, a `ProviderProfile` and one `Agent` are synced: `workload.mode: stateful`, a supplied `storage.storageClassName`, the engine from Decision 16, `sandbox.provider: kata`, egress `allowlist` with the model provider host only, `exposure` and `auth` (API key) turned on explicitly, `webhooks` and the tunnel left disabled      | StatefulSet `1/1`; PVC `Bound` on the named class; `kubectl get pod -o jsonpath='{.spec.runtimeClassName}'` prints the Kata class; `uname -r` in the pod differs from the node's kernel; `Agent` conditions `Ready`, `SandboxReady`, `EgressEnforced`, `ImageVerified` are `True`; the Secret made by the 1Password operator exists (names only are listed)                                                                                                                                                            | `kubectl get agent -o yaml` with status; pod describe; kernel versions of node and guest                                                                                                                       |
| 3. Desktop drives the bot | The desktop app on the Mini connects to that bot [REMOVED 2026-11-13: depended on T3 (T3 fork dev build adding the bot as a T3 remote environment) — needs a new decision] over the decided desktop-to-bot transport (Cloudflare Tunnel; Simon, 2026-11-13), authenticating with the scoped API key, and sends a task that needs a gated shell command | The desktop app shows the bot as connected. Streamed progress is shown. Subagents are shown if the engine spawns one [REMOVED 2026-11-13: depended on T3 (T3 environment row, timeline rows, work group and per-driver subagent mapping) — needs a new decision]. A pending approval with Decline and Approve appears and the turn stops. `Agent` shows `AwaitingApproval=True` if Decision 13 puts that signal in the operator. After a click on Approve the turn completes and the diff panel lists the changed file | Screenshots: connected bot, streamed progress, pending approval (dark theme), diff. `kubectl get agent` before and after approval                                                                              |
| 4. Voice                  | The user speaks the task with push-to-talk; later says "approve" while an approval is pending; the result is read back                                                                                                                                                                                                                                 | Live transcript shows while speaking. One turn is created whose text matches the utterance. After the spoken "approve" the approval row is still pending and the turn has not advanced. After a click on Approve the turn completes and text-to-speech plays the result                                                                                                                                                                                                                                                | Screen recording with audio; a record showing no approval response between the utterance and the click [REMOVED 2026-11-13: depended on T3 (T3 thread event `runtime-request.respond`) — needs a new decision] |

Negative checks. Each must fail in the way stated; a "pass" here is an observed refusal.

| Check                                                  | How                                                                                                                                                                    | Pass criterion                                                                                                                                              |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host not on the allowlist                              | From a shell in the bot, request a host that is not listed (for example `example.org`) through the proxy and directly                                                  | The proxy returns 403 for the proxied request; the direct connection times out or is refused; the proxy access log has a deny line with the bot's identity  |
| DNS to an outside resolver                             | From the bot, query a public resolver by IP                                                                                                                            | No answer; only the cluster DNS path is open                                                                                                                |
| Kubernetes API from the bot                            | From the bot, call the API server's service IP with the pod's token path                                                                                               | No token file is mounted, or the call returns 403 (per `identity`)                                                                                          |
| No inbound route while `exposure` is off               | Before `exposure` is turned on (or on a second `Agent` left at defaults), connect to the bot's port from another namespace and from the Mini                           | Connection refused or timed out; no Service, Gateway route or Ingress exists for the bot; the default-deny ingress policy is present                        |
| Request without the API key                            | With `exposure` and `auth` on, call an authenticated endpoint with no bearer token, with a wrong one, and with a key whose scope does not cover the action             | 401 or 403 each time; the WebSocket upgrade is refused [REMOVED 2026-11-13: depended on T3 (T3 unauthenticated descriptor endpoint) — needs a new decision] |
| Spoken "approve"                                       | Step 4                                                                                                                                                                 | Approval still pending                                                                                                                                      |
| Dictated or typed message while an approval is pending | Send a composer message while the row is pending                                                                                                                       | Behaviour matches the rule chosen in Decision 9; it is recorded, not assumed                                                                                |
| Model credential in the pod                            | Only when Decision 22 selects proxy injection: list the bot's environment, search the PVC and `/proc/*/environ` for the key's known prefix (the prefix, not the value) | No match. If Decision 22 selects the environment-variable path, this check is recorded as "not applicable" and the limitation is stated in the result       |
| Admission (CUJ 5)                                      | Apply an `Agent` with `runtimeClassName: gvisor`, and one with egress `allow-all`                                                                                      | Both rejected by the API server; the message names the field; no StatefulSet exists                                                                         |
| Unsigned image                                         | Apply an `Agent` whose image digest has no signature                                                                                                                   | `ImageVerified=False`, no pod started (mechanism per Decision 14)                                                                                           |
| Zot hostname scope                                     | Search the operator repository for the Zot hostname                                                                                                                    | Matches only under `deploy/internal/` and `.buildkite/`                                                                                                     |

### Pre-flight checks (run before anything is built on an assumption)

All checks are read-only. They are run by a person with cluster access, or by `hack/preflight.sh` after Simon approves cluster access in Infra's chat. The script only runs `get`, `describe` and `auth can-i`; it creates nothing. Checks that need a pod (2c, 3) are listed separately as "needs approval" because they create objects.

1.  **KVM on the nodes.** What: whether the servers.com nodes are dedicated servers (bare metal, KVM present) or cloud instances (KVM only with nested virtualization). How: node labels and instance type from `kubectl get nodes -o wide`; on a node, `ls -l /dev/kvm` and the `vmx` or `svm` CPU flag, plus loaded `vhost_vsock` and `vhost_net` modules (a person with node access runs this; the script cannot). Unblocks: `sandbox.provider: kata` and the KVM capability in the platform capability profile, with a `nodeSelector`. Fallback: if the nodes have no KVM, own-kernel isolation is not available on that node pool. The smoke test then either moves to nodes that have KVM (a dedicated server added to the cluster, with a node label), or runs with the own-kernel rule turned off through the platform capability profile (Decision 4) under a gVisor or runc class. The second path changes what the test proves: it proves the operator, egress, secrets and desktop loop, and it does not prove kernel isolation. The result must say so.
2.  **Kata RuntimeClass.** What: (a) whether a Kata RuntimeClass exists; (b) if not, whether kata-deploy can install one (containerd version, Kubernetes distribution, taints); (c) which VMM. How: `kubectl get runtimeclass -o yaml`; `kubectl get nodes -o jsonpath` for the container runtime version. Unblocks: the runtime class entry in the platform capability profile, including the VMM and the pod overhead figure read from the RuntimeClass. Fallback: install kata-deploy through its Helm chart with only one shim enabled (needs approval). `kata-fc` is not a default shim and needs a devmapper thin-pool on each node (`research_infra.md` item 1), so the smoke test uses a QEMU or Cloud Hypervisor class unless that pool already exists.
3.  **Storage class under Kata.** What: whether a PVC on the supplied class mounts and is writable in a Kata pod, and by which path (filesystem mode shared over virtio-fs, or block mode hot-plugged). How: `kubectl get storageclass -o yaml` (provisioner, `volumeBindingMode`); then, with approval, one throwaway Kata pod with a filesystem-mode PVC that writes and reads a file as the bot's UID with `fsGroup` set. Unblocks: listing the class as supported for that runtime class in the platform capability profile. Fallback: try another class; if none works, use a block-mode volume. Two Kata limits shape the pod regardless: `subPath` mounts are not supported, so the bot mounts the whole PVC at one path; and no per-driver compatibility list exists, so this stays unverified until the pod test runs.
4.  **Cilium.** What: version; whether `toFQDNs` works (L7 proxy enabled and DNS proxying); whether L7 HTTP policy and `CiliumEnvoyConfig` are enabled; kube-proxy replacement and `socketLB.hostNamespaceOnly`; tunnel mode and MTU. How: `kubectl -n kube-system get cm cilium-config -o yaml`, `kubectl get crd | grep cilium`. Unblocks: the CNI capabilities in the platform capability profile. Fallback: if FQDN policy is off, the allowlist is enforced only in the egress proxy and Cilium allows the bot to reach only the proxy and DNS; FQDN egress is disabled in the platform capability profile. Kata notes: with kube-proxy replacement, `socketLB.hostNamespaceOnly=true` is needed or service traffic from the guest fails; Kata copies the device MTU and ignores the route MTU, so under a tunnel the bot needs a lowered MTU (an init container that rewrites the route, or a lower cluster MTU). Changing either Cilium setting is a cluster change and needs approval.
5.  **VolumeSnapshot.** What: snapshot CRDs and at least one VolumeSnapshotClass for the storage driver. How: `kubectl get crd | grep snapshot.storage.k8s.io`, `kubectl get volumesnapshotclass`. Unblocks: `workspace` snapshot schedules. Fallback: volume snapshots are disabled in the platform capability profile; the smoke test does not need snapshots.
6.  **Gateway or Ingress.** What: an IngressClass [REMOVED 2026-11-13: unconfirmed Gateway API (CRDs and GatewayClass detection) — needs a new decision]. How: `kubectl get ingressclass`. Unblocks: `exposure` beyond a ClusterIP Service. Fallback: ClusterIP only. [REMOVED 2026-11-13: former Decision 15 path — the desktop-to-bot transport is decided as Cloudflare Tunnel]
7.  **1Password.** What: Connect server and operator pods healthy; `OnePasswordItem` CRD present; which namespaces the operator watches (`WATCH_NAMESPACE`); polling interval. How: `kubectl get pods,deploy` in their namespace, `kubectl get crd onepassworditems.onepassword.com`. No item content is read. Unblocks: the `OnePasswordItem` in the overlay. Fallback: Simon approves installing the chart, or the smoke test uses a Secret created by hand by Simon (name recorded, value never shown). Note: the operator's auto-restart is documented for Deployments only, so the agent-operator rolls the StatefulSet itself when the Secret changes.
8.  **Argo CD.** What: which AppProject the application can use; whether that project allows the source repository, a non-`main` revision, the three namespaces and cluster-scoped kinds (CRDs; RuntimeClass is not needed). How: `kubectl -n argocd get appproject -o yaml`. Unblocks: the `Application`. Fallback: a dedicated AppProject, added with approval. Also check how Argo CD reaches the Entire-hosted repository (repository credential by name), since there is no GitHub remote.
9.  **Zot.** What: reachable from nodes; a pull secret exists or can be created from 1Password; containerd trusts its CA (`/etc/containerd/certs.d/<host>/hosts.toml`). How: an existing pod that already pulls from Zot is proof; otherwise node access. Unblocks: step 1. Fallback: none inside the rules (no public registry); fix trust on the nodes with approval. If Kata pulls images inside the guest, the guest also needs the CA (unverified).
10. **Mac Mini to cluster.** What: the decided desktop-to-bot transport, Cloudflare Tunnel (Simon, 2026-11-13), is open from the Mini, and how often it drops. [REMOVED 2026-11-13: former Decision 15 paths (port-forward, Tailscale, Gateway API) and the check and fallback written for them — the check for the tunnel path needs a new decision] Unblocks: step 3.
11. [REMOVED 2026-11-13: depended on T3 (Node version and T3 server build for Linux check) — what the bot harness is needs a new decision]
12. **Engine CLI in a container and headless login.** What: the engine installs non-interactively, runs as a non-root UID with a read-only root filesystem and a writable home, and can authenticate without a browser. How: the same local container. Claude Code: an API key through the `ProviderProfile`, or a subscription login stored on the PVC. Hermes: `hermes acp` needs the `acp` extra and a writable `HERMES_HOME`. Unblocks: Decision 16. Fallback: the other engine.
13. **Kubernetes version.** What: 1.30 or later if Decision 10 uses ValidatingAdmissionPolicy. How: `kubectl version`. Fallback: the webhook option.

### Images and internal distribution

Three images are involved.

| Image            | Contents                                                                                                                                                                                                                                                             | Built by us?                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `agent-operator` | The controller binary on a distroless static base, non-root                                                                                                                                                                                                          | Yes                              |
| Bot image        | Debian or Ubuntu LTS slim base; `git`, `ca-certificates`, `tini`; one engine CLI; [REMOVED 2026-11-13: depended on T3 (Node at the fork's pinned version, T3 server built for Linux, entrypoint starting `t3 serve`) — what the bot harness is needs a new decision] | Yes                              |
| Egress proxy     | Upstream Envoy, referenced by digest. Not rebuilt. Cilium's own Envoy build has `credential_injector` compiled out, so the proxy is a separate upstream Envoy if Decision 22 selects injection                                                                       | No (mirrored into Zot by digest) |

Bot image layout. The whole PVC is mounted at `/home/agent` because Kata does not support `subPath`. `HOME=/home/agent`, engine state under the same home (`~/.claude` for Claude Code), the workspace checkout under `/home/agent/workspace`. The root filesystem is read-only; `/tmp` is an `emptyDir`. [REMOVED 2026-11-13: depended on T3 (`T3CODE_*` entrypoint variables, T3 home on the PVC, T3 descriptor endpoint in probes, T3 bind and private-network filter, `/etc/t3code` policy ConfigMap, T3 browser feature) — what the bot harness is needs a new decision]

#### Decision 70: One bot image per engine or one image with every engine (OPEN)

Why this is open: `rollout` pins harness and engine versions separately, which favours separate images; the brief ranks speed first, which favours building once.

|            | Option A: One image per engine on a shared base                                                                                                                                                                                                                    | Option B: One image with all engines                                                                                                        | Option C: Base image, engine installed onto the PVC at first start                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Mechanism  | `bot-base` holds the OS [REMOVED 2026-11-13: depended on T3 (Node and T3 server layer in the base image) — what the bot harness is needs a new decision]. `bot-claude-code`, `bot-hermes` and later others add one CLI each. `Agent.spec.engine` selects the image | One Dockerfile installs Claude Code, Hermes, OpenClaw and Prime Agent                                                                       | One image. An init step downloads the engine named in `spec.engine` into the PVC                                               |
| Trade-offs | Small attack surface per bot; engine and harness versions pinned and signed independently. One build per engine per harness change                                                                                                                                 | One build, one signature, one tag. Largest image; Python 3.14 and two Node ranges in one image; a flaw in an unused engine is still present | Fewest builds. The engine binary is not covered by the image signature, and the install needs egress to a vendor download host |
| Fails when | The engine count grows and build time matters                                                                                                                                                                                                                      | Two engines need conflicting runtimes, or a customer forbids unused binaries                                                                | Egress is `deny-all` at first start, which is the default; or provenance verification is required                              |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B merges the per-engine Dockerfiles into one and removes the engine-to-image map from `internal/render/`. Option C adds an init container, an allowlist entry per vendor download host and a checksum list.

Build and distribution.

- Buildkite builds the images. [REMOVED 2026-11-13: depended on T3 (the T3 fork's existing Buildkite pipeline rules) — needs a new decision] Image publishing lives in the operator repository's own pipeline, on branch builds, with the registry credential and the signing key supplied by name from Buildkite secrets.
- Tags are `<branch>-<short commit>`. Manifests never use tags; the build writes the digests to an artifact and the overlay pins `@sha256:` digests.
- Images are signed with cosign using a key pair. The private key is referenced by name only ("agent-operator cosign key" in the vault; the item name is to be confirmed). The public key is committed, so `image.verification` can be exercised in the smoke test.
- Images are pushed to our internal Zot on servers.com. Zot reports signature state and does not enforce it on pull, so enforcement stays with Decision 14.
- **Rule:** Zot hostnames appear only in `deploy/internal/` and `.buildkite/`. The Helm chart and CRD samples use `image.registry` with a neutral placeholder (`registry.example.com`). The smoke overlay sets the generic `image.registry` and `image.rewrite` values (and the platform capability profile's registry rewrite) to our Zot host exactly as a customer would set theirs to JFrog, Harbor, Docker Hub, ECR/GCR/ACR, Quay or any OCI registry. The operator has no Zot-specific code. A CI step greps for the hostname outside the two allowed directories and fails the build.
- Nothing is published to a public registry.

### Deployment through Argo CD

One Argo CD `Application` (or one entry in the existing app-of-apps, if the cluster uses that pattern; unverified) points at the smoke branch and at `deploy/internal/overlays/servers-com-smoke/`. It does not point at `main` until Simon approves. Sync policy is manual with no auto-prune and no self-heal, so nothing changes in the cluster without a person pressing Sync after approval in Infra's chat.

Namespaces: `agent-operator-system` (operator), `agent-egress` (egress proxy and the Secrets it reads), `agents-smoke` (the bot). Under the brief's rule that secrets live only in controller or gateway namespaces, the `OnePasswordItem` for the model credential is in `agent-egress` when Decision 22 selects proxy injection, and in `agents-smoke` only if the environment-variable path is selected.

Sync waves:

| Wave | Objects                                                                                                                     | Why this order                                        |
| ---- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 0    | Namespaces, the CRDs                                                                                                        | Kinds must exist before instances                     |
| 1    | [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision] | Admission rules need it                               |
| 2    | Operator: ServiceAccount, RBAC, Deployment, admission objects (Decision 10)                                                 | Controller before any `Agent`                         |
| 3    | Egress proxy Deployment, Service, its network policies                                                                      | The bot's only way out                                |
| 4    | `OnePasswordItem`, then `ProviderProfile`                                                                                   | The profile's `CredentialsAvailable` needs the Secret |
| 5    | `Agent`                                                                                                                     | Last                                                  |

Argo CD does not know when an `Agent` is healthy. The overlay documents a custom health check for `<api-group TBD>/Agent` to add to `argocd-cm` (a cluster change, needs approval): `Healthy` when `Ready=True` and `observedGeneration` equals `metadata.generation`; `Suspended` when `Suspended=True`; `Degraded` when `Degraded=True` or `BudgetExceeded=True`; otherwise `Progressing`. `AwaitingApproval=True` stays `Healthy` so a waiting bot does not page anyone. Without the check, Argo CD reports the `Agent` healthy as soon as it exists, and the smoke script reads conditions with `kubectl` instead.

Rollback:

1.  Sync the application to the previous revision. Image digests are in git, so this restores the previous images.
2.  To remove the bot: delete the `Agent`. The PVC is kept under `deletionPolicy: Retain`, and thread history survives.
3.  To remove the operator: delete the operator Deployment and RBAC. Existing StatefulSets keep running unmanaged.
4.  Removing the CRDs deletes every `Agent`, which starts finalizers that need a running operator. CRD removal is therefore a separate manual step, done last, never part of a sync with prune, and only after confirming no `Agent` remains.

### Enforcement scope for the smoke test

Critique first. The brief makes twenty-one field groups required in the schema. Building a controller path for every one before the first run delays the goal the brief ranks first: a working smoke test, speed over polish. The opposite shortcut is worse in a different way: a field that is accepted and silently ignored is a false control. A reader of the CR sees `budgets.maxCostUSD` and assumes a cap that does not exist. A second weak point is specific to this API: `resources`, `budgets`, `models` and `tenancy.owner` have no defaults and must be written by the user (see "API conventions and versioning"), so an unenforced group cannot always be left at a default.

#### Decision 6: Which decided field groups are enforced by a controller in the smoke test versus present in the schema only (OPEN)

Why this is open: full enforcement and an early smoke test cannot both be had, and the middle options differ in how honest the API is about what it ignores.

|            | Option A: Everything enforced first                                                                     | Option B: Named subset enforced; the rest reported and restricted                                                                                                                                                                                                                                                                                                                                                                   | Option C: Named subset enforced; the rest accepted silently                                   |
| ---------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Mechanism  | Every group in the table below has a controller path and a test before step 1 runs                      | The schema is complete. A named subset is enforced. For every other group the controller emits a warning event `FieldNotEnforced` and lists the group in the message of the `Degraded` condition (status stays `False`, reason `SchemaOnlyFields`). A schema-only group with a default is rejected at admission when set to a non-default value. A schema-only group with no default (`budgets`, `models`) is accepted and reported | Same subset. Unenforced groups are accepted with any value and listed in `docs/smoke-test.md` |
| Trade-offs | No false controls. The smoke test waits on the three largest items (budgets, fallback chain, retention) | The object states what is not enforced. Adds one reporting path and a per-group admission rule that is deleted as each group gains enforcement. A dedicated `status.notEnforced[]` list would be clearer but is not in the fixed status keys                                                                                                                                                                                        | Least work. The CR and the documentation can disagree, and the CR is what people read         |
| Fails when | Speed is the priority, which the brief says it is                                                       | A user needs a non-default value in a schema-only group during the smoke period                                                                                                                                                                                                                                                                                                                                                     | Someone relies on a cap or a retention period that nothing applies                            |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A adds the controller paths marked M and L below before the first run. Option C removes the event, the condition message and the admission rules.

The table lists every decided group and addition. It informs the choice; it does not make it. "Step" is the smoke step that needs enforcement. Cost: S is under a day, M is days, L depends on another open decision or a new component.

| Group                                         | Needed for smoke step                    | Enforcement cost                                                                                                                                                         | What is lost if it is schema-only                                                                                                       |
| --------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `engine`                                      | 2, 3                                     | S: selects image and entrypoint arguments                                                                                                                                | No bot. Cannot be schema-only                                                                                                           |
| `providerProfileRef`                          | 2                                        | M: profile lookup, readiness, credential path (Decision 22)                                                                                                              | No model access. Cannot be schema-only                                                                                                  |
| `storage`                                     | 2                                        | S: `volumeClaimTemplates`                                                                                                                                                | No state. Cannot be schema-only                                                                                                         |
| `sandbox`                                     | 2                                        | L: Kata rendering, deny-all policies, proxy wiring (Decisions 2, 8)                                                                                                      | The test proves nothing about isolation or egress                                                                                       |
| `runtimeClassName` (`sandbox.isolation`)      | 2                                        | S: one pod field plus the capability check                                                                                                                               | Shared kernel; CUJ 5 cannot be shown                                                                                                    |
| `resources`                                   | 2                                        | S: copied to the container; Kata sizes the VM from it                                                                                                                    | Guest gets the Kata default size; one bot can starve a node                                                                             |
| `scheduling`                                  | none (2 if only some nodes have KVM)     | S: copied to the pod                                                                                                                                                     | Pod may land on a node without KVM and never start                                                                                      |
| `securityContext`                             | 2                                        | S: copied; read-only root needs the `/tmp` volume                                                                                                                        | Bot runs as the image default user with a writable root                                                                                 |
| `identity`                                    | 2                                        | S: ServiceAccount with no token mounted; Role only if rules are given                                                                                                    | Default ServiceAccount token in the pod; the lateral-movement negative check fails                                                      |
| `image`                                       | 1, 2                                     | S for registry rewrite, pull secrets, digest; M to L for verification (Decision 14)                                                                                      | Without rewrite the Zot-through-generic-setting claim is untested; without verification unsigned images run                             |
| `lifecycle`                                   | none (CUJ 6 is post-smoke)               | M: needs an activity signal for idle [REMOVED 2026-11-13: depended on T3 (activity signal from the T3 server) — needs a new decision]; TTL and max runtime are timers    | Idle bots keep their VM memory; runaway tasks are not stopped                                                                           |
| `budgets`                                     | none                                     | L: needs a metering point (Decision 12)                                                                                                                                  | No spend cap. With speed ranked over cost, this is the costliest gap                                                                    |
| `models`                                      | none (primary model only)                | M: fallback and timeouts rendered into engine settings, per engine                                                                                                       | A provider outage stalls the bot                                                                                                        |
| `approvalPolicy`                              | 3, 4                                     | M: [REMOVED 2026-11-13: depended on T3 (forcing a non-`full-access` T3 runtime mode) — needs a new decision] (Decision 13)                                               | No approval is raised; steps 3 and 4 cannot pass                                                                                        |
| `exposure`                                    | 3 (off by default; turned on explicitly) | S for a ClusterIP Service plus an ingress allow rule; M for Gateway and TLS                                                                                              | Desktop cannot reach the bot [REMOVED 2026-11-13: former Decision 15 port-forward path — the transport is decided as Cloudflare Tunnel] |
| `auth` (scoped API key)                       | 3 (off by default; turned on explicitly) | M: key Secret from 1Password, expiry; rotation can wait; [REMOVED 2026-11-13: depended on T3 (mapping the key to a T3 credential with T3 scopes) — needs a new decision] | No client can authenticate [REMOVED 2026-11-13: depended on T3 (fallback to T3's default grant of every scope) — needs a new decision]  |
| Network posture (air-gapped, both directions) | 2, 3                                     | M: default-deny ingress and egress policies rendered for every bot; part of the `sandbox` work                                                                           | The negative checks fail; the bot is reachable from any pod and can reach anything                                                      |
| `webhooks`                                    | none (stays `enabled: false`)            | L: route per webhook, signature check, rate limit, engine-specific rendering                                                                                             | No inbound events. Under Option B, `enabled: true` is rejected until built                                                              |
| `ingress.cloudflareTunnel`                    | none (stays `enabled: false`)            | L: cloudflared workload, credentials, route mapping; depends on `webhooks`                                                                                               | No external webhook path. Under Option B, `enabled: true` is rejected until built                                                       |
| `workspace`                                   | 3 (repository and branch)                | S for clone at first start; M for snapshot schedule                                                                                                                      | No repository to work on; no backups                                                                                                    |
| `dataRetention`                               | none                                     | M: three stores, each with its own pruner                                                                                                                                | The PVC grows until full; transcripts are kept forever                                                                                  |
| `probes`                                      | 2                                        | S: [REMOVED 2026-11-13: depended on T3 (HTTP probe on the T3 descriptor endpoint) — needs a new decision]                                                                | A wedged server is not restarted; `Ready` is a guess                                                                                    |
| `rollout`                                     | none                                     | S for update strategy and PDB; M for version pinning checks                                                                                                              | Image change restarts the bot mid-turn with no guard                                                                                    |
| Status conditions                             | 2, 3                                     | S for `Ready`, `Progressing`, `Degraded`, `SandboxReady`, `EgressEnforced`, `ImageVerified`, `Suspended`; M for `AwaitingApproval`; L for `BudgetExceeded`               | Argo CD and the cluster view show nothing useful                                                                                        |
| `tenancy`                                     | none                                     | S: labels copied to children                                                                                                                                             | No cost attribution                                                                                                                     |

### Engine for the smoke test

#### Decision 16: Engine for the smoke test: Claude Code or Hermes (OPEN)

Why this is open: the brief allows either. [REMOVED 2026-11-13: depended on T3 (comparison resting on the existing T3 Claude driver) — needs a new decision]

|            | Option A: Claude Code                                                                                                                                                                                                                                                                                      | Option B: Hermes                                                                                                                                                                                                                                                                                                                                   | Option C: Both, in sequence                                                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The bot image carries the `claude` CLI. [REMOVED 2026-11-13: depended on T3 (existing T3 Claude driver and its approval and subagent rows) — needs a new decision] Credential: an API key through the `ProviderProfile` (Decision 22), or a subscription login stored on the PVC                           | The bot image carries `hermes`. [REMOVED 2026-11-13: depended on T3 (T3 starting `hermes acp` through its generic ACP driver or a flavor package) — needs a new decision] The operator renders `config.yaml` with approvals set to manual                                                                                                          | Claude Code passes all four steps first. A second `Agent` with Hermes then repeats steps 2 and 3                                                                                 |
| Trade-offs | [REMOVED 2026-11-13: depended on T3 (no new adapter and subagent work group through the existing T3 Claude driver) — needs a new decision] Does not test YAML rendering. A subscription login on the PVC is a long-lived credential in the guest, which conflicts with "never in the guest when avoidable" | Tests config rendering end to end. [REMOVED 2026-11-13: depended on T3 (T3 generic ACP driver baseline and flavor packages) — needs a new decision] Hermes writes "always allow" choices back into `config.yaml`, so a rendered file is a seed, not the truth. Needs Python 3.14 in the image; its own image expects a process supervisor as PID 1 | Proves both. Two images, two allowlists, roughly twice the debugging [REMOVED 2026-11-13: depended on T3 (dependency on ACP flavor packages in the fork) — needs a new decision] |
| Fails when | The API key path is blocked by Decision 22 and no headless login works                                                                                                                                                                                                                                     | Hermes ACP behaves differently from the documentation [REMOVED 2026-11-13: depended on T3 (dependency on ACP flavor packages in the fork) — needs a new decision]                                                                                                                                                                                  | Time runs out after the first engine; the test is then Option A in practice                                                                                                      |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B replaces `Dockerfile.claude-code` with `Dockerfile.hermes` as the first image and puts the Hermes config renderer on the critical path [REMOVED 2026-11-13: depended on T3 (ACP flavor package work in the fork) — needs a new decision]. Option C adds the second image and a second `Agent` manifest to the overlay.

### Coding engine and process for the implementation phase

From brief sections 0 and 4:

- **Primary engine:** Claude Code with Fable 5.2 (`claude-fable-5-2`), run through the Claude CLI on the Mac Mini. Effort: medium.
- **Parallelism:** liberal use of subagents and dynamic workflows across research, implementation, review and testing. [REMOVED 2026-11-13: depended on T3 (the T3 fork's rule on subagents and dev servers) — needs a new decision]
- **Fallback:** Cursor agents, when Claude is blocked or rate-limited, or for parallel overflow.
- **Process:** EGM plan, review, resolve, implement. Every decision point returns to Simon. Approval comes from Simon by voice or chat only. Nothing auto-approves, and no agent message counts as approval.
- **Guardrails:** as listed at the top of this part. Agents work on branches, do not push or merge to `main`, open no pull requests unless asked, and make no cluster change without approval in Infra's chat.

Risks. Speed over cost, plus liberal subagents, plus a fallback that spends a fixed remaining credit, can exhaust the Cursor credit in one long overflow session. This draft does not invent a cap. Question for Simon: what is the ceiling on Cursor spend (an amount, or a share of the remaining credit) at which fallback stops and work waits for Claude, and who checks it? A second risk: the Mini's reachability is intermittent, so a long headless run can lose its controlling session; implementation work is split into steps that commit to a branch often so a dropped run loses little.

#### Decision 17: What "ultra code" mode maps to in Claude Code settings (OPEN)

Why this is open: the brief records the term as stated and unverified. The research found a real feature with that name and three ways to turn it on, which differ in effort level and in when they apply.

What was found (`research_engines.md` item 5, from the vendor documentation): `ultracode` is not an effort level. It is a Claude Code setting that makes Claude orchestrate dynamic workflows (script-driven multi-agent runs) for substantive tasks. It needs v2.1.203 or later; the brief says the Mini has 2.1.32x, which should satisfy that (exact version unverified). It is disabled by the `disableWorkflows` setting. In `-p` and SDK runs the `Workflow` tool call goes through normal permission evaluation.

|                 | Option A: `--effort ultracode` (or SDK `effortLevel: "ultracode"`)                               | Option B: The `"ultracode": true` setting with effort left at medium                                                                                                          | Option C: The `ultracode` keyword per task                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism       | One flag per session. Turns workflow orchestration on and also sets effort to `xhigh`            | Set in `settings.json` or with `/effort ultracode` in a session; `effortLevel: medium` set alongside                                                                          | The word `ultracode` in a prompt opts that one task into a workflow                                                                               |
| What it changes | Every substantive task may become a multi-agent workflow, at the second-highest reasoning effort | Workflow orchestration on for every session that reads the settings file; reasoning effort stays medium. Whether an explicit medium holds alongside the setting is unverified | Only the tasks where a person types the word. Does not trigger from `-p` prompts or SDK prompts, so agent-launched and headless runs never use it |
| Cost            | Highest token use: more agents and more reasoning per agent. Contradicts "Effort: medium"        | More agents at medium effort. A settings-file change affects every Claude Code session on the Mini, not only this project, unless set at project level                        | Lowest. Easy to forget; useless for the headless and subagent-driven work this project relies on                                                  |
| Fails when      | Rate limits are hit sooner, pushing work to the Cursor fallback                                  | The combination resolves to `xhigh` after all                                                                                                                                 | Most work is launched by agents, which is the plan                                                                                                |

The tension, stated plainly: "ultra code" and "Effort: medium" agree only under Option B or C. Under Option A one of the two instructions is overridden. To confirm against the installed version before choosing: run `claude --version`, and check `/effort` in a session for the listed values.

Drafting baseline: Option B, set at project level. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A is a flag on the launch command. Option C removes the setting and relies on typed prompts.

## Alternatives Considered

The brief has no "Alternatives Weighed" section. The entries below are reconstructed from decisions recorded in `concepts_brief.md` and from the verdicts in the survey. Each "Rejected by author" line restates a decision Simon already made; Simon should confirm that each reason is the one he had in mind (Decision 21). Choices that are still open are not here. They are in "Open Decision Points for Simon" with their options.

### Alternative A: Build a new desktop shell

[REMOVED 2026-11-13: depended on T3 (rejection of a new shell in favour of the T3 fork is reversed: the desktop app is a brand-new app unrelated to T3) — needs a new decision]

### Alternative B: Ephemeral task pods as the default workload

- **Pros**: No idle cost. Clean state per task. Natural fit for hosted sandbox APIs that bill per second.
- **Cons**: Bots lose their workspace, memory and session history between tasks unless a separate state store is built. Hermes, OpenClaw and Prime Agent all keep state on disk. Long conversations with pending approvals need a process that stays up.
- **Reason for Rejection**: Rejected by author: bots are stateful, so StatefulSets with a PVC per bot are the default; ephemeral pods are a later toggle and not a current target (brief, section 6).

### Alternative C: Shared-kernel or userspace-kernel isolation as the default (runc, gVisor, Daytona container class, OpenSandbox Docker mode)

- **Pros**: Runs on any node, with no `/dev/kvm` and no nested virtualization. Lower memory overhead per bot. Faster start.
- **Cons**: A kernel bug in the host is reachable from the agent's code. gVisor intercepts system calls in user space, which is a software boundary, and some system calls are incomplete. gVisor also cannot run OpenSandbox's egress sidecar because it has no iptables NAT table.
- **Reason for Rejection**: Rejected by author: kernel isolation is a hard constraint, so the default must give each bot its own guest kernel (survey, "Default-deny policy" rule 1). gVisor stays available as a `runtimeClassName` value only where the platform profile turns the own-kernel requirement off (see Decision 4).

### Alternative D: Open egress by default, with an optional denylist

- **Pros**: Engines work out of the box. Package installs and web fetches need no allowlist maintenance.
- **Cons**: A prompt-injected agent can send workspace contents or credentials to any host. Several hosted providers default to this and the survey flags it as the main reason they need wrapping.
- **Reason for Rejection**: Rejected by author: network isolation is a hard constraint; every provider starts at deny-all with an explicit allowlist, and `allow-all` fails admission (brief, section 6; survey, rule 2).

### Alternative E: Put tool credentials in the bot's environment or mounted Secrets

- **Pros**: Simplest to implement. Every engine reads environment variables. No proxy and no TLS interception.
- **Cons**: Any code the agent runs can read and send the credential. Rotation requires a pod restart. A workspace snapshot can capture the value.
- **Reason for Rejection**: Rejected by author: tool credentials are injected at the egress proxy and never placed in the guest when avoidable; Secrets are readable only by the controller and gateway namespace and are never mounted into Kata pods (brief, section 6).

### Alternative F: External Secrets Operator with the 1Password Connect provider

- **Pros**: One operator for many secret backends. Widely used.
- **Cons**: The survey records the External Secrets Operator's Connect provider as deprecated.
- **Reason for Rejection**: Rejected by author: use 1Password Connect with the official 1Password Kubernetes Operator (survey, "In scope" item 3).

### Alternative G: 1Password service accounts as the primary secret path

- **Pros**: No Connect server to run in the cluster.
- **Cons**: Account-wide daily request caps (1,000 on Individual, 5,000 on Teams, 50,000 on Business per the survey) and service accounts cannot be edited after creation.
- **Reason for Rejection**: Rejected by author: Connect in-cluster is primary; service accounts are a fallback only (survey, "In scope" item 3).

### Alternative H: Bitwarden Secrets Manager as the primary secrets backend

- **Pros**: Official operator exists (`sm-operator`). Lower cost per user.
- **Cons**: No automatic token rotation; a revoked token can keep working for up to an hour in an authenticated session; the operator does not restart workloads on change; the operator's licence text reads as non-production and needs a legal check; rate limits are undocumented.
- **Reason for Rejection**: Rejected by author: stay on 1Password Connect plus the official operator; Bitwarden remains an in-scope alternative backend, not the primary (survey, "Bitwarden Secrets Manager" verdict).

### Alternative I: Make our Zot registry the default or a requirement in the CRD

- **Pros**: One tested path. Zot is already deployed on our clusters and stores signatures.
- **Cons**: Customers run JFrog Artifactory or JCR, Docker Hub, Harbor, ECR, GCR, ACR, Quay or another OCI registry. A Zot default would force a registry choice on them or leak an internal hostname into a customer-facing API.
- **Reason for Rejection**: Rejected by author: the customer-facing CRD exposes a generic, customer-configured registry and provenance setting; Zot is internal distribution only (brief, section 5).

### Alternative J: AWS-hosted isolation (Nitro Sandboxes on EKS, Lambda MicroVMs)

- **Pros**: Hardware isolation with one RuntimeClass line (Nitro) or a managed API with suspend and resume (Lambda MicroVMs). No extra charge for Nitro.
- **Cons**: Not portable off AWS. Nitro excludes `.metal` instance types and needs Kubernetes 1.36 or later. Lambda MicroVMs cap total runtime at eight hours.
- **Reason for Rejection**: Rejected by author: Hedgehog uses no AWS (brief, section 0 item 6 and section 8). These are not provider values in the CRD.

### Alternative K: firecracker-containerd or Runloop as backends

- **Pros**: firecracker-containerd gave a direct containerd path to Firecracker. Runloop was a hosted coding-agent sandbox.
- **Cons**: The firecracker-containerd repository is archived. Runloop is shutting down; transition support ends 13 Nov 2026.
- **Reason for Rejection**: Rejected by author: both are recorded as "do not use" (survey, "Dropped").

### Alternative L: Self-hosted Claude managed agents as an engine now

- **Pros**: A vendor-supported long-lived agent runtime for the primary model.
- **Cons**: Private beta with no stable API to target.
- **Reason for Rejection**: Rejected by author: deferred to V2 until a public or stable API ships (brief, section 6; survey, roadmap).

### Alternative M: Let voice approve actions

- **Pros**: Fully hands-free operation.
- **Cons**: Speech recognition mishears. A recording, another person in the room, or text-to-speech output picked up by the microphone could trigger an approval. The approval gate is the enforcement point for shell, push, deploy and spend.
- **Reason for Rejection**: Rejected by author: voice never auto-approves; an approval is always an explicit user action surfaced as a pending approval row (brief, section 2).

### Alternative N: Use OpenSandbox or agent-sandbox as a replacement for `runtimeClassName`

- **Pros**: One API for lifecycle, pause, snapshots and warm pools.
- **Cons**: Neither isolates by itself. A Sandbox pod on the default runtime shares the host kernel. OpenSandbox is own-kernel only when pinned to Kata or its Firecracker path.
- **Reason for Rejection**: Rejected by author: OpenSandbox plugs in as a lifecycle-API sandbox provider on top of Kata or kata-fc, not as a new RuntimeClass; isolation always comes from the runtime class (survey, "OpenSandbox in depth").

### Alternative O: Embed a connector provider's own UI (OpenConnector or Nango connect, auth or catalog widgets)

- **Pros**: Ready-made and polished. The provider maintains the connector list, the auth flows and the edge cases.
- **Cons**: A second visual language inside the app. The provider's widget decides what the user sees and when it changes. Ties the desktop app to one connector backend.
- **Reason for Rejection**: Rejected by author: never use a connector provider's own UI; every connector surface is built from affectUI components and talks to the provider headlessly through its API, SDK or MCP (brief, section 3).

### Alternative P: OAuth, OIDC, device-code or browser login for reaching bots

- **Pros**: Per-user identity, group-based access, single sign-on, no long-lived key to rotate.
- **Cons**: Needs an identity provider and a browser flow for headless agents. [REMOVED 2026-11-13: depended on T3 (T3 server login capabilities) — needs a new decision] More moving parts before the first smoke test.
- **Reason for Rejection**: Rejected by author for this scope: `spec.auth` is a scoped API key only, sent as a bearer token over TLS; OAuth and OIDC are roadmap items (brief, section 6a).

### Alternative Q: Open network by default with opt-in restriction

- **Pros**: A new bot works without writing an allowlist or enabling exposure.
- **Cons**: Every bot is reachable and can reach anything until someone restricts it. The safe state depends on remembering to configure it.
- **Reason for Rejection**: Rejected by author: bots are air-gapped by default, with default-deny policy in both directions and exposure off; every opening is explicit (brief, section 6a).

### Alternative R: Open inbound ports for external webhook senders

- **Pros**: No dependency on a tunnel provider. Standard Ingress or LoadBalancer.
- **Cons**: A public listener on a cluster that is otherwise closed. Needs public IPs, firewall rules and DDoS handling.
- **Reason for Rejection**: Rejected by author as the only external path: `spec.ingress.cloudflareTunnel` is offered as an opt-in because a tunnel opens no inbound ports and routes only the enabled webhook paths; an Ingress or Gateway route per webhook remains available for in-network senders (brief, section 6a).

---

## Non-Functional Requirements

### Security and privacy

| Threat                                      | Control                                                                                                                                                                                                                      | Where enforced                                                                                                                                                                                                        | Residual risk                                                                                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prompt injection leads to data exfiltration | Egress `deny-all` plus a host allowlist; no direct route out; DNS only through the cluster resolver                                                                                                                          | Cilium policy (bot may reach only proxy and DNS) and the egress proxy's allowlist                                                                                                                                     | Exfiltration to an allowlisted host, including inside prompts sent to the model provider. Allow-by-IP rules over-allow on shared CDN addresses                  |
| Credential theft from the guest             | Model and tool credentials injected at the proxy; the Secret lives in `agent-egress`, not the bot's namespace                                                                                                                | Egress proxy; namespace RBAC                                                                                                                                                                                          | If Decision 22 selects the environment-variable path, or a subscription login is stored on the PVC, the credential is in the guest and a compromised bot has it |
| Container or kernel escape                  | Own guest kernel per bot (Kata); non-root, no capabilities, seccomp, read-only root                                                                                                                                          | RuntimeClass; `securityContext`; the platform capability profile's own-kernel requirement [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision] | Hypervisor and Kata flaws (4.3.0 fixed a guest-to-host escape in one VMM). None of this holds if the own-kernel rule is off                                     |
| Lateral movement to the Kubernetes API      | ServiceAccount per bot with no token mounted and no Role by default; API server not on the allowlist                                                                                                                         | `identity` rendering; Cilium policy                                                                                                                                                                                   | A user who grants a Role through `identity` widens this deliberately                                                                                            |
| Malicious or unverified image               | Digest pinning, `allowedRegistries`, signature verification                                                                                                                                                                  | Operator or cluster policy engine (Decision 14)                                                                                                                                                                       | Zot reports signatures and does not block pulls; if verification is schema-only (Decision 6), unsigned images run                                               |
| Voice-triggered action                      | Voice code has no approval path; rules for the three indirect paths                                                                                                                                                          | [REMOVED 2026-11-13: depended on T3 (T3 server and client as enforcement point; T3 runtime modes) — needs a new decision] (Decision 9); `approvalPolicy` (Decision 13)                                                | A spoken task in a thread that is allowed to run ungated still runs ungated                                                                                     |
| Over-broad desktop API key                  | `spec.auth` is a scoped API key with allowed scopes per bot and per action, expiry and rotation. [REMOVED 2026-11-13: depended on T3 (mapping the key to T3 scopes; T3 default grant of every scope) — needs a new decision] | `spec.auth` rendering in the operator; [REMOVED 2026-11-13: depended on T3 (per-RPC scope checks in the T3 server; T3 session issuer) — needs a new decision]                                                         | [REMOVED 2026-11-13: depended on T3 (T3 scope name) — needs a new decision] A key is a bearer secret: whoever holds it is the user                              |
| Unwanted inbound access                     | Air-gapped default: default-deny ingress; `exposure`, `webhooks` and the tunnel are off unless set                                                                                                                           | NetworkPolicy and Cilium policy rendered by the operator                                                                                                                                                              | [REMOVED 2026-11-13: depended on T3 (T3 server bind and source-filter behaviour) — needs a new decision]                                                        |
| Transcripts contain secrets                 | Transcripts stay on the bot's PVC; clients read them over the authenticated connection; `dataRetention` bounds their age                                                                                                     | PVC; [REMOVED 2026-11-13: depended on T3 (T3 auth) — needs a new decision]                                                                                                                                            | Anyone with PVC or snapshot access reads them. No redaction is applied                                                                                          |
| The API key Secret                          | Synced from 1Password into one namespace; expiry and rotation per `spec.auth`; never in a ConfigMap, log line or CR                                                                                                          | Operator (`spec.auth`); namespace RBAC                                                                                                                                                                                | Whoever can read that Secret can drive the bot until the key expires                                                                                            |
| DLP false negatives                         | DLP is a second layer after the allowlist, never the only control                                                                                                                                                            | Egress proxy external processor (Decision 8)                                                                                                                                                                          | Encoded or split secrets pass. Without TLS interception the proxy sees host names only, so there is no body inspection at all                                   |

Data handling. [REMOVED 2026-11-13: depended on T3 (T3 SQLite database, event log, projections and log files under the T3 home on the PVC) — needs a new decision] Engine transcripts and memory are in the engine's own directory (`~/.claude/projects` for Claude Code). Audit records outside the bot are Kubernetes events, operator logs and proxy access logs. `dataRetention` names three classes (transcripts, memory, audit logs) and each needs its own pruner: [REMOVED 2026-11-13: depended on T3 (thread deletion or archiving in T3) — needs a new decision], file age for logs and engine transcripts, and the cluster's log retention for proxy and operator logs. Under the Decision 6 baseline `dataRetention` is schema-only in the smoke test, so nothing is pruned and the PVC size is the only bound.

### Performance and cost

- **Kata overhead.** Each bot is a VM. The RuntimeClass declares pod overhead; the chart's example figures are 160Mi and 250m CPU, and the real defaults are unverified until read from the installed RuntimeClass. Start time is unverified; pre-flight check 3 measures it.
- [REMOVED 2026-11-13: depended on T3 (T3 server footprint per bot) — needs a new decision]
- **Idle suspend to zero.** A suspended bot costs only its PVC. Resume cost is one VM start plus [REMOVED 2026-11-13: depended on T3 (T3 server start) — needs a new decision]. Not enforced in the smoke test under the Decision 6 baseline.
- **PVC size.** It holds [REMOVED 2026-11-13: depended on T3 (T3 home on the PVC) — needs a new decision], the engine home and every checkout. The smoke `Agent` sets `storage.size` explicitly; the figure is chosen from the repository size, and growth is allowed (the field may only increase).
- **Proxy latency.** An explicit proxy adds one hop. TLS interception adds a second handshake and per-destination certificates; streaming responses must not be buffered, so body inspection runs in streamed mode. Added latency is unverified and is measured as time to first token with and without the proxy.
- **Budgets.** Token and cost caps matter more than usual because speed is ranked over cost. Their enforcement point is Decision 12; until then the only spend control is the provider-side limit on the key.
- **Desktop UI.** [REMOVED 2026-11-13: depended on T3 (the fork's AGENTS.md performance rules) — needs a new decision] The voice transcript keeps partial transcripts as transient client state: partials are not persisted as events and not broadcast to other clients, and only the committed utterance becomes a turn. The screens are built from affectUI components (see `.parts/31_affectui_connectors.md`); its Voice Orb is a motion effect [REMOVED 2026-11-13: depended on T3 (T3's no-continuous-repaint rule applied to the Voice Orb) — needs a new decision]. The cluster view derives bot state from data the client already has [REMOVED 2026-11-13: depended on T3 (T3 environment connection phase and thread state) — needs a new decision] and from one low-frequency status read; it does not stream pod metrics, and it uses a plain list with no polling faster than the status changes.

### Reliability

- **One replica per bot, by design.** A bot is one process with one volume. There is no failover.
- **Restart interrupts the running turn.** [REMOVED 2026-11-13: depended on T3 (T3 retiring effects of a lost provider process) — needs a new decision] After a restart the thread history is intact and the user re-sends or continues.
- **PodDisruptionBudget.** With one replica, `maxUnavailable: 0` blocks node drains until someone suspends the bot; `maxUnavailable: 1` protects nothing. `rollout` exposes the choice; the smoke test sets no budget.
- **Operator.** One replica. Leader election is on by default in the API conventions and costs nothing with one replica. While the operator is down, bots keep running and no spec change is applied.
- **Egress proxy.** One replica in the smoke test. If it is down, every bot loses outbound access; this fails closed.
- **Mac Mini reachability.** The bot does not need a client. [REMOVED 2026-11-13: depended on T3 (T3 server-owned orchestration and projections as the mechanism) — needs a new decision] A turn keeps running when the Mini disconnects, and a pending approval persists until a client answers it. The client reconnects and reads current state.

### Rollout and rollback

- Branch overlay and manual sync, as in "Deployment through Argo CD". There are no feature flags in the operator; a capability is on when its field is set and the platform capability profile allows it.
- The CRDs are `v1alpha1` with no stability promise. Objects may need to be recreated on a breaking change until `v1beta1`.
- Operator rollback is a sync to the previous revision. CRD removal is separate and manual.
- Desktop rollback: [REMOVED 2026-11-13: depended on T3 (T3 provider instances off by default; T3 voice settings migration with the existing ElevenLabs key) — needs a new decision] Development and the smoke run use dev state only, never `~/.t3/userdata`.

---

### Additional Resources

- `./concepts_brief.md`: the brainstorm output this draft is built on (decisions of 13 Nov 2026).
- `./agent_operator_survey_page.tsx.txt`: the sandbox provider, isolation, egress and secrets survey. AWS rows are out of scope.
- `./effect_ui_references_manifest.md`: Magnific reference asset IDs for the mockups. The Magnific project is named "Effect UI references"; [REMOVED 2026-11-13: depended on T3 (reference images are T3 Code screenshots standing in for affectUI) — needs a new decision]
- affectUI: https://www.affectui.com/ (the UI kit the desktop app's new screens are built from).
- [REMOVED 2026-11-13: depended on T3 (T3 fork documents as constraints on the desktop work) — needs a new decision]
- Upstream projects named in the plan: Kata Containers, kubernetes-sigs/agent-sandbox, Cilium, Envoy, ToolHive, OpenConnector (`oomol-lab/open-connector`), 1Password Connect and the 1Password Kubernetes Operator, Bitwarden Secrets Manager operator, E2B, OpenSandbox, Agent Client Protocol, Hermes agent, OpenClaw, Prime Agent, Claude Code, Cursor agent CLI.
- Systems compared for the CRD parameter set: kagent, Coder, Kubeflow Notebooks, Daytona, E2B, OpenHands, LangGraph Platform, Argo (Workflows, Rollouts, CD), agent-sandbox, and common operator conventions (prometheus-operator, CloudNativePG, Strimzi and others).

Research for this draft was done on 13 Nov 2026 from public documentation. Version numbers and field names taken from that research are marked "unverified" in the text where a primary source could not be read.

### Future Improvements

- **Prime Agent webhook shim**: specified in full under "Prime Agent webhook gap (FUTURE IMPLEMENTATION, out of smoke-test scope)". Prime Agent has no HTTP server, so inbound webhooks need a receiver beside the pod.
- **OAuth, OIDC, device-code and browser-login authentication for bots**: deferred. Authentication is a scoped API key only.
- **Cloudflare Access or OIDC on tunnel routes**: deferred. Tunnel webhook routes use an API key header only.
- **affectUI captures for Magnific**: the ten reference images are [REMOVED 2026-11-13: depended on T3 (T3 Code screenshots as the stand-in) — needs a new decision] a stand-in until Simon approves capturing affectUI components (Decision 93).
- **Ephemeral task-based bots**: `workload.mode: ephemeral`, decided as a later toggle.
- **More sandbox providers**: OpenSandbox Fast Sandbox, Daytona VM class, Prime sandboxes, Edera, behind the same provider interface.
- **Self-hosted Claude managed agents**: an engine type once a stable API exists (V2).
- **Cursor Agent as an in-cluster engine**: in-pod CLI or the Cloud Agents API, under research.
- **Multi-cluster**: `clusterRef` is reserved in the schema; a hub-and-spoke controller is not designed here.
- **Operator high availability**: more than one replica with leader election, and a replicated egress proxy.
- **`v1beta1` and a conversion webhook**: once field names have survived the smoke test and one round of use.
- **Warm pools and faster resume**: pre-started pods or VM snapshots for bots that are suspended often.
- **A remote transport for ACP**: the protocol defines only stdio today; an HTTP or WebSocket transport is an active upstream proposal and would change the trade-offs in Decision 1.
- **Bitwarden Secrets Manager as a tested backend**: the Secret-reference convention already allows it; it has not been exercised.

---

## Detailed Implementation Plan

Nothing in this section has been implemented. This is the list of files to create, modify or delete once the open decisions are settled.

The list is written against the drafting baselines named in the decision blocks. If Simon chooses a different option for a decision, the files tied to that decision change as that block's "Cost of switching" line describes. Files that depend on a baseline say which decision they depend on.

Two source trees are involved:

- **`agent-operator/`**: the operator repository. Its location is Decision 11; paths are written relative to its root.
- [REMOVED 2026-11-13: depended on T3 (the T3 Code fork as the desktop app source tree) — the desktop app is a brand-new app; its repository and file list need a new decision]

Files marked "(generated)" are produced by a tool (`controller-gen`, `make manifests`) and are listed so that reviewers expect them in the diff.

### Target Files to Create/Modify

### Agent CRD: API types, defaults, validation, samples

Written against the drafting baselines of Decision 5 (Option A), Decision 14 (Option A), Decision 20 (Option A), Decision 30 (Option B) and Decision 31 (Option A). Controllers and renderers are listed by the operator part.

#### `agent-operator/api/v1alpha1/agent_types.go` (Create)

- **Type / Scope**: Go API types; `Agent`, `AgentList`, `AgentSpec` root.
- **Proposed Changes**: Declares the `Agent` kind (namespaced, `status` subresource, printer columns) and the top-level `AgentSpec` with every key fixed in the writer brief. Holds the small groups directly: `engine`, the `ProviderProfile` reference, [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`platformProfileRef` field) — how the capability profile is represented needs a new decision], `workload`, `storage`, `resources`, `scheduling`, `securityContext`, `identity`, `probes`, `rollout`, `tenancy`. Embeds corev1 types where the field is a pass-through (`ResourceList`, `Affinity`, `Toleration`, `Probe`). The common-pattern fields and `AgentStatus` are added to this package by the other CRD part.

#### `agent-operator/api/v1alpha1/agent_sandbox_types.go` (Create)

- **Type / Scope**: Go API types; `SandboxSpec`, `IsolationSpec`, `SandboxNetworkSpec`, `EgressSpec`.
- **Proposed Changes**: The `sandbox` group: provider enum (`kata`, `opensandbox`, `e2b`), `requireOwnKernel`, `isolation.runtimeClassName`, `isolation.vmm`, the egress block and `credentialsRef`. The egress mode enum has two values only, so `allow-all` fails schema validation. Reserved provider names are recorded in a comment and are not enum values.

#### `agent-operator/api/v1alpha1/agent_image_types.go` (Create)

- **Type / Scope**: Go API types; `ImageSpec`, `ImageRewriteRule`, `ImageVerificationSpec` and its cosign, notation and SLSA sub-types.
- **Proposed Changes**: The generic registry and provenance block. Field documentation uses `registry.example.com` only. Separate file because the verification sub-types are large and are reused by the operator's own image settings in the Helm chart values schema.

#### `agent-operator/api/v1alpha1/agent_policy_types.go` (Create)

- **Type / Scope**: Go API types; `LifecycleSpec`, `BudgetsSpec`, `ModelsSpec`, `ApprovalPolicySpec`, `DataRetentionSpec`.
- **Proposed Changes**: The groups that describe what a bot may do and for how long. Durations are `metav1.Duration`; money values are decimal strings with a pattern, because CRD schemas should not carry floats. `approvalPolicy.onTimeout` is an enum with the single value `decline`.

#### `agent-operator/api/v1alpha1/agent_access_types.go` (Create)

- **Type / Scope**: Go API types; `ExposureSpec`, `AuthSpec`, `WebhooksSpec`, `IngressSpec` (Cloudflare Tunnel), `WorkspaceSpec`.
- **Proposed Changes**: The groups that describe how a bot is reached and what it keeps. `auth.mode` is an enum with the single value `apiKey`; no OIDC type exists. Every `enabled` flag defaults to `false` to give the air-gapped posture.

#### `agent-operator/api/v1alpha1/agent_defaults.go` (Create)

- **Type / Scope**: Go; default constants and a `SetDefaults(*Agent)` function.
- **Proposed Changes**: One place for every constant default in the field tables, referenced by the `+kubebuilder:default` markers and by `SetDefaults`, so the schema and any webhook or controller-side defaulting (Decision 10) cannot drift. Includes the per-engine default for `engine.configMode`, which a schema default cannot express because it depends on another field.

#### `agent-operator/api/v1alpha1/agent_validation.go` (Create)

- **Type / Scope**: Go; single-object validation rules, plus the CEL markers on the types.
- **Proposed Changes**: Rules that need only the `Agent` itself: immutability of `workload.mode`, `storage.storageClassName` and `accessModes`; `storage.size` may only grow; tag-or-digest and no `latest`; at least one budget cap; at most one of `exposure.gateway` and `exposure.ingress`; `auth.apiKey.secretRef` required when exposed; label-value format for `tenancy`; `allowCIDRs` must not overlap the metadata address; rejected values `ephemeral` and `cursor`. Written as CEL where the rule fits, with the same rule as a Go function for unit tests and for a webhook if Decision 10 selects one. Checks against the platform capability profile are not here; they belong to `internal/policy/`.

#### `agent-operator/api/v1alpha1/agent_defaults_test.go` (Create)

- **Type / Scope**: Go unit tests.
- **Proposed Changes**: Applies defaults to the minimal sample and asserts that every decided group is non-nil in the result and that each default equals the value in the design's field tables. Covers the per-engine `configMode` default. This is the test for "present after defaulting".

#### `agent-operator/api/v1alpha1/agent_validation_test.go` (Create)

- **Type / Scope**: Go unit tests, table-driven; envtest for the CEL rules.
- **Proposed Changes**: One accepted and one rejected case per rule in `agent_validation.go`, asserting that the rejection message names the field. Includes the CUJ 5 cases that need no profile (`allow-all`, `ephemeral`).

#### `agent-operator/config/crd/bases/<api-group TBD>_agents.yaml` (Create, generated)

- **Type / Scope**: CRD manifest produced by `controller-gen`.
- **Proposed Changes**: Generated from the type files; never edited by hand. Checked in so Argo CD and Helm install the same schema. CI fails if regeneration changes the file.

#### `agent-operator/config/samples/agent_minimal.yaml` (Create)

- **Type / Scope**: Sample manifest.
- **Proposed Changes**: The minimal `Agent` from the design sketch, with neutral values. Used by the defaulting test and as the first example in the API reference.

#### `agent-operator/config/samples/agent_full.yaml` (Create)

- **Type / Scope**: Sample manifest.
- **Proposed Changes**: Every decided group written out with non-default values, including an egress allowlist, exposure with an API key, one webhook route, a snapshot schedule and a three-entry model chain. Used by the validation tests as the "everything set" accepted case.

#### `agent-operator/docs/api/agent.md` (Create, generated)

- **Type / Scope**: API reference generated from Go doc comments.
- **Proposed Changes**: One table per group with path, type, default and description. Generated so that it cannot disagree with the types; the generator config lives beside it.

#### `agent-operator/internal/imageref/rewrite.go` (Create)

- **Type / Scope**: Go library; image reference parsing, `image.rewrite` and `allowedRegistries`.
- **Proposed Changes**: Pure functions: build a reference from `registry`, `repository`, `tag`, `digest`; apply rewrite rules in order; check a reference against the allowlist. Called for every image the operator renders, so sidecars and init containers follow the same rules as the bot image. Has a unit test file `rewrite_test.go`.

#### `agent-operator/internal/imageverify/verifier.go` (Create)

- **Type / Scope**: Go interface and orchestration for the Decision 14 drafting baseline.
- **Proposed Changes**: Defines `Verifier` (input: resolved reference and `ImageVerificationSpec`; output: digest and a result per check). Resolves tag to digest, runs the configured checks, and returns the value the renderer pins. Returns a typed error per failed check so the `ImageVerified` condition can name it.

#### `agent-operator/internal/imageverify/cosign.go` (Create)

- **Type / Scope**: Go; cosign key and keyless verification.
- **Proposed Changes**: Checks signatures against public keys from referenced objects, or against issuer and subject identities with the configured transparency log. Uses the Sigstore Go libraries; no shelling out.

#### `agent-operator/internal/imageverify/notation.go` (Create)

- **Type / Scope**: Go; Notation verification.
- **Proposed Changes**: Loads the trust store and trust policy from the referenced ConfigMaps and verifies the image signature with the Notation Go library.

#### `agent-operator/internal/imageverify/slsa.go` (Create)

- **Type / Scope**: Go; provenance attestation checks.
- **Proposed Changes**: Fetches the provenance attestation attached to the image and compares builder id, source repository and level with `image.verification.slsa`.

#### `agent-operator/internal/imageverify/registry.go` (Create)

- **Type / Scope**: Go; registry client construction.
- **Proposed Changes**: Builds the OCI client the verifier uses, from `image.pullSecrets`, `image.caBundleRef` and `image.insecureRegistries`. This is the only place those two fields have an effect; node-level trust is outside the operator.

#### `agent-operator/internal/imageverify/verifier_test.go` (Create)

- **Type / Scope**: Go unit tests against an in-process test registry.
- **Proposed Changes**: Signed image passes; unsigned image fails in `enforce` and is reported in `warn`; tag and digest mismatch fails; wrong keyless identity fails; rewrite is applied before verification.

#### `agent-operator/api/v1alpha1/agent_common_types.go` (Create)

- **Type / Scope**: Go API types (kubebuilder). Common-pattern additions to `AgentSpec`.
- **Proposed Changes**: Declares the types for `env`, `envFrom`, `volumes`, `volumeMounts`, `sidecars`, `initContainers`, `podMetadata`, `hostAliases`, `dns`, `proxy`, `trust`, `locale`, `mcp`, `observability`, `scaling`, `backup`, `clusterRef`, `deletionPolicy`, `suspend`, `terminationGracePeriodSeconds`, and `podTemplateOverrides` (present only if Decision 20 chooses the escape hatch). Embeds corev1 types where the table says so, with `+listType=map` keys for server-side apply. Carries the static defaults and the CEL rules that need no other object: `clusterRef.name == "local"`, [REMOVED 2026-11-13: unconfirmed VPA (`scaling.vertical.mode` rule) — needs a new decision], no `hostPath` volume source, no proxy variable names in `env`. Sub-fields that the section places inside part 1 groups (`lifecycle.preStop`, `lifecycle.failedPodPolicy`, `probes.startup`, `rollout.restartOnSecretChange`, `rollout.revisionHistoryLimit`, `identity.automountServiceAccountToken`, `securityContext.shareProcessNamespace`, `exposure.service.annotations`) are added by part 1's type files, not here.

#### `agent-operator/api/v1alpha1/agent_status_types.go` (Create)

- **Type / Scope**: Go API types (kubebuilder). `AgentStatus`, condition type and reason constants, printer columns.
- **Proposed Changes**: Declares `conditions`, `observedGeneration`, `phase` (enum), `endpoint`, `versions`, `usage`, `lastActivityTime`, `volume`. Defines constants for the nine condition types and their reasons so controllers and the Lua health check use the same strings. Holds the `+kubebuilder:printcolumn` markers and the `status` subresource marker. No `scale` subresource is declared, which is what makes HPA and KEDA targeting fail.

#### `agent-operator/internal/render/podspec_additions.go` (Create)

- **Type / Scope**: Go, pod rendering. Called by the StatefulSet renderer owned by part 1.
- **Proposed Changes**: Applies env, envFrom, volumes, mounts, sidecars (as native sidecars), init containers, pod metadata, host aliases, DNS, proxy, trust, locale, grace period and observability variables to the pod spec built from the decided groups. Then re-asserts the security rules from "Security-relevant additions and what the operator re-asserts": operator-owned proxy and trust variables appended last, RuntimeClass, host namespaces false, service-account token mount, container security context on sidecars. If Decision 20 allows `podTemplateOverrides`, the patch is merged before the re-assert step. Computes the Secret and ConfigMap hash annotation used by `rollout.restartOnSecretChange`.

#### `agent-operator/internal/render/podspec_additions_test.go` (Create)

- **Type / Scope**: Go unit tests (table-driven, golden pod specs).
- **Proposed Changes**: One case per row of the security table: a user input that tries to weaken isolation, and the expected rendered pod showing the operator's value. Also covers the smallest `Agent` (no additions) to prove the rendered pod is unchanged by this file, and the ordering of native sidecars relative to the egress proxy.

#### `agent-operator/internal/render/trust.go` (Create)

- **Type / Scope**: Go, CA bundle handling.
- **Proposed Changes**: Resolves `trust.bundles[]` (ConfigMap, Secret or trust-manager `Bundle` name) into one merged PEM ConfigMap per bot, returns the volume, the mount and the four environment variables (`SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`, `REQUESTS_CA_BUNDLE`, `GIT_SSL_CAINFO`). Adds the egress proxy's interception CA when Decision 8 turns interception on. Returns the bundle hash for the `EgressEnforced` condition message and the audit log. Refuses `secretRef` sources when the platform capability profile forbids Secrets in the guest (Decision 22).

#### `agent-operator/deploy/internal/argocd/health/agent.lua` (Create)

- **Type / Scope**: Lua, Argo CD custom health check for `<api-group TBD>/Agent`. Internal deployment only.
- **Proposed Changes**: Implements the health mapping table: Progressing when status is missing or `observedGeneration` is behind, Degraded on `Degraded=True`, Suspended on `Suspended=True`, Healthy on `Ready=True`, Progressing otherwise. Registered in our Argo CD through `resource.customizations.health` in the internal overlay. Needed because Argo CD otherwise reports a custom kind Healthy as soon as it exists.

#### `agent-operator/charts/agent-operator/templates/argocd-health-configmap.yaml` (Create)

- **Type / Scope**: Helm template, customer-facing, off by default (`argocd.healthCheck.enabled: false`).
- **Proposed Changes**: Ships the same Lua check as a ConfigMap fragment a customer can merge into their own `argocd-cm`. The chart does not patch `argocd-cm` itself, because that object belongs to the customer's Argo CD installation. Include this file only if a customer-facing equivalent is wanted; otherwise the Lua text goes into the chart documentation.

#### `agent-operator/config/samples/agent_with_additions.yaml` (Create)

- **Type / Scope**: YAML sample, kustomize `config/samples/`.
- **Proposed Changes**: One `Agent` that sets every addition once: a ConfigMap-backed `trust` bundle, an upstream `proxy`, `locale`, one sidecar, one init container, extra volume, `dns.config`, `mcp` servers, `observability.otlp`, `backup.export`, `deletionPolicy`, `suspend: false`. Uses a placeholder registry host, no Zot hostname. Used by the render tests as input and by the docs as the reference for the additions.

Files for the API machinery part. Paths are relative to the operator repository root (location is Decision 11). Admission files follow the drafting baseline for Decision 10 (Option B: CEL plus ValidatingAdmissionPolicy, no webhook). `agent_types.go` and the Agent controller are listed by the agent-crd and operator parts.

#### `agent-operator/api/v1alpha1/groupversion_info.go` (Create)

- **Type / Scope**: Go, API package registration.
- **Proposed Changes**: Declares group `<api-group TBD>`, version `v1alpha1`, the scheme builder and `AddToScheme`. The group string lives in this one file so that a rename under Decision 11 is a one-line change plus regenerated manifests.

#### `agent-operator/api/v1alpha1/providerprofile_types.go` (Create)

- **Type / Scope**: Go, API types for the namespaced `ProviderProfile` kind.
- **Proposed Changes**: Defines spec (`type`, `endpoint`, `models`, `credentials`, `allowedNamespaces`, `injection`, `rateLimits`, `timeouts`, `tls`) and status (`conditions`, `observedGeneration`). Carries kubebuilder markers for enums, defaults, the immutable `type` rule, the rule that `injection.mode: env` requires `allowedNamespaces.from: Same`, the `status` subresource and printer columns (Type, Ready, Credentials, Age). No field can hold a secret value.

#### (removed file entry: types file for the capability profile kind)

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (its API types file) — how the capability profile is represented needs a new decision]

#### `agent-operator/api/v1alpha1/conditions.go` (Create)

- **Type / Scope**: Go, shared constants.
- **Proposed Changes**: Condition type and reason constants for the `ProviderProfile` kind and the platform capability profile (`Ready`, `CredentialsAvailable`, `CapabilityMismatch`) and the reasons this part introduces for `Agent` (`SharedKernelPermitted`, `ProviderProfileNotFound`, [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`PlatformProfileNotFound` reason) — needs a new decision], `QuotaExceeded`, `CleanupFailed`). Also the finalizer name `<api-group TBD>/cleanup` and the common label keys. One file so that every controller and the desktop app's status reader use the same strings.

#### `agent-operator/api/v1alpha1/zz_generated.deepcopy.go` (Create, generated)

- **Type / Scope**: Go, generated by `controller-gen object`.
- **Proposed Changes**: DeepCopy methods for all API types. Never edited by hand; regenerated by `make generate` and checked in so that CI can fail on drift.

#### `agent-operator/internal/controller/providerprofile_controller.go` (Create)

- **Type / Scope**: Go, controller-runtime reconciler.
- **Proposed Changes**: Reconciles `ProviderProfile`: checks that the referenced Secret and key exist (reads the key name only, never logs or copies the value), validates the CA bundle reference, sets `CredentialsAvailable` and `Ready`, and emits `CredentialsUnavailable` events. Watches Secrets in namespaces that hold a profile so that a Secret created later by a `OnePasswordItem` flips the condition without a manual retry. No finalizer.

#### (removed file entry: controller for the capability profile kind)

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (its controller) — how the capability profile is represented needs a new decision]

#### `agent-operator/internal/policy/capabilities.go` (Create)

- **Type / Scope**: Go, pure functions with no cluster access.
- **Proposed Changes**: Computes effective capabilities from declared and detected values (detection can only remove). Exposes one check function that takes an `Agent` spec and effective capabilities and returns a list of failures, each with a field path and a message. This is the single rule table behind the "option, required capability, when absent" table, including the own-kernel rule; the Agent controller calls it at reconcile so admission and reconcile cannot disagree. [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind as the source of the declared capabilities — the input representation of the capability profile needs a new decision]

#### `agent-operator/internal/policy/detect.go` (Create)

- **Type / Scope**: Go, cluster probes behind an interface.
- **Proposed Changes**: Reads, through the discovery and metadata clients, whether the relevant CRDs are served (Cilium, [REMOVED 2026-11-13: unconfirmed Gateway API detection — needs a new decision], VolumeSnapshot, policy engines) and lists RuntimeClass, StorageClass, VolumeSnapshotClass and IngressClass objects. Returns the detected capability struct. Does not attempt to detect KVM, the kernel attribute or storage compatibility; those are declared only. A probe error returns "unknown", which the caller treats as "keep the last result", not as "absent".

#### `agent-operator/internal/policy/references.go` (Create)

- **Type / Scope**: Go, cross-object reference checks.
- **Proposed Changes**: Checks that an `Agent`'s namespace is permitted by the `ProviderProfile`'s `allowedNamespaces`, that each model in `Agent.spec.models` is offered by the profile, and that the injection mode is compatible with the Secret's namespace. Under the Decision 10 baseline these run at reconcile only and produce `Ready=False`.

#### `agent-operator/config/admission/agent-platform-policy.yaml` (Create)

- **Type / Scope**: YAML, `ValidatingAdmissionPolicy` (Decision 10 baseline).
- **Proposed Changes**: The cross-object rules for `Agent` against the platform capability profile, written as CEL expressions over `object` and `params`, each with a `messageExpression` that names the field. Mirrors the rule table in `internal/policy/capabilities.go`; a unit test keeps the two in step. [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (the profile object as the policy `params` and its controller writing the bindings) — needs a new decision]

#### `agent-operator/config/admission/kustomization.yaml` (Create)

- **Type / Scope**: YAML, kustomize.
- **Proposed Changes**: Includes the policy file in the default install. If Decision 10 goes to Option A or C this directory is replaced by `internal/webhook/v1alpha1/`, `config/webhook/` and [REMOVED 2026-11-13: unconfirmed cert-manager (`config/certmanager/`) — needs a new decision].

#### `agent-operator/config/crd/bases/<api-group TBD>_providerprofiles.yaml` (Create, generated)

- **Type / Scope**: YAML, CRD generated by `controller-gen crd`.
- **Proposed Changes**: Namespaced CRD with the schema, CEL rules, `status` subresource and printer columns from the types file. One served and stored version, `v1alpha1`.

#### (removed file entry: generated CRD for the capability profile kind)

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (its generated CRD manifest) — how the capability profile is represented needs a new decision]

#### `agent-operator/config/crd/kustomization.yaml` (Create)

- **Type / Scope**: YAML, kustomize.
- **Proposed Changes**: Lists the CRD bases and patches each with `conversion.strategy: None`, stated explicitly so that the later move to a conversion webhook is a visible diff.

#### `agent-operator/config/samples/agents_v1alpha1_providerprofile.yaml` (Create)

- **Type / Scope**: YAML, sample object.
- **Proposed Changes**: One Anthropic-type profile with a Secret reference by name and `proxy-header` injection, and a commented second example for an OpenAI-compatible private endpoint with a CA bundle. No secret values and no real hostnames.

#### (removed file entry: sample for the capability profile kind)

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (its sample object) — how the capability profile is represented needs a new decision]

#### `agent-operator/config/rbac/role.yaml` (Create, generated)

- **Type / Scope**: YAML, ClusterRole generated from `+kubebuilder:rbac` markers.
- **Proposed Changes**: For this part: full access to the `ProviderProfile` kind and its `status` [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (access to it) — needs a new decision]; read on CustomResourceDefinitions, RuntimeClasses, StorageClasses, VolumeSnapshotClasses and IngressClasses; `get`, `list`, `watch` on Secrets (needed for `CredentialsAvailable`; the width of this grant is called out in the ProviderProfile section); write on ValidatingAdmissionPolicyBindings; create on Events.

#### `agent-operator/config/rbac/leader_election_role.yaml` (Create)

- **Type / Scope**: YAML, Role and RoleBinding in the operator namespace.
- **Proposed Changes**: Lease and Event permissions for leader election.

#### `agent-operator/config/rbac/providerprofile_editor_role.yaml`, `providerprofile_viewer_role.yaml` (Create)

- **Type / Scope**: YAML, aggregated ClusterRoles for people.
- **Proposed Changes**: Standard kubebuilder editor and viewer roles. [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (its editor and viewer role files, and the editor role as the permission that decides who can relax the own-kernel rule) — needs a new decision]

#### `agent-operator/internal/policy/capabilities_test.go` (Create)

- **Type / Scope**: Go unit test, table-driven.
- **Proposed Changes**: One case per row of the capability table, each asserting the failure's field path and message. Cases for effective-capability computation: declared `Enabled` and not detected, `Auto` and detected, `Disabled` and detected. Cases for the own-kernel rule with `own`, `userspace` and `shared` classes and the Agent-level tightening.

#### `agent-operator/internal/policy/detect_test.go` (Create)

- **Type / Scope**: Go unit test with fake discovery and metadata clients.
- **Proposed Changes**: Cilium CRD present and absent; no VolumeSnapshotClass; a probe error keeps the previous result.

#### `agent-operator/internal/controller/providerprofile_controller_test.go` (Create)

- **Type / Scope**: Go tests on envtest (API server and etcd, no kubelet).
- **Proposed Changes**: Profile with a missing Secret reports `CredentialsAvailable=False`, then `True` after the Secret appears. [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (its controller test file and status cases) — needs a new decision] Schema tests: changing `ProviderProfile.spec.type` is refused; `env` injection with a cross-namespace selector is refused.

#### `agent-operator/config/admission/policy_test.go` (Create)

- **Type / Scope**: Go test on envtest (needs an API server at 1.30 or later).
- **Proposed Changes**: Applies the policy and a binding, then asserts that the CUJ 5 objects (`runtimeClassName: gvisor` under `requireOwnKernel: true`; FQDN allowlist without the capability) are refused with the expected message, and that the same specs produce the same failures from `internal/policy/capabilities.go`.

### agent-operator: controllers, rendering, sandbox, egress, secrets, MCP, budgets, approvals, packaging

Written against these drafting baselines (none is a decision): Decision 2 Option A (whole bot in the Kata pod; [REMOVED 2026-11-13: unconfirmed Kata as the only provider built first (`opensandbox` and `e2b` as stubs) — needs a new decision]), Decision 3 Option A (StatefulSet rendered directly), Decision 8 Option A (shared Envoy, no TLS interception, reverse routes for credential injection), Decision 22 Option A (placeholder key plus proxy swap), Decision 19 Option B (ToolHive with one MCP server), Decision 12 Option B (meter in the harness, stop by suspend), Decision 13 Option A (engine-native approvals; [REMOVED 2026-11-13: depended on T3 (T3 managed policy file) — needs a new decision]). The desktop credential step follows whatever baseline Decision 63 states. Paths are relative to `agent-operator/`. API types, the `ProviderProfile` controller [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision], images, `deploy/internal/`, `.buildkite/`, `test/e2e/`, and the webhook and tunnel renderers are listed by their owning parts.

#### `cmd/main.go` (Create)

- **Type / Scope**: Go entry point; manager wiring.
- **Proposed Changes**: Builds the controller-runtime manager: scheme registration for the kinds plus Cilium, VolumeSnapshot and ToolHive types where their CRDs exist; leader election; metrics and health endpoints; flags `--watch-namespaces`, `--operator-namespace`, `--egress-proxy-service`, feature gates. Registers the `Agent` controller and the sandbox provider registry.

#### `go.mod` (Create)

- **Type / Scope**: Go module definition.
- **Proposed Changes**: Declares the module and pins controller-runtime, client-go, the Cilium API types, external-snapshotter client types and the ToolHive API types. No secrets-backend SDK and no cloud SDK appear here; that absence is the check that the operator never calls a backend directly.

#### `Makefile` (Create)

- **Type / Scope**: Build and test targets.
- **Proposed Changes**: Standard kubebuilder targets: `generate`, `manifests`, `test` (envtest), `lint`, `docker-build` with `IMG` and a generic `REGISTRY` variable (no default host), `helm-package`. Needed so Buildkite and a developer run the same commands.

#### `PROJECT` (Create)

- **Type / Scope**: kubebuilder project metadata.
- **Proposed Changes**: Records the API group `<api-group TBD>`, version `v1alpha1` and the kinds so kubebuilder scaffolding and markers keep working. Changes if Decision 11 renames the group.

#### `internal/controller/agent_controller.go` (Create)

- **Type / Scope**: `Agent` reconciler; main loop.
- **Proposed Changes**: Implements the ten-step reconcile in "Controllers and the reconcile loop": fetch, finalizer, profile resolution, capability check, image step, render, ordered server-side apply (RBAC and config, then egress objects with read-back, then workload, then routes), readiness wait, desktop credential step, status. Sets up watches on owned children and maps profile changes to the Agents that reference them.

#### `internal/controller/agent_lifecycle.go` (Create)

- **Type / Scope**: Lifecycle sub-loops.
- **Proposed Changes**: Idle suspend, resume, TTL, max runtime, snapshot schedule and retention pruning, each as a function that returns an action and the next deadline for requeue. Suspend is scale to zero with the PVC kept. Largely removed if Decision 3 goes to agent-sandbox.

#### `internal/controller/agent_status.go` (Create)

- **Type / Scope**: Status and condition writer.
- **Proposed Changes**: Computes every condition (`Ready`, `Progressing`, `Degraded`, `Suspended`, `EgressEnforced`, `ImageVerified`, `SandboxReady`, `BudgetExceeded`, `AwaitingApproval`) with the reasons in the failure table, derives `phase` for display only, and patches the status subresource. `EgressEnforced=True` is set only from the egress-check init container result.

#### `internal/controller/agent_finalizer.go` (Create)

- **Type / Scope**: Deletion path.
- **Proposed Changes**: Runs the cleanup order from the api-machinery part: scale to zero, `provider.Delete`, remove this bot's proxy listener and allowlist, apply `deletionPolicy` to the PVC and snapshots, remove the finalizer. Reports a failed step as `Degraded` / `CleanupFailed`.

#### `internal/controller/agent_controller_test.go`, `agent_lifecycle_test.go`, `suite_test.go` (Create)

- **Type / Scope**: envtest integration tests.
- **Proposed Changes**: Start a local API server with the CRDs. Assert: the StatefulSet is never created before the NetworkPolicy exists; an unsupported capability yields `Degraded` with the field path and no StatefulSet; suspend keeps the PVC; deleting an Agent with `Retain` leaves the PVC. A fake clock drives the lifecycle deadlines.

#### `internal/render/statefulset.go`, `statefulset_test.go` (Create)

- **Type / Scope**: Renders the bot StatefulSet.
- **Proposed Changes**: Builds the pod template: RuntimeClass, one PVC mounted once at `/data` (no `subPath`, which Kata does not support), environment (`HOME`, proxy variables, OTLP variables, engine variables), the `egress-check` and config-copy init containers, probes [REMOVED 2026-11-13: depended on T3 (T3 home variable and T3 probe endpoint) — needs a new decision], security context, config hash annotations. Re-asserts operator-owned security fields after any user override. Golden-file tests per engine.

#### `internal/render/service.go`, `service_test.go` (Create)

- **Type / Scope**: Headless and client Services.
- **Proposed Changes**: Headless Service always; ClusterIP client Service [REMOVED 2026-11-13: depended on T3 (T3 server port) — needs a new decision] only when `exposure` is on.

#### `internal/render/rbac.go`, `rbac_test.go` (Create)

- **Type / Scope**: Per-bot ServiceAccount, Role, RoleBinding.
- **Proposed Changes**: Renders the identity from `spec.identity`. The Role is empty by default and the token is not mounted. Tests assert that no rule is added unless the spec asks for it.

#### `internal/render/networkpolicy.go`, `networkpolicy_test.go` (Create)

- **Type / Scope**: Default-deny NetworkPolicy.
- **Proposed Changes**: Renders deny for both directions, plus ingress rules only for the gateways behind `exposure` (webhook and tunnel rules are appended by the webhooks part's renderers through a shared rule list). Tests assert an Agent with everything off yields a policy with no allow rules.

#### `internal/render/ciliumnetworkpolicy.go`, `ciliumnetworkpolicy_test.go` (Create)

- **Type / Scope**: CiliumNetworkPolicy for the bot.
- **Proposed Changes**: Renders the DNS rule limited to in-cluster names, the allow to this bot's proxy listener port, and the allow to the MCP gateway Service. Renders `toFQDNs` rules only in the mode without an explicit proxy. Skipped, with a condition, when the platform capability profile does not report Cilium.

#### `internal/render/pdb.go`, `pdb_test.go` (Create)

- **Type / Scope**: PodDisruptionBudget.
- **Proposed Changes**: Rendered only when `rollout.podDisruptionBudget.enabled` is true, because a budget on one replica blocks node drains.

#### `internal/render/engineconfig.go`, `engineconfig_test.go` (Create)

- **Type / Scope**: Engine config ConfigMaps.
- **Proposed Changes**: One renderer per engine: Hermes YAML (copied to the PVC by an init container because Hermes writes to it), OpenClaw JSON5 (read-only mount with `OPENCLAW_CONFIG_READONLY=1`), Prime JSON (copied to a writable path), Claude Code managed settings JSON (read-only under `/etc/claude-code/`). Each maps `models`, `approvalPolicy`, `budgets.maxConcurrentSubagents`, `mcp` and the placeholder key plus proxy base URL into the engine's own keys. Never emits a secret value.

#### (removed file entry)

[REMOVED 2026-11-13: depended on T3 (T3 managed policy file and `/etc/t3code` ConfigMap) — needs a new decision]

#### `internal/render/exposure.go`, `exposure_test.go` (Create)

- **Type / Scope**: Desktop Gateway or Ingress.
- **Proposed Changes**: Renders the route chosen by `exposure` and the profile, with WebSocket support and forwarded headers preserved. Nothing is rendered when `exposure` is off, which is the default.

#### `internal/render/snapshot.go`, `snapshot_test.go` (Create)

- **Type / Scope**: VolumeSnapshot objects.
- **Proposed Changes**: Builds a snapshot of the bot PVC with the profile's snapshot class and retention labels. Owner reference is omitted when `deletionPolicy` is `Retain`.

#### `internal/render/labels.go`, `labels_test.go` (Create)

- **Type / Scope**: Shared labels, annotations, owner references.
- **Proposed Changes**: One place for the `<api-group TBD>/*` labels, tenancy labels from `spec.tenancy`, the `managed` label the baseline deny policy selects on, and config hash computation.

#### `internal/sandbox/provider.go` (Create)

- **Type / Scope**: Provider interface and capability types.
- **Proposed Changes**: Declares `Provider` (`Capabilities`, `Validate`, `Render`, `EnsureRemote`, `Suspend`, `Resume`, `Delete`, `Status`) and the `Capabilities` struct. Documents the mapping rule: a provider that cannot honor own kernel or deny-all returns a field error, never a weaker result.

#### `internal/sandbox/kata.go`, `kata_test.go` (Create)

- **Type / Scope**: `kata` provider.
- **Proposed Changes**: Validates the RuntimeClass against the platform capability profile (kernel attribute, KVM declared, storage class listed), contributes the RuntimeClass and the optional MTU init container to the pod, and reports status from the pod. `EnsureRemote` is a no-op.

#### `internal/sandbox/opensandbox.go`, `e2b.go` (Create)

- **Type / Scope**: `opensandbox` and `e2b` providers.
- **Proposed Changes**: Declare capabilities from the provider table. [REMOVED 2026-11-13: unconfirmed Kata as the only provider built first (`opensandbox` and `e2b` as stubs) — needs a new decision]

#### `internal/sandbox/registry.go`, `registry_test.go` (Create)

- **Type / Scope**: Provider lookup.
- **Proposed Changes**: Maps `spec.sandbox.provider` to an implementation. An unknown value is an error, not a default. Tests cover the mapping rule with a fake provider that lacks each capability in turn.

#### `internal/egress/proxyconfig.go`, `proxyconfig_test.go` (Create)

- **Type / Scope**: Envoy config rendering for the shared proxy.
- **Proposed Changes**: Allocates one listener port per bot and renders that bot's listener, forward-proxy filter, default-deny RBAC filter against loopback, link-local and private ranges, and reverse routes with header injection that reference Secret files by path. Output goes to a ConfigMap the proxy loads as file-based dynamic config.

#### `internal/egress/allowlist.go`, `allowlist_test.go` (Create)

- **Type / Scope**: Allowlist translation.
- **Proposed Changes**: Turns `spec.sandbox.network` (domains, wildcards, CIDRs) into proxy host matchers and into the union `toFQDNs` backstop policy on the proxy pod. Rejects entries the chosen mode cannot enforce, such as a non-HTTP port behind the proxy.

#### `internal/egress/dlp.go`, `dlp_test.go` (Create)

- **Type / Scope**: DLP config.
- **Proposed Changes**: Renders metadata controls only: per-bot access log format, request size limits and rate limits. Body-scanning fields are parsed and rejected with a clear message unless TLS interception is enabled (Decision 8 Option B).

#### `internal/secrets/refs.go`, `refs_test.go` (Create)

- **Type / Scope**: Secret reference resolution.
- **Proposed Changes**: Resolves `{name, key}` references to "exists" or "missing" and to a mount path for the proxy. Reads metadata and key names only. Makes no call to 1Password, Bitwarden or any other backend, and has no code path that returns a value to a logger.

#### `internal/mcp/toolhive.go`, `toolhive_test.go` (Create)

- **Type / Scope**: ToolHive object rendering.
- **Proposed Changes**: Renders one `MCPServer` with an auth configuration from `spec.mcp`, computes the gateway URL (`mcp-<name>-proxy:8080/mcp`), and returns the entry that `engineconfig.go` writes into the engine's MCP config and the allow rule for the CiliumNetworkPolicy. Skipped when the ToolHive CRDs are absent.

#### `internal/budget/budget.go`, `budget_test.go` (Create)

- **Type / Scope**: Budget evaluation.
- **Proposed Changes**: Compares usage read from the harness with `spec.budgets`, returns warn or stop, and on stop asks the lifecycle code to suspend the bot. Holds the per-model price table used to turn tokens into cost.

#### `internal/approval/approval.go`, `approval_test.go` (Create)

- **Type / Scope**: Approval mirroring.
- **Proposed Changes**: Maps `spec.approvalPolicy` to engine permission settings [REMOVED 2026-11-13: depended on T3 (T3 runtime mode) — needs a new decision], and mirrors the harness's pending-request state into `AwaitingApproval`. Writes the audit log line for each request and answer.

#### (removed file entry)

[REMOVED 2026-11-13: depended on T3 (client that polls the bot's T3 server for readiness, usage and pending requests) — needs a new decision]

#### `config/default/kustomization.yaml` (Create)

- **Type / Scope**: Kustomize base.
- **Proposed Changes**: Composes `config/crd`, `config/rbac`, `config/manager` and the baseline deny policy into one installable base with a namespace and name prefix.

#### `config/manager/manager.yaml`, `kustomization.yaml` (Create)

- **Type / Scope**: Operator Deployment.
- **Proposed Changes**: One replica, leader election on, non-root, read-only root filesystem, resource requests and limits, image set through kustomize with no registry default.

#### `config/rbac/role.yaml`, `role_binding.yaml`, `service_account.yaml`, `leader_election_role.yaml` (Create)

- **Type / Scope**: Operator RBAC.
- **Proposed Changes**: Generated from kubebuilder markers. Grants the child kinds, read on profiles and cluster capability objects, and `get` on Secrets. No `list` or `watch` on Secrets cluster-wide.

#### `charts/agent-operator/Chart.yaml`, `values.yaml`, `templates/*` (Create)

- **Type / Scope**: Helm chart for the operator.
- **Proposed Changes**: Templates for the Deployment, RBAC, CRDs, the baseline deny policy and an optional ServiceMonitor. `values.yaml` exposes generic `image.registry`, `image.repository`, `image.digest` and `imagePullSecrets` with empty defaults; no registry product is named.

#### `charts/agent-egress-proxy/Chart.yaml`, `values.yaml`, `templates/*` (Create)

- **Type / Scope**: Helm chart for the egress proxy.
- **Proposed Changes**: Envoy Deployment and Service, bootstrap config that loads per-bot listeners from the operator's ConfigMap, the canary Service used by `egress-check`, the proxy's own NetworkPolicy and `toFQDNs` backstop, and Secret file mounts. [REMOVED 2026-11-13: unconfirmed cert-manager CA issuer template — needs a new decision]

#### `README.md` (Create)

- **Type / Scope**: Repository documentation.
- **Proposed Changes**: What the operator does, prerequisites (Cilium, Kata, a secrets operator), install with Helm or kustomize, and a minimal `Agent` example using a placeholder registry.

#### `docs/architecture.md` (Create)

- **Type / Scope**: Design documentation.
- **Proposed Changes**: The system diagram, the child-object list, the reconcile order and why egress objects come first.

#### `docs/egress.md` (Create)

- **Type / Scope**: Operations documentation.
- **Proposed Changes**: How deny-all, the allowlist, the proxy and Cilium interact; what the proxy can and cannot see without TLS interception; how to add a host; the Kata MTU note.

#### `docs/secrets.md` (Create)

- **Type / Scope**: Operations documentation.
- **Proposed Changes**: The Secret reference convention, the 1Password flow, the Bitwarden alternative, which ServiceAccount reads which Secret, and the list of places a value must never appear.

Files for the webhooks part. Paths are relative to the operator repository root (location is Decision 11). The list is written against the drafting baselines of Decision 80 (Option B: the engine's native receiver verifies), Decision 81 (Option A: separate `cloudflared` Deployment with direct egress), Decision 82 (Option B: route class and hostname from the platform capability profile) and Decision 83 (Option A: reject while suspended). API type files are listed by the agent-crd part.

#### `agent-operator/internal/render/webhooks.go` (Create)

- **Type / Scope**: Go, child-object renderer.
- **Proposed Changes**: Builds the `<agent>-webhooks` Service, one Ingress or Gateway route per `webhooks.routes[]` entry (exact path, listed methods), and the NetworkPolicy / CiliumNetworkPolicy ingress rule that opens only the receiver port to the ingress controller, Gateway or `cloudflared` pods. Renders nothing when `webhooks.enabled` is false. Returns 503 routing while `Suspended` is true.

#### `agent-operator/internal/render/webhooks_test.go` (Create)

- **Type / Scope**: Go, unit tests.
- **Proposed Changes**: Table tests: disabled renders no objects; one route object per webhook; no prefix or catch-all match; policy rule names only the receiver port and the expected source pods; Cilium L7 rule lists only enabled paths; `exposure` objects are untouched.

#### `agent-operator/internal/render/cloudflared.go` (Create)

- **Type / Scope**: Go, child-object renderer.
- **Proposed Changes**: Builds the `cloudflared` Deployment (image through `image.rewrite` and `allowedRegistries`, replicas, resources), its config with one ingress rule per `routes[]` entry plus a final 404 rule, the credentials Secret mount, and the egress policy for the `cloudflared` pod only (tunnel edge plus DNS). Never adds an egress rule to the bot pod.

#### `agent-operator/internal/render/cloudflared_test.go` (Create)

- **Type / Scope**: Go, unit tests.
- **Proposed Changes**: Checks that only enabled webhook paths appear in the tunnel config, that a route naming a missing webhook is an error, that the credential is mounted only in `cloudflared`, and that the bot's policy is unchanged when the tunnel is turned on.

#### `agent-operator/internal/webhooks/hermes.go` (Create)

- **Type / Scope**: Go, per-engine config rendering.
- **Proposed Changes**: Maps `webhooks.routes[]` onto Hermes `platforms.webhook` routes on port 8644 (`/webhooks/<name>`), including the mapping from `signature.header` / `.algorithm` to a pinned signature scheme. Returns a typed error for combinations Hermes cannot express so the controller can set a condition.

#### `agent-operator/internal/webhooks/openclaw.go` (Create)

- **Type / Scope**: Go, per-engine config rendering.
- **Proposed Changes**: Maps routes onto OpenClaw `hooks.enabled`, `hooks.path`, `hooks.token` and `hooks.mappings`. Reports routes that require HMAC as unsupported under the Decision 80 baseline.

#### (removed file entry)

[REMOVED 2026-11-13: depended on T3 (T3 scheduled-task webhook route and T3 server as bot harness) — needs a new decision]

#### `agent-operator/internal/webhooks/webhooks_test.go` (Create)

- **Type / Scope**: Go, unit tests.
- **Proposed Changes**: Golden-file tests: one `spec.webhooks` input rendered for each engine; unsupported combinations produce the expected typed errors; no secret value appears in any rendered ConfigMap.

#### `agent-operator/internal/auth/apikey.go` (Create)

- **Type / Scope**: Go, scope model and Secret reference resolution.
- **Proposed Changes**: Defines the scope names and validation for `auth.apiKey.scopes`, resolves `secretRef` for `auth.apiKey` and each `ingress.cloudflareTunnel.routes[].apiKey` (existence, key present, same namespace), and computes expiry from `expiresAfter`. Holds references and hashes only, never values. [REMOVED 2026-11-13: depended on T3 (API key honoured by the T3 server) — needs a new decision]

#### `agent-operator/internal/auth/apikey_test.go` (Create)

- **Type / Scope**: Go, unit tests.
- **Proposed Changes**: Scope validation, missing Secret or key, expiry arithmetic, and a check that no code path logs or returns key material.

#### `agent-operator/config/samples/agent_with_webhook.yaml` (Create)

- **Type / Scope**: YAML, sample `Agent`.
- **Proposed Changes**: A minimal Agent with `webhooks.enabled: true`, one route with a source allowlist and HMAC `secretRef`, and `ingress.cloudflareTunnel` enabled with `credentialsRef` and one tunnel route carrying its own `apiKey.secretRef`. Secret names are placeholders; no values and no registry hostnames.

#### `agent-operator/docs/webhooks.md` (Create)

- **Type / Scope**: Markdown, operator documentation.
- **Proposed Changes**: Explains the fields, the verification order, what each engine supports and does not, the `cloudflared` egress exception, the 1Password items to create, and how to test a route with a signed request.

#### `agent-operator/images/prime-webhook-shim/` (Create) — FUTURE, not part of the smoke test

- **Type / Scope**: Container image (Dockerfile and receiver source).
- **Proposed Changes**: The receiver described in "Prime Agent webhook gap": route matching, the four checks, prompt templating, idempotency dedupe, forward to Prime, 202 with `runId`, metrics, audit and dead-letter. Not started until `prime-agent --help` confirms the forward mode.

#### `agent-operator/internal/webhooks/prime_shim.go` (Create) — FUTURE, not part of the smoke test

- **Type / Scope**: Go, per-engine config rendering and sidecar injection.
- **Proposed Changes**: Renders shim config from `spec.webhooks` and injects the shim container only when `webhooks.enabled` is true and the engine is `prime`. Until it exists, admission rejects that combination.

Files for the Kind part. Paths are relative to the operator repository root (location is Decision 11). Written against the drafting baselines of Decision 85 (Option A: refuse) and Decision 86 (Option A: the KVM check follows the selected class). None of these files is used by the servers.com smoke test.

#### `agent-operator/test/kind/kind-config.yaml` (Create)

- **Type / Scope**: YAML, Kind cluster config (`kind.x-k8s.io/v1alpha4`), stock kindnet variant.
- **Proposed Changes**: One control-plane node and one worker; `extraPortMappings` from host ports to the node that runs the ingress controller; a containerd config patch that sets the registry `config_path` so a local registry can be added without recreating the cluster. Requires Kind v0.24.0 or later, because older kindnet does not enforce NetworkPolicy; the minimum version is stated in a comment and checked by `hack/kind-up.sh`.

#### `agent-operator/test/kind/kind-cilium-config.yaml` (Create)

- **Type / Scope**: YAML, Kind cluster config, Cilium variant.
- **Proposed Changes**: Same as the stock file plus `networking.disableDefaultCNI: true`. Nodes stay `NotReady` until Cilium is installed, which `hack/kind-up.sh` does. Kept as a separate file, not a patch, so each variant can be read on its own.

#### (removed file entry: Kind capability profile sample, stock Kind)

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (sample for stock Kind) — how the capability profile is represented needs a new decision]

#### (removed file entry: Kind capability profile sample, Kind with Cilium)

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (sample for Kind with Cilium) — how the capability profile is represented needs a new decision]

#### `agent-operator/config/samples/agent_kind.yaml` (Create)

- **Type / Scope**: YAML, sample `Agent` for Kind.
- **Proposed Changes**: The servers.com sample with the Kind differences only: `storage.storageClassName: standard`, `sandbox.isolation.runtimeClassName: runc`, an egress `allowlist` given as IP ranges, and a commented domain-name allowlist for the Cilium variant. `exposure`, `webhooks` and `ingress` stay off. References a provider Secret by name; contains no secret value.

#### `agent-operator/hack/kind-up.sh` (Create)

- **Type / Scope**: Shell script, developer tooling. Described only; not written in this design.
- **Proposed Changes**: Takes a variant argument (`stock` or `cilium`). Checks the Kind version, creates the cluster from the matching config, installs Cilium for the Cilium variant, creates the `runc` RuntimeClass, optionally starts a local registry container on the Kind network and writes its containerd host entry on each node, applies the matching platform capability profile, and installs the operator Helm chart with the generic `image.registry` value. Refuses to run against any kubectl context whose name does not start with `kind-`.

#### `agent-operator/hack/kind-load-images.sh` (Create)

- **Type / Scope**: Shell script, developer tooling. Described only.
- **Proposed Changes**: Loads the operator image and the bot image into the cluster, with `kind load docker-image` by default or by pushing to the local registry when a flag is set. Fails if an image tag is `latest`, because the kubelet would then try to pull it.

#### `agent-operator/docs/kind.md` (Create)

- **Type / Scope**: Markdown, deployment documentation.
- **Proposed Changes**: The local smoke path from "Optional: run the smoke test locally on Kind": prerequisites, the two variants, the seven steps, the plain-Secret stand-in for 1Password (marked dev-only), how the desktop app reaches the bot, and the CUJ table of what can and cannot pass. States at the top that a Kind run is not a smoke-test pass and proves nothing about isolation.

#### `agent-operator/internal/policy/detect.go` (Modify)

- **Type / Scope**: Go, cluster probes (the file created in the API machinery list).
- **Proposed Changes**: Adds a NetworkPolicy-enforcement probe. What the API can show: the `networking.k8s.io` NetworkPolicy API is served on every cluster, so its presence shows nothing. The probe instead recognises known enforcers by signature: Cilium or Calico CRDs served; a `kindnet` DaemonSet in `kube-system` together with node `spec.providerID` starting `kind://`, with the kindnetd image tag compared against the build shipped in Kind v0.24.0 (tag format unverified). What the API cannot show: whether rules are in fact enforced. A CNI can be installed and misconfigured, and an unknown CNI has no signature. An unrecognised CNI is reported as "unknown", not "absent"; under `Auto` that is not effective, and an administrator who knows the CNI enforces declares `Enabled` (how `Enabled` plus "unknown" is treated for this one capability must be settled with the API machinery owner, since today "declared but not detected" is not effective). An optional active probe (two short-lived pods and a deny policy in the operator namespace, then one connection attempt) is the only real proof; it is off by default because it creates workloads.

#### `agent-operator/internal/policy/detect_test.go` (Modify)

- **Type / Scope**: Go unit test with fake clients.
- **Proposed Changes**: Cases for: Cilium CRDs present; kindnet DaemonSet at or after the v0.24.0 build; kindnet before it; no recognised CNI returns "unknown".

#### `agent-operator/internal/policy/capabilities.go` (Modify)

- **Type / Scope**: Go, rule table.
- **Proposed Changes**: Decision 86 baseline: the `kvm.available` requirement applies only when the selected RuntimeClass is declared `kernel: own`. Decision 85 baseline needs no change (the existing "Any `Agent`" rule already refuses). Under Decision 85 Option B or C this file gains the `allowUnenforcedNetwork` or namespace-label exception and the `NetworkPolicyNotEnforced` reason.

### Smoke test, images and internal distribution

Operator paths are relative to `agent-operator/` (location is Decision 11). None of them exists yet. The file list is written against the drafting baselines: Decision 70 Option A (one image per engine), Decision 16 Option A (Claude Code first), Decision 6 Option B. Zot hostnames may appear only in files under `deploy/internal/` and `.buildkite/`.

#### `agent-operator/images/operator/Dockerfile` (Create)

- **Type / Scope**: Container build, operator controller.
- **Proposed Changes**: Multi-stage build: Go builder stage, then a distroless static, non-root final stage holding the manager binary. Build arguments for target OS and architecture. No registry name in the file.

#### `agent-operator/images/bot/Dockerfile.base` (Create)

- **Type / Scope**: Container build, shared bot base (`bot-base`).
- **Proposed Changes**: LTS slim base; `git`, `ca-certificates`, `tini`; a non-root `agent` user with home `/home/agent` (the PVC mount point; no `subPath`, which Kata does not support). [REMOVED 2026-11-13: depended on T3 (T3 server layer, Node for the T3 server and T3 build context in the bot base image) — what the bot harness is needs a new decision]

#### `agent-operator/images/bot/Dockerfile.claude-code` (Create)

- **Type / Scope**: Container build, engine image for the smoke test.
- **Proposed Changes**: `FROM` the base by digest; installs a pinned version of the Claude Code CLI on `PATH`; records the engine version in an image label so `status.versions` can report it. First engine image built (Decision 16 baseline).

#### `agent-operator/images/bot/Dockerfile.hermes` (Create)

- **Type / Scope**: Container build, second engine image.
- **Proposed Changes**: `FROM` the base; installs Python 3.14 and a pinned Hermes with the `acp` extra; sets `HERMES_HOME` under `/home/agent`. Built after the smoke test passes, or first if Decision 16 goes to Option B. Read-only root filesystem behaviour for Hermes is unverified.

#### `agent-operator/images/bot/entrypoint.sh` (Create)

- **Type / Scope**: Shell script, PID 1 wrapper for every bot image (run under `tini`).
- **Proposed Changes**: Sets `HOME`; creates the home layout on first start; clones the workspace repository if absent; then [REMOVED 2026-11-13: depended on T3 (T3 server as bot harness) — what the bot harness is needs a new decision]. Prints no token or credential to the log.

#### `agent-operator/images/bot/.dockerignore` (Create)

- **Type / Scope**: Build context filter.
- **Proposed Changes**: Excludes everything except the Dockerfiles and the entrypoint, so no dev state or secrets file can enter an image.

#### `agent-operator/.buildkite/pipeline.yml` (Create)

- **Type / Scope**: CI pipeline for the operator repository.
- **Proposed Changes**: Steps: lint, `make manifests generate` with a clean-diff check, `make test`, kind e2e, hostname-scope check, then (branch builds only) build, sign and push of the operator and bot images, and a digest artifact. Registry credential and signing key are named Buildkite secrets; no value in the file. No step deploys. Validated against the Buildkite pipeline schema before commit.

#### `agent-operator/hack/build-images.sh` (Create)

- **Type / Scope**: Build script called by the pipeline and usable locally.
- **Proposed Changes**: Builds each image for the node architecture, tags `<branch>-<short commit>`, takes the registry from an environment variable (no default), writes `digests.json`.

#### `agent-operator/hack/sign-and-push.sh` (Create)

- **Type / Scope**: Publish script.
- **Proposed Changes**: Pushes by digest to the registry given in the environment and signs each digest with cosign using a key reference supplied by name. Refuses to run on `main` unless an explicit approval variable is set by a person.

#### `agent-operator/hack/check-internal-hostnames.sh` (Create)

- **Type / Scope**: Static check.
- **Proposed Changes**: Fails if the internal registry hostname pattern appears outside `deploy/internal/` and `.buildkite/`. Enforces G6 mechanically.

#### `agent-operator/hack/preflight.sh` (Create)

- **Type / Scope**: Read-only cluster checks.
- **Proposed Changes**: Runs the `get`, `describe` and `auth can-i` commands for pre-flight checks 2 to 9 and 13 and prints a pass, fail or unknown line per check. Creates nothing, reads no Secret data, and prints which checks need a person with node access (KVM, containerd trust). Run only after Simon approves cluster access.

#### `agent-operator/cosign.pub` (Create)

- **Type / Scope**: Public verification key.
- **Proposed Changes**: The public half of the signing key, referenced by the smoke `Agent`'s `image.verification` block. The private key stays in the vault and is referenced by name only.

#### `agent-operator/deploy/internal/argocd/agent-operator-smoke.yaml` (Create)

- **Type / Scope**: Argo CD `Application` (internal only).
- **Proposed Changes**: Source: the Entire-hosted repository, `targetRevision` the smoke branch (not `main`), path `deploy/internal/overlays/servers-com-smoke`. Manual sync, no prune, no self-heal. AppProject name to be confirmed in pre-flight check 8. Includes, as a comment block, the custom health check for `Agent` to be added to `argocd-cm` with approval.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/kustomization.yaml` (Create)

- **Type / Scope**: Kustomize overlay root.
- **Proposed Changes**: Pulls `config/default`, lists the files below, sets image digests, declares the three namespaces and the sync-wave annotations (CRDs, platform capability profile, operator, egress proxy, `OnePasswordItem` and `ProviderProfile`, `Agent`). [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision]

#### (removed file entry: servers.com capability profile in the smoke overlay)

[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (overlay manifest of that kind for our cluster) — how the capability profile is represented needs a new decision]

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/registry-patch.yaml` (Create)

- **Type / Scope**: Kustomize patch. The only manifest where a Zot hostname appears.
- **Proposed Changes**: Sets the generic `image.registry` / `image.rewrite` values for the operator Deployment and the platform capability profile's registry rewrite to our Zot host, and references the pull Secret by name. Same fields a customer sets for their own registry.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/pull-secret-onepassworditem.yaml` (Create)

- **Type / Scope**: `OnePasswordItem` for the registry pull credential.
- **Proposed Changes**: References the vault item by path (vault "Hedgehog Master Secrets", item name to be confirmed) and produces the pull Secret in each namespace that pulls. No value.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/onepassworditem.yaml` (Create)

- **Type / Scope**: `OnePasswordItem` objects for the model provider credential and the bot's API key.
- **Proposed Changes**: Two items by name only: the model credential, placed in `agent-egress` under the Decision 22 proxy-injection path (or the bot namespace under the environment path), and the `spec.auth` API key. Item names to be confirmed with Simon.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/providerprofile.yaml` (Create)

- **Type / Scope**: `ProviderProfile`.
- **Proposed Changes**: Type `anthropic`, model `claude-fable-5-2`, `credentials.secretRef` naming the synced Secret, `injection.mode` per Decision 22.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/agent-smoke.yaml` (Create)

- **Type / Scope**: The one `Agent` for the smoke test, namespace `agents-smoke`.
- **Proposed Changes**: `workload.mode: stateful`; supplied `storage.storageClassName` and size; engine Claude Code; `sandbox.provider: kata`; `exposure` and `auth` (API key) turned on explicitly; `webhooks` and `ingress.cloudflareTunnel` disabled; `approvalPolicy` gating shell; image by digest with the verification block; every schema-only group left at its default.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/egress-allowlist-patch.yaml` (Create)

- **Type / Scope**: Kustomize patch on the `Agent`.
- **Proposed Changes**: Sets `sandbox.network.egress` to `allowlist` with the model provider host and, if the workspace is cloned over the network, the git host. Kept as a separate patch so the allowlist is reviewed on its own.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/egress-proxy.yaml` (Create)

- **Type / Scope**: Reference to the egress proxy deployment in `agent-egress`.
- **Proposed Changes**: Pins the upstream Envoy image by digest (mirrored into the internal registry through the same rewrite). The proxy's own manifests belong to the operator part (Decision 8); this file only selects them for the overlay.

#### `agent-operator/test/e2e/e2e_suite_test.go` (Create)

- **Type / Scope**: Go e2e suite entry (kind).
- **Proposed Changes**: Brings up kind, loads the locally built operator image, installs CRDs and the operator, and runs the tests below. No Kata, no real engine, no network to a model provider.

#### `agent-operator/test/e2e/kind-config.yaml` (Create)

- **Type / Scope**: Minimal kind cluster configuration for CI e2e only.
- **Proposed Changes**: One node, default settings. The fuller local smoke path and its platform capability profile are in `test/kind/*` ([REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (sample manifest for Kind) — how the capability profile is represented needs a new decision]), owned by the Kind part (`.parts/23_kind.md`); if that part's configuration serves CI as well, this file is dropped in its favour.

#### `agent-operator/test/e2e/admission_test.go` (Create)

- **Type / Scope**: e2e tests for CUJ 5 and Decision 6 reporting.
- **Proposed Changes**: Applies invalid objects (`runtimeClassName: gvisor` under own-kernel, egress `allow-all`, FQDN egress without the capability, a non-default value in a schema-only group, `webhooks.enabled: true`) and asserts rejection with the field named. Asserts the `FieldNotEnforced` event for accepted schema-only groups.

#### `agent-operator/test/e2e/policy_render_test.go` (Create)

- **Type / Scope**: e2e tests for rendered children.
- **Proposed Changes**: Applies a valid `Agent` and asserts the StatefulSet, PVC template, default-deny policies in both directions, ServiceAccount with no token, and no Service while `exposure` is off. Asserts the Service and ingress allow rule appear when `exposure` is on.

#### `agent-operator/test/e2e/testdata/` (Create)

- **Type / Scope**: Manifests used by the e2e tests and by step 4 of the manual smoke script.
- **Proposed Changes**: Valid and invalid `Agent` samples with a neutral registry placeholder. No internal hostname.

#### `agent-operator/docs/smoke-test.md` (Create)

- **Type / Scope**: Runbook.
- **Proposed Changes**: Pre-flight checks, the numbered smoke script with evidence to capture, the negative checks, rollback, the guardrails, and the list of groups not enforced under Decision 6. States what a run without KVM does and does not prove.

#### `agent-operator/docs/internal-distribution.md` (Create)

- **Type / Scope**: Internal build and distribution notes.
- **Proposed Changes**: How images are built, tagged, signed and pinned; the hostname rule; how the overlay sets the generic registry values; no public publishing. Names the registry only by role ("internal registry"); the hostname stays in `deploy/internal/`.

#### (removed file entry)

[REMOVED 2026-11-13: depended on T3 (T3 fork build recipe for the T3 server in the bot image) — needs a new decision]

#### (removed file entry)

[REMOVED 2026-11-13: depended on T3 (T3 fork procedure for building and running the T3 server in a container) — needs a new decision]

### Desktop app file list

[REMOVED 2026-11-13: depended on T3 (every entry in this list was a file inside the T3 fork: provider driver packages for Hermes, OpenClaw and Prime Agent, driver registration, replay fixtures, the ElevenLabs VoiceSpeechProvider generalization, the Decision 9 baseline enforcement files, the pre-shared key change for Decision 63, the cluster bots view, bot image support in the fork) — the desktop app is a brand-new app unrelated to T3; its repository layout and file list need a new decision]

#### Mockup generation task (no file)

- **Type / Scope**: Task, not a file.
- **Proposed Changes**: Generate the mockups listed under "Mockups" with the Magnific recipe once Decision 93 is settled. Nothing is captured or uploaded before Simon's go-ahead.

### affectUI and connector screens

Written against these drafting baselines, none of which is a decision: Decision 90 Option C (affectUI for new surfaces only), Decision 91 Option B (Pro source in a private package), Decision 92 Option A (ToolHive objects through the operator's API), Decision 93 Option B (mockups from stand-ins now), Decision 94 Option A (state-driven orb). A path marked "unverified" does not exist yet and its neighbours were not checked.

[REMOVED 2026-11-13: depended on T3 (file paths inside the T3 fork) — the new desktop app's repository layout and file list need a new decision]

#### `packages/affect-ui-pro/` (Create, in a separate private repository; name and location unverified)

- **Type / Scope**: private package holding Pro-licensed affectUI `.tsx` files (Decision 91 Option B).
- **Proposed Changes**: holds the Pro items used by the new screens (Integration Picker, Integration Settings, Permission Request, Agent Crew, Voice Orb and the Agent and Settings screen parts, if they are Pro). [REMOVED 2026-11-13: depended on T3 (porting to the T3 fork's React Compiler and lint rules; the T3 fork as the consumer) — how the new desktop app consumes the package needs a new decision]

#### `agent-operator/internal/statusapi/connectors.go` (Create; path unverified, owned by the operator part)

- **Type / Scope**: operator HTTP endpoints for connector objects.
- **Proposed Changes**: list ToolHive server objects with conditions, and read and patch `MCPToolConfig`. Needed only under Decision 92 Option A. Requires RBAC for those kinds in `toolhive-system`.

#### Mockup task (no repository file)

- **Type / Scope**: Magnific generation; produces review images, not code. Nothing is committed.
- **Proposed Changes**: after the Magnific connector is authorised, generate the ten mockups in the Mockups table from the stand-in references (Decision 93 Option B), product reference `2487586` first, 16:9, with the folderReference. No affectUI capture or upload until the decision owner's go-ahead.

### Verification Plan

**Compilation / Build**

- Operator: `make build`; `make manifests generate` followed by a check that the git diff is empty; `docker build` of the operator and bot images for the node architecture.
- [REMOVED 2026-11-13: depended on T3 (T3 fork verification: `vp run typecheck`, `vp test run`, `vp run check:changed`, replay fixtures, the fork's test rules, `test-t3-app`) — the new desktop app's verification needs a new decision]

**Unit Tests**

- Operator: `make test` with envtest. Covers defaulting, CEL rules, capability checks in `internal/policy/`, rendering in `internal/render/` (golden files for StatefulSet, policies and proxy configuration), condition transitions, finalizer order, and the `FieldNotEnforced` reporting path.
  **Static Analysis and Linting**

- Operator: `golangci-lint run`; `helm lint`; `kubectl kustomize` on every overlay; the Zot-hostname grep; a pipeline schema check for `.buildkite/pipeline.yml`.
  **Test Coverage Requirement**

- Operator: every admission rule and every capability-check row has a passing and a failing case. Every rendered child object has a golden test. No percentage target.
- The voice-cannot-approve rules each get a server-level test.

**E2E / Integration**

- Operator on kind: `make test-e2e`. Kind has no Kata, so this covers admission and policy rendering only: CRDs install, a valid `Agent` renders the expected children under a kind platform capability profile [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision], the CUJ 5 objects are rejected. It does not prove isolation or egress enforcement.
- Optional local run on Kind: the full "run the smoke test locally on Kind" path, its kind configuration and its platform capability profile are specified in `.parts/23_kind.md`; the primary target stays servers.com.
- Operator on cluster: the smoke run below.
  **Manual smoke script**

Each step needs the previous one. Steps that change the cluster start only after Simon's approval in Infra's chat.

1.  Run the pre-flight checks. Record each result. Stop if check 1, 2, 3, 7 or 9 fails and no fallback is approved. _Evidence: pre-flight output._
2.  (CUJ 1) Confirm the Buildkite build of the smoke branch passed; copy the image digests into the overlay on the branch. _Evidence: build link, digests._
3.  (CUJ 1) Sync waves 0 to 3. Check CRDs, operator `Available`, proxy `Available`, [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (`Ready=True` check on it) — how the platform capability profile is checked needs a new decision]. _Evidence: `kubectl` output, Argo CD screenshot._
4.  (CUJ 5) Apply the two invalid `Agent` manifests from `test/e2e/testdata/`. Both must be rejected. _Evidence: the API server messages._
5.  (CUJ 2) Sync waves 4 and 5. Check the step 2 pass criteria. _Evidence: `Agent` status, pod RuntimeClass, guest and node kernel versions._
6.  (CUJ 2) Run the egress, DNS, Kubernetes API and credential negative checks from a shell in the bot, and the two inbound checks (no route while `exposure` is off; no access without the API key) from outside it. _Evidence: command output and the proxy deny log lines, with no secret values._
7.  (CUJ 3) On the Mini, [REMOVED 2026-11-13: depended on T3 (T3 fork dev build as the desktop app; adding the bot as a T3 remote environment) — how the new desktop app is started and connected to the bot needs a new decision]. The API key is entered by Simon or read from the vault by name; never pasted into the log. _Evidence: screenshot of the connected bot._
8.  (CUJ 3) Send the task. Capture streaming, the subagent work group if present, and the pending approval. Check `AwaitingApproval`. Click Approve. Capture completion and the diff. _Evidence: four screenshots, `Agent` status before and after._
9.  (CUJ 4) Speak a second task with push-to-talk. When the approval appears, say "approve". Confirm it is still pending. Click Approve. Confirm the spoken result. _Evidence: screen recording, thread event list._
10. Disconnect the Mini from the network during a running turn, wait, reconnect. The turn has continued or finished, and any approval is still pending. _Evidence: timeline before and after._
11. Record measured values: pod start time, VM overhead, [REMOVED 2026-11-13: depended on T3 (T3 server memory) — needs a new decision], time to first token. Leave the bot running or delete the `Agent` as Simon directs; do not remove CRDs.

---

## Reconciliation Against the Brief

This section compares the draft with `concepts_brief.md` (as updated on 13 Nov 2026 at 14:37, during drafting). A **contradiction** is a point where the brief decided something and the draft, or a fact found while drafting, says otherwise. An **addition** is something the draft decides that the brief did not raise and that changes the architecture, an external interface or a dependency. The draft was not changed to hide any of these. Each contradiction is tied to a decision for Simon.

### Contradictions

| #   | Brief says                                                                                                                                      | Draft or fact says                                                                                                                                                                                                      | Resolved by                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | "Prime Agent can be driven over ACP (`prime-agent --mode acp`)" (sections 2, 6, 8a)                                                             | No primary source confirms `--mode acp`. Confirmed modes are `--mode json` and `--mode rpc`, from E2B's documentation only.                                                                                             | Open Question; Decision 7              |
| 2   | "VoiceSpeechProvider abstraction" listed as new work (section 2)                                                                                | [REMOVED 2026-11-13: depended on T3 (T3's existing ElevenLabs VoiceSpeechProvider) — needs a new decision]                                                                                                              | Decisions 18, 61                       |
| 3   | "Hermes adapter", "OpenClaw adapter" as new adapters (section 2)                                                                                | [REMOVED 2026-11-13: depended on T3 (T3 provider driver policy and T3 MCP injection) — needs a new decision] OpenClaw's ACP bridge rejects per-session MCP servers.                                                     | Decision 7                             |
| 4   | "Secrets readable only by controller/gateway namespace; never mounted into Kata pods" (section 6)                                               | The engine needs a model credential; a Claude Code subscription login stores OAuth credentials on the PVC; native webhook receivers verify HMAC inside the guest; the brief's own Prime shim is a sidecar in the guest. | Decisions 22, 80                       |
| 5   | Same sentence                                                                                                                                   | `spec.auth`, webhook and tunnel Secrets are referenced from the `Agent`, which lives in a tenant namespace. ToolHive reads Secrets only from its own namespace.                                                         | Decision 95                            |
| 6   | "`spec.auth` … secretRef pointing to a key synced from 1Password" (6a)                                                                          | [REMOVED 2026-11-13: depended on T3 (T3 server session model) — needs a new decision]                                                                                                                                   | Decision 63                            |
| 7   | "allowed scopes per bot and per action" (6a)                                                                                                    | [REMOVED 2026-11-13: depended on T3 (T3 scope names) — needs a new decision]                                                                                                                                            | Decision 63                            |
| 8   | "default CNI kindnet does NOT enforce NetworkPolicy" (7a)                                                                                       | Kind v0.24.0 and later enforces standard NetworkPolicy out of the box, per its release notes. FQDN rules still need Cilium.                                                                                             | Decision 85                            |
| 9   | "Workload mode: StatefulSets by default" (section 6)                                                                                            | The survey calls kubernetes-sigs/agent-sandbox the "default control plane" and runs Kata through it.                                                                                                                    | Decision 3                             |
| 10  | "In-scope runtimes for implementation: E2B and OpenSandbox" (section 6)                                                                         | E2B caps continuous runtime at 24 hours and its volumes are in private beta, so it cannot hold an always-on bot with a persistent volume.                                                                               | Decision 2                             |
| 11  | "runtimeClassName: gVisor or Kata" (6a)                                                                                                         | The survey's own-kernel rule rejects gVisor as an isolation boundary.                                                                                                                                                   | Decision 4                             |
| 12  | "Effort: medium" and "ultra code mode" (sections 0, 4)                                                                                          | `--effort ultracode` sets the effort level to `xhigh`. The `ultracode` prompt keyword has no effect on agent-launched runs.                                                                                             | Decision 17                            |
| 13  | "model fallback chain: Fable, then Cursor, then others" (6a)                                                                                    | Cursor is an agent product, not a model behind the same engine. Claude Code accepts at most three fallback models.                                                                                                      | Decision 96                            |
| 14  | "Auth for webhook calls through the tunnel is API key ONLY … scoped per webhook" (6a)                                                           | The draft follows the brief: one key per webhook route. Two facts remain: some webhook senders cannot add a custom header, and `cloudflared` cannot check headers itself, so the check runs in the receiver.            | Decisions 80, 97                       |
| 15  | "A tunnel opens no inbound ports, so the air-gapped default stays intact" (6a)                                                                  | True for inbound. `cloudflared` needs direct outbound access to Cloudflare's edge, which is an exception to "egress only through the Envoy proxy".                                                                      | Decision 81                            |
| 16  | "lifecycle: idle suspend (scale to zero)" and "`spec.webhooks`" (6a)                                                                            | A suspended bot has no running receiver, so a webhook for it has nowhere to land.                                                                                                                                       | Decision 83                            |
| 17  | "verification order = source allowlist → API key header → provider HMAC …" (8a)                                                                 | Only OpenClaw has a native second credential. Hermes has none; OpenClaw hooks use a bearer token, not HMAC. The order can only be met by a receiver outside the engine.                                                 | Decision 80                            |
| 18  | "Envoy egress proxy … tool credentials injected at the proxy" with Cilium FQDN policy (section 6)                                               | With an explicit proxy, Cilium on the bot pod sees only the proxy, so the allowlist must live in the proxy. Injection into HTTPS needs TLS interception. Cilium's bundled Envoy has no credential-injection filter.     | Decision 8                             |
| 19  | "approvalPolicy … the enforcement point for the EGM decision gates" (6a)                                                                        | [REMOVED 2026-11-13: depended on T3 (T3 runtime modes) — needs a new decision] Hermes defaults to a model deciding. Prime Agent has no approval prompts.                                                                | Decision 13                            |
| 20  | "status conditions … gives the desktop app and Argo something to show and alert on" (6a)                                                        | An Argo CD health check maps to a small set of health states; `BudgetExceeded` and `AwaitingApproval` do not change health. Alerting on them needs notifications or metrics.                                            | Decision 35                            |
| 21  | "Config formats: … Prime = JSON (needs PVC, writable)" implying the others do not (section 6)                                                   | Hermes also writes back into its own `config.yaml`, so its rendered config is a seed copied to the PVC, not a read-only mount.                                                                                          | Stated in the plan; no decision needed |
| 22  | [REMOVED 2026-11-13: depended on T3 (T3 dev build state directory) — the brief no longer says this; only the `~/.t3/userdata` guardrail stands] | —                                                                                                                                                                                                                       | —                                      |
| 23  | Design artefacts live in this folder                                                                                                            | [REMOVED 2026-11-13: depended on T3 (the T3 fork's repository rules as a constraint on the product) — needs a new decision] Nothing here is committed.                                                                  | Decision 98                            |
| 24  | Survey: AWS options (EKS, Nitro, Lambda MicroVMs) and kinds `Architecture` / `Bot` / `EngineAdapter`                                            | Brief: no AWS; one main `Agent` CRD. The draft follows the brief.                                                                                                                                                       | Decision 11 for naming                 |

### Additions that change architecture, interfaces or dependencies

- [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — the brief says "platform capability profiles"; how the capability profile is represented needs a new decision]
- [REMOVED 2026-11-13: depended on T3 (T3 server inside every bot) — what the bot harness is needs a new decision]
- **A chart-installed baseline deny policy and an `egress-check` init container.** Cilium treats a pod with no selecting policy as allow-all, so creating the policy before the pod is not enough by itself.
- **A read-only operator status API** for the cluster bots view (drafting baseline for Decision 60). A new external interface.
- [REMOVED 2026-11-13: depended on T3 (T3 fork change to accept a pre-shared key) — needs a new decision]
- **ValidatingAdmissionPolicy** as the admission mechanism (drafting baseline for Decision 10). Needs a Kubernetes version that serves it.
- **A packaged agent gateway as a candidate for the egress proxy** (agentgateway, named inside Decision 8). A possible new dependency.
- **Push-to-talk for voice conversation.** [REMOVED 2026-11-13: depended on T3 (T3 dictation push-to-talk) — needs a new decision] The smoke test's step 4 needs it for conversation.
- **affectUI as a dependency**, with Pro-licensed source (Decisions 90, 91).

### Decisions raised by this reconciliation

#### Decision 95: Which namespaces may hold Secrets that an `Agent` references (OPEN)

Why this is open: the brief says Secrets are readable only by the controller and gateway namespace. The decided `auth`, `webhooks` and tunnel fields carry `secretRef`s on an `Agent` that lives in a tenant namespace.

|            | Option A: Operator namespace only                                                                                                                         | Option B: The `Agent`'s own namespace                                                                                      | Option C: Both, by kind of secret                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Every `secretRef` names a Secret in the operator or gateway namespace. The operator checks an allowlist of which `Agent` namespaces may use which Secret. | `secretRef`s resolve in the `Agent`'s namespace. The 1Password operator creates the Secret there.                          | Model and tool credentials stay in the operator namespace. API-key hashes, webhook HMAC keys and tunnel credentials may live in the `Agent`'s namespace. |
| Trade-offs | Matches the brief's sentence. Tenants cannot manage their own keys. The operator needs a cross-namespace grant model.                                     | Familiar Kubernetes behaviour. Anyone who can read Secrets in the tenant namespace reads the keys. Departs from the brief. | Keeps the highest-value secrets away from tenants. Two rules to explain and test.                                                                        |
| Fails when | A tenant needs to rotate a webhook key without operator-namespace access.                                                                                 | A tenant namespace's RBAC is loose; a bot's ServiceAccount is granted Secret read by mistake.                              | A secret's kind is ambiguous (for example a tool credential used by a webhook handler).                                                                  |

Drafting baseline: Option C. This is NOT a decision. Cost of switching: Option A adds a grant object and removes tenant-namespace reads from the operator's RBAC; Option B removes the cross-namespace reference code.

#### Decision 96: What "fallback chain: Fable, then Cursor, then others" means (OPEN)

Why this is open: a model chain inside one engine and a switch from one engine to another are different mechanisms, and only the first fits in `models.fallbackChain` as drafted.

|            | Option A: Model-level only                                                                                                                                                    | Option B: Engine-level fallback                                                                                                                                                               | Option C: Both, as two fields                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Mechanism  | `models.fallbackChain` lists provider-and-model pairs that the bot's one engine can call. "Cursor" means a model reached through a Cursor-compatible endpoint, if one exists. | When the primary engine's provider fails, the operator or harness hands the turn to a second engine (for example the Cursor agent CLI) in the same bot.                                       | `models.fallbackChain` for models; a separate `engine.fallback` list for engines. |
| Trade-offs | Works with the engines' own fallback settings (Claude Code allows at most three). Cannot use Cursor's agent as the fallback.                                                  | Matches "Cursor agents as fallback" in section 4 of the brief. Session state, approvals in flight and config do not carry across engines. Needs every fallback engine installed in the image. | Says what each list does. Largest schema and the most behaviour to test.          |
| Fails when | The outage is the provider behind every model in the chain.                                                                                                                   | A turn is half done when the engine switches; the second engine has no approval hook.                                                                                                         | The two lists disagree about order.                                               |

Drafting baseline: Option A. This is NOT a decision. Cost of switching: Option B or C adds an engine-switch path to the harness and more engines to each bot image (see Decision 70).

#### Decision 97: Tunnel webhook senders that cannot send an API key header (OPEN)

What is decided and not reopened here: auth for webhook calls through the tunnel is an API key only, in a header, one key per webhook, from a 1Password-backed `secretRef`, rotatable. The field is `ingress.cloudflareTunnel.routes[].apiKey`.

Why this is open: some webhook senders cannot add a custom header to their calls (GitHub was named from memory; unverified). For those senders the decided header check can never pass.

|            | Option A: Header only, no exception                                                                                                               | Option B: Key carried in the path for named routes                                                                                                 | Option C: A relay adds the header                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Every tunnel route requires the header. A sender that cannot set one cannot use the tunnel and must use an in-network route or a sender that can. | A route may set `apiKey.in: path`. The same per-webhook key is then an unguessable path segment. HMAC is still required on that route.             | The sender calls a small relay we control (for example a Cloudflare Worker), which checks the provider's signature and adds the per-webhook header before the tunnel. |
| Trade-offs | Exactly the decided shape. Some providers are excluded from tunnel use.                                                                           | Covers header-less senders with the same key and rotation. The key appears in access logs and proxy logs. Widens "header key" to "header or path". | Keeps the header-only rule at the bot. Adds a component outside the cluster that holds a key, and the brief defers Cloudflare-side auth features.                     |
| Fails when | A webhook Simon needs comes from a header-less sender and has no in-network path.                                                                 | Logs that record paths are readable by people who should not hold the key.                                                                         | The relay is misconfigured or its key leaks; it is outside the operator's control.                                                                                    |

Drafting baseline: Option A. This is NOT a decision. Cost of switching: Option B adds one enum field and a path-match mode in the receiver; Option C adds a relay deployment and its documentation, nothing in the CRD.

#### Decision 98: Where this design and its research notes live (OPEN)

Why this is open: the draft sits in an untracked folder, and [REMOVED 2026-11-13: depended on T3 (the T3 fork as the product repository and its rules) — needs a new decision].

|            | Option A: Keep here, uncommitted                                | Option B: Move to the operator repository                                                  | Option C: [REMOVED 2026-11-13: depended on T3 (commit in the T3 fork as an exception) — needs a new decision] |
| ---------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The folder stays untracked in the working tree.                 | The design moves to `agent-operator/docs/designs/` once Decision 11 fixes that repository. | —                                                                                                             |
| Trade-offs | No rule broken. Lives on one machine with no history or backup. | Versioned next to most of the code it describes.                                           | —                                                                                                             |
| Fails when | The Mini's disk is lost or the working tree is cleaned.         | [REMOVED 2026-11-13: depended on T3 (operator inside the T3 fork) — needs a new decision]  | —                                                                                                             |

Drafting baseline: Option A. This is NOT a decision. Cost of switching: none for the plan; only the file's location changes.

---

## Open Decision Points for Simon

Nothing below has been decided by this draft. Each item names the options as written in the body, where the full block (mechanism, trade-offs, failure conditions) is found by searching for "Decision N:". No option is ranked. The "drafting baseline" named in each block is only the option the file list was written against.

The list is numbered 1 to 48. The label in bold is the decision's ID as used in the body. IDs 1 to 22 match the list numbers; later IDs have gaps because section writers numbered new decisions from reserved ranges. Decision 71 was removed entirely on 2026-11-13. Option letters were not changed where an option was removed.

**How the desktop reaches a bot**

1.  **Decision 1: How the desktop app reaches a bot.** (A) [REMOVED 2026-11-13: depended on T3 (T3 server in the bot, desktop adds it as a remote environment) — needs a new decision]; (B) an operator-side ACP gateway that [REMOVED 2026-11-13: depended on T3 (the desktop's local T3 server as the caller) — needs a new decision] dials; (C) `kubectl exec` into the pod as the ACP command. Still stands with fewer options; the drafting baseline was removed. Decided since (Simon, 2026-11-13): the transport is Cloudflare Tunnel, and any bot-to-desktop API, if one is needed, will be designed in gRPC (see item 15); options B and C predate that and no replacement is proposed.
2.  **Decision 2: Which part of a bot runs where.** (A) the whole bot in the Kata-isolated StatefulSet pod [REMOVED 2026-11-13: unconfirmed "`kata` is the only provider built first" — needs a new decision]; (B) harness in the pod, tool execution in a remote E2B or OpenSandbox sandbox; (C) the whole bot inside the provider sandbox with the StatefulSet as a thin proxy.
3.  **Decision 3: Workload object.** (A) a StatefulSet rendered directly; (B) a kubernetes-sigs/agent-sandbox `Sandbox`; (C) chosen per provider.
4.  **Decision 4: Who may turn off the own-kernel rule (gVisor).** (A) the platform capability profile only [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision]; (B) a per-namespace override; (C) a per-`Agent` field with an audit condition.
5.  **Decision 5: `storage.storageClassName` omitted.** (A) reject at admission; (B) use the cluster default StorageClass; (C) [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (default named in a PlatformProfile field) — needs a new decision]. Still stands with fewer options.
6.  **Decision 6: Enforcement scope for the smoke test.** (A) every decided group enforced first; (B) a named subset enforced, the rest reported and restricted to defaults; (C) a named subset enforced, the rest accepted silently.
7.  **Decision 7: Adapter code for Hermes, OpenClaw and Prime Agent.** [REMOVED 2026-11-13: depended on T3 (all three options were T3 provider-driver constructs: generic ACP entry, ACP flavor package, native adapter in the fork) — needs a new decision]. Needs new options.
8.  **Decision 8: Egress proxy and TLS interception.** (A) a shared Envoy with host allowlisting and no interception; (B) a shared Envoy with TLS interception, body DLP and credential injection; (C) Cilium only for the smoke test, proxy later.
9.  **Decision 9: Rules that keep voice from approving.** (A) voice never resolves an approval; (B) a two-step spoken challenge shown on screen; (C) voice may decline but never approve. [REMOVED 2026-11-13: depended on T3 (each option's rule for the three T3-specific indirect paths) — needs a new decision]
10. **Decision 10: Admission mechanism.** (A) webhooks [REMOVED 2026-11-13: unconfirmed cert-manager — how the webhook certificate is issued needs a new decision]; (B) CEL rules plus ValidatingAdmissionPolicy, no webhook; (C) a hybrid.
11. **Decision 11: Operator repository, API group and kind names.** (A) a new standalone repository in Entire; (B) [REMOVED 2026-11-13: depended on T3 (a directory inside the T3 fork) — needs a new decision]; (C) an existing agent-operator repository if one exists. Sub-questions: the API group (`<api-group TBD>` or a Hedgehog-owned domain) and the kind name (`Agent` or the survey's `Bot` / `Architecture`). Still stands with fewer options.
12. **Decision 12: Where budgets are enforced.** (A) at the egress proxy or an LLM gateway; (B) in the harness [REMOVED 2026-11-13: depended on T3 (operator polling the bot's T3 server for usage) — needs a new decision]; (C) both. The drafting baseline was removed.
13. **Decision 13: Where `approvalPolicy` is enforced.** (A) engine-native hooks through the harness [REMOVED 2026-11-13: depended on T3 (T3 runtime mode pinned by the T3 managed policy file) — needs a new decision]; (B) choke points outside the engine (proxy and MCP gateway); (C) both layers. The drafting baseline was removed.
14. **Decision 14: Who verifies image signatures and provenance.** (A) the operator itself; (B) a cluster policy engine the operator configures; (C) both.
15. **DECIDED (was Decision 15, removed): Desktop-to-bot transport: Cloudflare Tunnel (Simon, 2026-11-13).** The former options (Gateway or Ingress with TLS, Tailscale, `kubectl port-forward`) are obsolete. Also **DECIDED: the bot-to-desktop API, if one is needed, will be designed in gRPC (Simon, 2026-11-13).** The API is not designed here.
16. **Decision 16: Engine for the smoke test.** (A) Claude Code; (B) Hermes; (C) both, in sequence.
17. **Decision 17: What "ultra code" maps to.** (A) `--effort ultracode`, which also raises effort to `xhigh`; (B) the `"ultracode": true` setting with effort left at medium; (C) the `ultracode` keyword per task, which has no effect on agent-launched runs.
18. **Decision 18: First two speech vendors.** [REMOVED 2026-11-13: depended on T3 / unconfirmed ElevenLabs as first vendor (every option was "ElevenLabs plus X") — needs a new decision]. Needs new options.
19. **Decision 19: MCP gateway in the smoke test.** (A) ToolHive plus OpenConnector; (B) ToolHive with one MCP server; (C) no gateway, schema only.
20. **Decision 20: Typed fields versus a pod template override.** (A) typed fields only; (B) an unrestricted `podTemplateOverrides`; (C) a restricted override that the operator re-asserts.
21. **Decision 21: Confirm the reconstructed "Alternatives Considered" reasons.** The brief has no "Alternatives Weighed" section; alternatives B to R were rebuilt from the brief and survey. Confirm or correct each reason. [REMOVED 2026-11-13: depended on T3 (Alternative A, "build a new desktop shell", was recorded as rejected in favour of the T3 fork; that is reversed) — needs a new decision]
22. **Decision 22: How the model credential reaches the engine.** (A) a placeholder key swapped at the proxy; (B) a short-lived per-bot key, mounted; (C) a mounted Secret as a documented exception.

**`Agent` CRD shape**

23. **Decision 30: What `lifecycle.maxRuntime` bounds.** (A) one turn; (B) one pod session; (C) two fields.
24. **Decision 31: What "required" means for groups with no safe constant default.** (A) present after defaulting, user writes only what has no safe constant; (B) user writes every group; (C) defaults from a per-namespace object [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (platform object as the source of defaults) — needs a new decision].
25. **Decision 35: How `AwaitingApproval`, `BudgetExceeded` and usage reach the status.** (A) the operator polls the harness [REMOVED 2026-11-13: depended on T3 (polling the T3 server) — needs a new decision]; (B) a reporter in the pod pushes; (C) an enforcement point outside the guest reports.
26. **Decision 36: How `scaling.vertical` changes a running bot.** (A) in-place resize; (B) [REMOVED 2026-11-13: unconfirmed VPA — needs a new decision]; (C) restart on change only. Still stands with fewer options.
27. **Decision 37: Default for `deletionPolicy.volume`.** (A) `Retain`; (B) `Snapshot`; (C) `Delete`.
28. **Decision 40: A capability a running bot depends on stops being effective.** (A) report only; (B) suspend the bot.
29. **Decision 95: Which namespaces may hold Secrets an `Agent` references.** (A) the operator namespace only; (B) the `Agent`'s own namespace; (C) both, by kind of secret.
30. **Decision 96: What "fallback chain: Fable, then Cursor" means.** (A) model-level only; (B) engine-level fallback; (C) both, as two fields.

**Desktop, voice and UI**

31. **Decision 60: Where the cluster bots view gets its data.** (A) the desktop reads the Kubernetes API; (B) a read-only operator status API; (C) [REMOVED 2026-11-13: depended on T3 (derived from already-added T3 environments) — needs a new decision]. Still stands with fewer options.
32. **Decision 61:** [REMOVED 2026-11-13: depended on T3 (T3's Realtime voice path that bypasses T3's VoiceSpeechProvider) — needs a new decision]. Needs new options.
33. **Decision 62: Where the voice session runs when the thread lives on a bot.** [REMOVED 2026-11-13: depended on T3 (all options rested on T3 environments, T3 servers or T3 peer links) — needs a new decision]. Needs new options.
34. **Decision 63: How the `spec.auth` API key is honoured by a bot.** Decided: scoped API key only, synced from 1Password, bearer token over TLS. [REMOVED 2026-11-13: depended on T3 (all three options were T3 fork changes or T3 token flows) — needs a new decision]. Needs new options. Any bot-to-desktop API, if one is needed, will be designed in gRPC (decided, see item 15).
35. **Decision 90: How affectUI is used in the desktop app.** That the UI is built from affectUI is decided. [REMOVED 2026-11-13: depended on T3 (all options were about replacing or restyling existing T3 screens) — needs a new decision]. Needs new options.
36. **Decision 91: Where Pro-licensed affectUI source lives.** (A) committed in the app's repository; (B) a private package or registry; (C) MIT components only for now.
37. **Decision 92: Which backend API the connector screens talk to.** (A) ToolHive objects through the Kubernetes API; (B) the OpenConnector HTTP API; (C) MCP tool calls through the gateway.
38. **Decision 93: affectUI captures for Magnific.** (A) capture first, then generate mockups; (B) generate from the existing stand-in references now and regenerate later; (C) skip Magnific mockups and review real screens.
39. **Decision 94: Voice Orb motion.** [REMOVED 2026-11-13: depended on T3 (T3's no-continuous-repaint rule was the premise) — needs a new decision]. Needs new options.

**Images, webhooks, Kind and housekeeping**

40. **Decision 70: Bot images.** (A) one image per engine on a shared base; (B) one image with every engine; (C) a base image with the engine installed onto the PVC at first start.
41. **Decision 80: Which component verifies webhook secrets.** (A) an operator-run receiver outside the bot pod; (B) the engine's native receiver; (C) split.
42. **Decision 81: Where `cloudflared` runs and how its outbound connection is allowed.** (A) a separate Deployment with direct egress; (B) a sidecar in the bot pod; (C) a separate Deployment with egress through the Envoy proxy.
43. **Decision 82: Where a webhook route gets its class, hostname and certificate.** (A) reuse the `exposure` fields; (B) [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (defaults on the PlatformProfile) — needs a new decision]; (C) new fields under `webhooks`. Still stands with fewer options; the drafting baseline was removed.
44. **Decision 83: A webhook arrives for a suspended bot.** (A) reject; (B) wake and rely on the sender's retry; (C) buffer and wake.
45. **Decision 85: A platform that cannot enforce default-deny NetworkPolicy.** (A) refuse; (B) warn, when the platform capability profile opts in; (C) refuse except in a development namespace.
46. **Decision 86: An `Agent` on a platform without KVM (typical Kind).** (A) tie the KVM check to the runtime class; (B) add a provider value; (C) Kind needs KVM.
47. **Decision 97: Tunnel webhook senders that cannot send an API key header.** One key per webhook in a header is decided. For senders that cannot set a header: (A) header only, no exception; (B) the key carried in the path for named routes; (C) a relay we control adds the header.
48. **Decision 98: Where this design and its research notes live.** (A) here, uncommitted; (B) in the operator repository; (C) [REMOVED 2026-11-13: depended on T3 (committed in the T3 fork as an exception) — needs a new decision]. Still stands with fewer options.

**New decisions opened by the excision** (no options are proposed here): what the desktop app is built on; what the bot harness is; how the platform capability profile is represented (object, field or config); the API group name.

**Facts to confirm before deciding** (from "Open Questions"): KVM on the servers.com nodes; Kata with the cluster's storage class; whether `prime-agent --mode acp` exists; whether `oomol-lab/open-connector` is the OpenConnector Simon means and whether its licence fits; whether a policy engine is already installed on the cluster; whether an agent-operator repository already exists in Entire.

---

<!-- Provenance: Indicates initial structural drafting via EGM. -->

_Drafted with EGM_
