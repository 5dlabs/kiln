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

### Alternative O: Embed a connector provider's own UI (OpenConnector or Nango connect, auth or catalog widgets)

- **Pros**: Ready-made and polished. The provider maintains the connector list, the auth flows and the edge cases.
- **Cons**: A second visual language inside the app. The provider's widget decides what the user sees and when it changes. Ties the desktop app to one connector backend.
- **Reason for Rejection**: Rejected by author: never use a connector provider's own UI; every connector surface is built from affectUI components and talks to the provider headlessly through its API, SDK or MCP (brief, section 3).

### Alternative P: OAuth, OIDC, device-code or browser login for reaching bots

- **Pros**: Per-user identity, group-based access, single sign-on, no long-lived key to rotate.
- **Cons**: Needs an identity provider and a browser flow for headless agents. The T3 server has no OIDC login for environments. More moving parts before the first smoke test.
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
