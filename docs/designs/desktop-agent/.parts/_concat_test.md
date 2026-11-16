# Hedgehog Desktop Agent Shell + agent-operator (smoke test on servers.com)

- **Author:** Simon Smith
- **Status:** Draft (non-interactive single-pass draft; every open decision is listed at the end and none is settled by this document)
- **Date:** 2026-11-13

---

## Overview

This design covers two pieces of software and the one test that proves they work together.

1.  **The desktop shell.** The existing T3 Code fork at `/Users/edge/t3code` gains three new engines (Hermes, OpenClaw, Prime Agent over ACP), a vendor-neutral speech layer (the existing `VoiceSpeechProvider` service, generalized to more than one vendor) for speech-to-text and text-to-speech, and a view that lists bots running in a Kubernetes cluster. T3 Code already has threads, a timeline, a composer, approval rows, subagent work groups and a diff panel. No new shell is built.
2.  **agent-operator.** A Kubernetes operator that runs each agent as a long-lived bot: one StatefulSet with one persistent volume per bot, inside a kernel-isolated sandbox, with all outbound network traffic denied unless it is on an allowlist, and with secrets read from 1Password. Its main custom resource is `Agent`. Two supporting resources are `ProviderProfile` (model provider endpoints and credential references) and `PlatformProfile` (what the cluster's network plugin, runtimes and storage can and cannot do).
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
5.  **The decided CRD field list is large for a smoke test.** Seventeen field groups are required in the schema. The draft keeps every one in the schema, as decided, and separates "in the schema" from "enforced by a controller in the smoke test" so the test is reachable (Decision 6).
6.  **The brief describes desktop work that the fork has partly done already.** It asks for a new `VoiceSpeechProvider` abstraction; one exists and needs generalizing, not creating. It asks for a Prime Agent adapter over ACP; the fork's generic ACP driver can already run `prime-agent --mode acp` as a "Local ACP command" with no code, and the fork's own policy says a dedicated driver is written only for behaviour outside the ACP specification. The amount of adapter code that is needed is therefore an open decision, not a given (Decision 7).
7.  **Voice cannot approve directly today, but three indirect paths weaken that.** A typed or dictated message sent through the composer declines pending approvals before sending; a voice thread can answer another thread's questions; and a thread in the default `full-access` runtime mode never asks for approval at all, so a spoken task there runs ungated. "Voice never auto-approves" needs a rule for each (Decision 9).
8.  **Several named components are unverified for this use**: `/dev/kvm` on servers.com nodes, Kata with the cluster's storage class, ToolHive with OpenConnector, Envoy DLP alongside Cilium FQDN policy, and the meaning of "ultra code" mode. Each has a check in the Verification Plan that runs before anything is built on it.

## Goals

- **G1. Smoke test passes on the servers.com cluster.** All four steps in "Critical User Journeys" CUJ 1 to CUJ 4 pass on a branch overlay, with no change merged to `main`.
- **G2. One desktop app drives five engines.** The T3 fork can start a thread on Claude Code, Hermes, OpenClaw, Prime Agent (ACP) and Cursor, and each shows streamed output, approvals and, where the engine reports them, subagents.
- **G3. Voice is a front end only.** Speech-to-text and text-to-speech sit behind one `VoiceSpeechProvider` interface with at least two implementations. No code path lets a spoken utterance resolve an approval without a separate explicit confirmation by the user.
- **G4. The `Agent` CRD carries the full decided parameter set.** Every field group in section 6a of the brief is present and required, each with its one-line justification, plus every common pattern found in comparable systems.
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

## Critical User Journeys (CUJs)

### CUJ 1: Deploy the operator from our internal registry through Argo CD

- **Given**: The operator image and one engine image are built by Buildkite and pushed to our internal Zot registry on servers.com. The cluster has Cilium, Argo CD, the 1Password Connect server and the 1Password operator. A `PlatformProfile` describing the cluster exists. Simon has approved the cluster change in Infra's chat.
- **When**: An Argo CD `Application` that points at the branch overlay (not `main`) is synced.
- **Then**: The three CRDs are installed, the operator Deployment is `Available`, and the operator's own image was pulled through the same generic registry setting a customer would use (a registry prefix and a pull secret), with no Zot-specific code path.

### CUJ 2: Create one bot with isolation, storage, egress rules and secrets

- **Given**: CUJ 1 has passed. A `ProviderProfile` references a 1Password-backed Secret by name. A storage class name is known for the cluster.
- **When**: One `Agent` is applied with `workload.mode: stateful`, the storage class name, one engine (Claude Code or Hermes), the sandbox settings chosen in Decision 2, egress `deny-all` plus an allowlist containing the model provider's host, and the provider profile reference.
- **Then**: A StatefulSet with one pod and one bound PVC exists. The pod runs under the expected RuntimeClass. `status.conditions` shows `Ready=True`. From inside the bot, a request to an allowlisted host succeeds and a request to any other host fails. The model provider key is not present in the pod's environment or filesystem when the proxy-injection path is used.

### CUJ 3: Drive the bot from the desktop app with an explicit approval

- **Given**: CUJ 2 has passed. The T3 fork dev build is running on the Mac Mini against `~/.t3/dev` (never `~/.t3/userdata`).
- **When**: The user connects the app to the bot (mechanism per Decision 1), opens a thread, and sends a task that requires a gated action (for example a shell command covered by `approvalPolicy`).
- **Then**: The thread shows streamed progress, and a subagent work group if the engine spawns subagents. A pending approval row appears with Decline and Approve. The `Agent` shows `AwaitingApproval=True`. Nothing proceeds until the user clicks Approve. After approval the task completes and the changed files and diff are visible.

### CUJ 4: Issue the task by voice; voice cannot approve

- **Given**: CUJ 3 has passed. A `VoiceSpeechProvider` is configured.
- **When**: The user holds push-to-talk, speaks the task, and releases. Later, while the approval is pending, the user says "approve".
- **Then**: The live transcript appears while speaking and the task is sent as a normal turn. The spoken "approve" does not resolve the approval. At most it focuses the pending approval row, which still needs an explicit button press or an explicit typed or spoken confirmation that is itself shown as a separate confirmation step (Decision 9). When the task completes, the result is read back through text-to-speech.

### CUJ 5: A disallowed spec is rejected at admission

- **Given**: The cluster's `PlatformProfile` says FQDN egress is supported (Cilium) and own-kernel isolation is required.
- **When**: An `Agent` is applied with `runtimeClassName: gvisor`, or with `egress.mode: allow-all`.
- **Then**: The API server rejects the object. The message names the field and the rule. No StatefulSet is created.

### CUJ 6: A bot goes idle and is suspended, then resumed (post-smoke)

- **Given**: A running bot with `lifecycle.idleSuspendAfter` set.
- **When**: No turn runs for that duration, and later the user opens the bot in the desktop app.
- **Then**: The StatefulSet scales to zero, the PVC is kept, `Suspended=True` is set. On resume the pod returns with the same volume and the thread history is intact.

## Alternatives Considered

The brief has no "Alternatives Weighed" section. The entries below are reconstructed from decisions recorded in `concepts_brief.md` and from the verdicts in the survey. Each "Rejected by author" line restates a decision Simon already made; Simon should confirm that each reason is the one he had in mind (Decision 21). Choices that are still open are not here. They are in "Open Decision Points for Simon" with their options.

### Alternative A: Build a new desktop shell

- **Pros**: Free choice of framework. No inherited constraints from T3 Code's event-sourced orchestration. Voice could be designed in from the start.
- **Cons**: Rebuilds the thread, timeline, composer, approval, subagent work group, checkpoint and diff model that the fork already has. Loses the web and mobile clients and the remote connection layer.
- **Reason for Rejection**: Rejected by author: the T3 Code fork already has the thread/timeline/composer/approval/diff model, so the new work is three adapters and a speech layer, not a shell (brief, section 2).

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

---
