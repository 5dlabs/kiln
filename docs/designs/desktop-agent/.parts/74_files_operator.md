### agent-operator: controllers, rendering, sandbox, egress, secrets, MCP, budgets, approvals, packaging

Written against these drafting baselines (none is a decision): Decision 2 Option A (whole bot in the Kata pod; `opensandbox` and `e2b` are stubs), Decision 3 Option A (StatefulSet rendered directly), Decision 8 Option A (shared Envoy, no TLS interception, reverse routes for credential injection), Decision 22 Option A (placeholder key plus proxy swap), Decision 19 Option B (ToolHive with one MCP server), Decision 12 Option B (meter in the harness, stop by suspend), Decision 13 Option A (engine-native approvals pinned through the T3 managed policy). The desktop credential step follows whatever baseline Decision 63 states. Paths are relative to `agent-operator/`. API types, the two profile controllers, images, `deploy/internal/`, `.buildkite/`, `test/e2e/`, and the webhook and tunnel renderers are listed by their owning parts.

#### `cmd/main.go` (Create)

- **Type / Scope**: Go entry point; manager wiring.
- **Proposed Changes**: Builds the controller-runtime manager: scheme registration for the three kinds plus Cilium, Gateway API, VolumeSnapshot and ToolHive types where their CRDs exist; leader election; metrics and health endpoints; flags `--watch-namespaces`, `--operator-namespace`, `--egress-proxy-service`, feature gates. Registers the `Agent` controller and the sandbox provider registry.

#### `go.mod` (Create)

- **Type / Scope**: Go module definition.
- **Proposed Changes**: Declares the module and pins controller-runtime, client-go, the Cilium API types, Gateway API, external-snapshotter client types and the ToolHive API types. No secrets-backend SDK and no cloud SDK appear here; that absence is the check that the operator never calls a backend directly.

#### `Makefile` (Create)

- **Type / Scope**: Build and test targets.
- **Proposed Changes**: Standard kubebuilder targets: `generate`, `manifests`, `test` (envtest), `lint`, `docker-build` with `IMG` and a generic `REGISTRY` variable (no default host), `helm-package`. Needed so Buildkite and a developer run the same commands.

#### `PROJECT` (Create)

- **Type / Scope**: kubebuilder project metadata.
- **Proposed Changes**: Records domain `kaseonedge.dev`, group `agents`, version `v1alpha1` and the three kinds so kubebuilder scaffolding and markers keep working. Changes if Decision 11 renames the group.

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
- **Proposed Changes**: Builds the pod template: RuntimeClass, one PVC mounted once at `/data` (no `subPath`, which Kata does not support), environment (`T3CODE_HOME`, `HOME`, proxy variables, OTLP variables, engine variables), the `egress-check` and config-copy init containers, probes on `/.well-known/t3/environment`, security context, config hash annotations. Re-asserts operator-owned security fields after any user override. Golden-file tests per engine.

#### `internal/render/service.go`, `service_test.go` (Create)

- **Type / Scope**: Headless and client Services.
- **Proposed Changes**: Headless Service always; ClusterIP client Service on port 3773 only when `exposure` is on.

#### `internal/render/rbac.go`, `rbac_test.go` (Create)

- **Type / Scope**: Per-bot ServiceAccount, Role, RoleBinding.
- **Proposed Changes**: Renders the identity from `spec.identity`. The Role is empty by default and the token is not mounted. Tests assert that no rule is added unless the spec asks for it.

#### `internal/render/networkpolicy.go`, `networkpolicy_test.go` (Create)

