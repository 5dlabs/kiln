# Hedgehog Desktop Agent Shell + agent-operator (smoke test on servers.com)

- **Author:** Simon Smith
- **Status:** Draft (non-interactive single-pass draft; every open decision is listed at the end and none is settled by this document)
- **Date:** 2026-11-13

---

## Overview

This design covers two pieces of software and the one test that proves they work together.

1.  **The desktop shell.** The existing T3 Code fork at `/Users/edge/t3code` gains three new engines (Hermes, OpenClaw, Prime Agent over ACP), a vendor-neutral speech layer (the existing `VoiceSpeechProvider` service, generalized to more than one vendor) for speech-to-text and text-to-speech, and a view that lists bots running in a Kubernetes cluster. T3 Code already has threads, a timeline, a composer, approval rows, subagent work groups and a diff panel. No new shell is built.
    New screens, including the connector screens, are built from affectUI components (https://www.affectui.com/). "Effect UI" in earlier notes means affectUI; it is not T3 Code's own UI.
2.  **agent-operator.** A Kubernetes operator that runs each agent as a long-lived bot: one StatefulSet with one persistent volume per bot, inside a kernel-isolated sandbox, air-gapped by default (no inbound and no outbound traffic unless explicitly allowed), and with secrets read from 1Password. The desktop app authenticates to a bot with a scoped API key. Inbound webhooks and a Cloudflare Tunnel are opt-in and off by default. Its main custom resource is `Agent`. Two supporting resources are `ProviderProfile` (model provider endpoints and credential references) and `PlatformProfile` (what the cluster's network plugin, runtimes and storage can and cannot do).
3.  **The smoke test.** One `Agent` on our own cluster at servers.com, driven from the desktop app's dev build: send a task, watch streamed progress and subagents, get a pending approval, approve it by an explicit action, see the task finish. Voice can issue the task and read back the result. Voice cannot approve.

The document is written for an implementer who has not seen the brainstorm. Section "Detailed Implementation Plan" lists every file. Section "Open Decision Points for Simon" lists every choice this draft did not make.

## The Problem

Simon runs several agent engines (Claude Code, Hermes, OpenClaw, Prime Agent, and Cursor as a fallback) and wants to drive all of them from one desktop app on the Mac Mini, by keyboard or by voice, with approval gates, visible subagents and diffs. He also wants those engines to run as long-lived bots on our own Kubernetes cluster with real isolation: each bot gets its own guest kernel, cannot reach the network except through an allowlist, and never holds tool credentials it does not need.

The parts exist but are not connected:

- The T3 Code fork has eleven registered provider drivers (Codex, Claude, Cursor, Grok, Fx, OpenCode, Antigravity, Kiro, Pi, Muse and a generic ACP registry driver). It has no entry for Hermes, OpenClaw or Prime Agent. A `VoiceSpeechProvider` service already exists in the fork (`apps/server/src/voice/VoiceSpeechProvider.ts`), but it has one implementation (ElevenLabs), its configuration type is the ElevenLabs settings type, and a second voice path (Realtime) bypasses it.
- The cluster on servers.com has Cilium, Argo CD and a Zot registry. Nothing on it runs an agent.
- The operator exists as a research survey (`agent_operator_survey_page.tsx.txt`) and a list of decisions (`concepts_brief.md`), not as a specified API.

**Weak points in the inputs that this draft had to work around.** They are stated here first because the rest of the plan depends on them.

1.  **The brief does not say how the desktop app reaches a bot.** "Desktop app connects to that bot" has at least three different mechanisms with different amounts of new code. This is the largest open decision (Decision 1).
2.  **StatefulSet bots and remote sandbox providers pull in different directions.** A StatefulSet with a PVC is a pod. E2B and OpenSandbox are APIs that create sandboxes somewhere else. The brief lists both as in scope without saying which part of a bot lives where (Decision 2).
3.  **gVisor is listed as a `runtimeClassName` value, but the survey's own-kernel policy rejects gVisor as an isolation boundary.** The draft resolves the mechanics through `PlatformProfile`, but who may turn the own-kernel rule off is a policy decision (Decision 4).
4.  **The survey leans on AWS options** (EKS, Nitro Sandboxes, Lambda MicroVMs). Hedgehog uses no AWS. Those rows are dropped from this design; they are not provider values in the CRD.
5.  **The decided CRD field list is large for a smoke test.** Section 6a of the brief now lists twenty-one required field groups (the original seventeen plus the air-gapped network posture, `webhooks`, `ingress.cloudflareTunnel` and `auth`, all added on 13 Nov 2026). The draft keeps every one in the schema, as decided, and separates "in the schema" from "enforced by a controller in the smoke test" so the test is reachable (Decision 6).
6.  **The brief describes desktop work that the fork has partly done already.** It asks for a new `VoiceSpeechProvider` abstraction; one exists and needs generalizing, not creating. It asks for a Prime Agent adapter over ACP; the fork's generic ACP driver can already run `prime-agent --mode acp` as a "Local ACP command" with no code, and the fork's own policy says a dedicated driver is written only for behaviour outside the ACP specification. The amount of adapter code that is needed is therefore an open decision, not a given (Decision 7).
7.  **Voice cannot approve directly today, but three indirect paths weaken that.** A typed or dictated message sent through the composer declines pending approvals before sending; a voice thread can answer another thread's questions; and a thread in the default `full-access` runtime mode never asks for approval at all, so a spoken task there runs ungated. "Voice never auto-approves" needs a rule for each (Decision 9).
8.  **The decided API key does not match how the T3 server authenticates.** The brief decides that the desktop app authenticates to a bot with a scoped API key synced from 1Password. The T3 server issues its own bearer sessions and has no way to accept a key created elsewhere. Something has to bridge the two (Decision 63).
9.  **The air-gapped default makes the smallest valid bot unreachable and unable to call a model.** That is the intended default, but it means the smoke test must turn on an egress allowlist, `exposure` and `auth` explicitly, and a Kind cluster with its stock network plugin cannot enforce the default at all (Decision 85).
10. **affectUI is a second component kit inside a fork that already has one.** The fork has its own primitives, a lint rule against restyling them, a React Compiler rule and a ban on continuously repainting animations. Some affectUI components are Pro-licensed source. How the kit enters the fork is open (Decisions 90 and 91).
11. **Several named components are unverified for this use**: `/dev/kvm` on servers.com nodes, Kata with the cluster's storage class, ToolHive with OpenConnector, Envoy DLP alongside Cilium FQDN policy, and the meaning of "ultra code" mode. Each has a check in the Verification Plan that runs before anything is built on it.

## Goals

- **G1. Smoke test passes on the servers.com cluster.** All four steps in "Critical User Journeys" CUJ 1 to CUJ 4 pass on a branch overlay, with no change merged to `main`.
- **G2. One desktop app drives five engines.** The T3 fork can start a thread on Claude Code, Hermes, OpenClaw, Prime Agent (ACP) and Cursor, and each shows streamed output, approvals and, where the engine reports them, subagents.
- **G3. Voice is a front end only.** Speech-to-text and text-to-speech sit behind one `VoiceSpeechProvider` interface with at least two implementations. No code path lets a spoken utterance resolve an approval without a separate explicit confirmation by the user.
- **G4. The `Agent` CRD carries the full decided parameter set.** Every field group in section 6a of the brief is present and required, each with its one-line justification, plus every common pattern found in comparable systems.
- **G8. Air-gapped by default.** A bot created with defaults has default-deny network policy in both directions, no exposure, no webhooks and no tunnel. Every opening is an explicit field.
- **G9. One authentication mode.** The desktop app reaches a bot with a scoped API key sent as a bearer token over TLS. The CRD has no OAuth, OIDC, device-code or browser login.
- **G10. Connector screens are ours.** Catalog, connect and auth flow, account list, status and permissions are built from affectUI components and talk to connector backends through an API, SDK or MCP. No connector provider's own UI widget is embedded.
- **G11. Kind is a supported local and dev cluster type** with its own `PlatformProfile`, and the deployment documents describe an optional local run. The primary target stays servers.com.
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
- Building a new desktop shell or changing T3 Code's orchestration core.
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
- **OpenClaw and ACP**: OpenClaw's ACP bridge rejects per-session MCP servers, and its documentation says T3 Code threads cannot use the bridge because T3 injects a per-session MCP server. Whether a T3-side workaround exists is unknown.
- **Hermes subagents over ACP**: Hermes reports subagents on its HTTP API. How delegation appears over ACP is undocumented.
- **OpenConnector**: research identified it as `oomol-lab/open-connector`, under a modified Apache-2.0 licence that restricts offering it as a hosted service. Is this the project Simon means, and does the licence allow our use?
- **ToolHive on Kubernetes**: its `permissionProfile` setting is ignored on Kubernetes, so MCP server isolation must come from our own network policy. Confirm on the installed version.
- **1Password operator and StatefulSets**: automatic restart on secret change is documented for Deployments only. The plan assumes agent-operator restarts its own StatefulSets; confirm the operator does not also try.
- **Signature enforcement**: Zot stores and reports signature trust but does not block pulls of unsigned images. Enforcement needs a policy engine or the operator itself (Decision 14). Is a policy engine already installed on the cluster?
- **Envoy build**: Cilium's bundled Envoy does not include the credential-injection filter. Credential injection needs a separate Envoy or a packaged gateway (Decision 8).
- **"Ultra code" versus "effort: medium"**: research found `ultracode` is a Claude Code setting that turns on dynamic multi-agent workflows. Enabling it with `--effort ultracode` also sets the effort level to `xhigh`, which conflicts with the brief's "effort: medium" (Decision 17).
- **Spoken turns and pending approvals**: a message sent through the web composer declines pending approvals before sending. Whether a server-side spoken turn does the same was not confirmed in code (Decision 9).
- **Prior agent-operator code**: the survey says Kata is "already in agent-operator", which implies an existing repository. None was found on this machine. Does one exist in Entire (Decision 11)?
- **Mac Mini reachability**: the Mini drops off the network at times. The network path chosen in Decision 15 has to tolerate that.

## Critical User Journeys (CUJs)

### CUJ 1: Deploy the operator from our internal registry through Argo CD

- **Given**: The operator image and one engine image are built by Buildkite and pushed to our internal Zot registry on servers.com. The cluster has Cilium, Argo CD, the 1Password Connect server and the 1Password operator. A `PlatformProfile` describing the cluster exists. Simon has approved the cluster change in Infra's chat.
- **When**: An Argo CD `Application` that points at the branch overlay (not `main`) is synced.
- **Then**: The three CRDs are installed, the operator Deployment is `Available`, and the operator's own image was pulled through the same generic registry setting a customer would use (a registry prefix and a pull secret), with no Zot-specific code path.

### CUJ 2: Create one bot with isolation, storage, egress rules and secrets

- **Given**: CUJ 1 has passed. A `ProviderProfile` references a 1Password-backed Secret by name. A storage class name is known for the cluster.
- **When**: One `Agent` is applied with `workload.mode: stateful`, the storage class name, one engine (Claude Code or Hermes), the sandbox settings chosen in Decision 2, egress `deny-all` plus an allowlist containing the model provider's host, the provider profile reference, and `exposure` and `auth` (scoped API key) turned on explicitly because both are off by default.
- **Then**: A StatefulSet with one pod and one bound PVC exists. The pod runs under the expected RuntimeClass. `status.conditions` shows `Ready=True`. From inside the bot, a request to an allowlisted host succeeds and a request to any other host fails. The model provider key is not present in the pod's environment or filesystem when the proxy-injection path is used.

### CUJ 3: Drive the bot from the desktop app with an explicit approval

- **Given**: CUJ 2 has passed. The T3 fork dev build is running on the Mac Mini against `~/.t3/dev` (never `~/.t3/userdata`).
- **When**: The user connects the app to the bot (mechanism per Decision 1, authenticated with the scoped API key per Decision 63), opens a thread, and sends a task that requires a gated action (for example a shell command covered by `approvalPolicy`).
- **Then**: The thread shows streamed progress, and a subagent work group if the engine spawns subagents. A pending approval row appears with Decline and Approve. The `Agent` shows `AwaitingApproval=True`. Nothing proceeds until the user clicks Approve. After approval the task completes and the changed files and diff are visible.

### CUJ 4: Issue the task by voice; voice cannot approve

- **Given**: CUJ 3 has passed. A `VoiceSpeechProvider` is configured.
- **When**: The user holds push-to-talk, speaks the task, and releases. Later, while the approval is pending, the user says "approve".
- **Then**: The live transcript appears while speaking and the task is sent as a normal turn. The spoken "approve" does not resolve the approval. At most it focuses the pending approval row, which still needs an explicit button press or an explicit typed or spoken confirmation that is itself shown as a separate confirmation step (Decision 9). When the task completes, the result is read back through text-to-speech.

### CUJ 5: A disallowed spec is rejected at admission

- **Given**: The cluster's `PlatformProfile` says FQDN egress is supported (Cilium) and own-kernel isolation is required.
- **When**: An `Agent` is applied with `runtimeClassName: gvisor`, or with `egress.mode: allow-all`.
- **Then**: The API server rejects the object. The message names the field and the rule. No StatefulSet is created. (Under the drafting baseline for Decision 10, checks that compare an `Agent` with its `PlatformProfile` need a ValidatingAdmissionPolicy or a webhook; CRD-embedded rules alone cannot do them.)

### CUJ 7: A bot with defaults is air-gapped

- **Given**: An `Agent` applied with no `exposure`, no `webhooks`, no tunnel and egress `deny-all` with an empty allowlist.
- **When**: Something inside the cluster tries to connect to the bot, and the bot tries to connect to any host.
- **Then**: Both fail. The bot has no Ingress, HTTPRoute or tunnel. A request to an exposed bot without the API key is refused.

### CUJ 6: A bot goes idle and is suspended, then resumed (post-smoke)

- **Given**: A running bot with `lifecycle.idleSuspendAfter` set.
- **When**: No turn runs for that duration, and later the user opens the bot in the desktop app.
- **Then**: The StatefulSet scales to zero, the PVC is kept, `Suspended=True` is set. On resume the pod returns with the same volume and the thread history is intact.