- **Type / Scope**: Default-deny NetworkPolicy.
- **Proposed Changes**: Renders deny for both directions, plus ingress rules only for the gateways behind `exposure` (webhook and tunnel rules are appended by the webhooks part's renderers through a shared rule list). Tests assert an Agent with everything off yields a policy with no allow rules.

#### `internal/render/ciliumnetworkpolicy.go`, `ciliumnetworkpolicy_test.go` (Create)

- **Type / Scope**: CiliumNetworkPolicy for the bot.
- **Proposed Changes**: Renders the DNS rule limited to in-cluster names, the allow to this bot's proxy listener port, and the allow to the MCP gateway Service. Renders `toFQDNs` rules only in the mode without an explicit proxy. Skipped, with a condition, when the `PlatformProfile` does not report Cilium.

#### `internal/render/pdb.go`, `pdb_test.go` (Create)

- **Type / Scope**: PodDisruptionBudget.
- **Proposed Changes**: Rendered only when `rollout.podDisruptionBudget.enabled` is true, because a budget on one replica blocks node drains.

#### `internal/render/engineconfig.go`, `engineconfig_test.go` (Create)

- **Type / Scope**: Engine config ConfigMaps.
- **Proposed Changes**: One renderer per engine: Hermes YAML (copied to the PVC by an init container because Hermes writes to it), OpenClaw JSON5 (read-only mount with `OPENCLAW_CONFIG_READONLY=1`), Prime JSON (copied to a writable path), Claude Code managed settings JSON (read-only under `/etc/claude-code/`). Each maps `models`, `approvalPolicy`, `budgets.maxConcurrentSubagents`, `mcp` and the placeholder key plus proxy base URL into the engine's own keys. Never emits a secret value.

#### `internal/render/t3policy.go`, `t3policy_test.go` (Create)

- **Type / Scope**: T3 managed policy ConfigMap.
- **Proposed Changes**: Renders `/etc/t3code/policy.json`: `limits.clients` including `remote` (without it the server stays on loopback), `limits.maxRuntimeMode` from `approvalPolicy`, `limits.telemetry: false`, allowed drivers, and locked provider launch settings (absolute binary path, pinned environment such as the base URL). This is the file that makes Decision 13 Option A a gate.

#### `internal/render/exposure.go`, `exposure_test.go` (Create)

- **Type / Scope**: Desktop HTTPRoute or Ingress.
- **Proposed Changes**: Renders the route chosen by `exposure` and the profile, with WebSocket support and forwarded headers preserved. Nothing is rendered when `exposure` is off, which is the default.

#### `internal/render/snapshot.go`, `snapshot_test.go` (Create)

- **Type / Scope**: VolumeSnapshot objects.
- **Proposed Changes**: Builds a snapshot of the bot PVC with the profile's snapshot class and retention labels. Owner reference is omitted when `deletionPolicy` is `Retain`.

#### `internal/render/labels.go`, `labels_test.go` (Create)

- **Type / Scope**: Shared labels, annotations, owner references.
- **Proposed Changes**: One place for the `agents.kaseonedge.dev/*` labels, tenancy labels from `spec.tenancy`, the `managed` label the baseline deny policy selects on, and config hash computation.

#### `internal/sandbox/provider.go` (Create)

- **Type / Scope**: Provider interface and capability types.
- **Proposed Changes**: Declares `Provider` (`Capabilities`, `Validate`, `Render`, `EnsureRemote`, `Suspend`, `Resume`, `Delete`, `Status`) and the `Capabilities` struct. Documents the mapping rule: a provider that cannot honor own kernel or deny-all returns a field error, never a weaker result.

#### `internal/sandbox/kata.go`, `kata_test.go` (Create)

- **Type / Scope**: `kata` provider (implemented).
- **Proposed Changes**: Validates the RuntimeClass against the `PlatformProfile` (kernel attribute, KVM declared, storage class listed), contributes the RuntimeClass and the optional MTU init container to the pod, and reports status from the pod. `EnsureRemote` is a no-op.

#### `internal/sandbox/opensandbox.go`, `e2b.go` (Create)

- **Type / Scope**: Provider stubs.
- **Proposed Changes**: Declare capabilities from the provider table and return `ProviderNotImplemented` from `Validate`. They exist so the interface is shaped by three providers, not one. They become real clients if Decision 2 moves to Option B or C.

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
- **Proposed Changes**: Maps `spec.approvalPolicy` to the T3 runtime mode and engine permission settings, and mirrors the harness's pending-request state into `AwaitingApproval`. Writes the audit log line for each request and answer.

#### `internal/t3client/client.go`, `client_test.go` (Create)

- **Type / Scope**: Client for the bot's T3 server.
- **Proposed Changes**: Reads the environment descriptor for readiness and versions, reads pending-request state and usage, and performs the desktop credential step in the way Decision 63's baseline defines. Usage and pending-request endpoints are unverified and may need a small addition on the T3 side.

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
- **Proposed Changes**: Envoy Deployment and Service, bootstrap config that loads per-bot listeners from the operator's ConfigMap, the canary Service used by `egress-check`, the proxy's own NetworkPolicy and `toFQDNs` backstop, and Secret file mounts. An optional CA issuer template is present and disabled; it is used only under Decision 8 Option B.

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
