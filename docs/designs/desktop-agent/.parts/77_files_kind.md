Files for the Kind part. Paths are relative to the operator repository root (location is Decision 11). Written against the drafting baselines of Decision 85 (Option A: refuse) and Decision 86 (Option A: the KVM check follows the selected class). None of these files is used by the servers.com smoke test.

#### `agent-operator/test/kind/kind-config.yaml` (Create)

- **Type / Scope**: YAML, Kind cluster config (`kind.x-k8s.io/v1alpha4`), stock kindnet variant.
- **Proposed Changes**: One control-plane node and one worker; `extraPortMappings` from host ports to the node that runs the ingress controller; a containerd config patch that sets the registry `config_path` so a local registry can be added without recreating the cluster. Requires Kind v0.24.0 or later, because older kindnet does not enforce NetworkPolicy; the minimum version is stated in a comment and checked by `hack/kind-up.sh`.

#### `agent-operator/test/kind/kind-cilium-config.yaml` (Create)

- **Type / Scope**: YAML, Kind cluster config, Cilium variant.
- **Proposed Changes**: Same as the stock file plus `networking.disableDefaultCNI: true`. Nodes stay `NotReady` until Cilium is installed, which `hack/kind-up.sh` does. Kept as a separate file, not a patch, so each variant can be read on its own.

#### `agent-operator/config/samples/platformprofile_kind.yaml` (Create)

- **Type / Scope**: YAML, sample `PlatformProfile` named `default` for stock Kind.
- **Proposed Changes**: `networkPolicy: Enabled`; `fqdnEgress`, `l7Policy` and `egressGateway` `Disabled`; one `runc` class declared `kernel: shared` with storage class `standard`; `requireOwnKernel: false`; snapshots and Gateway API `Disabled`; `kvm.available: false`; `registry.rewrite.prefix` for the local registry, commented out by default. A header comment says the profile is dev-only and must not be applied to a shared cluster.

#### `agent-operator/config/samples/platformprofile_kind_cilium.yaml` (Create)

- **Type / Scope**: YAML, sample `PlatformProfile` named `default` for Kind with Cilium.
- **Proposed Changes**: As the stock profile, with `fqdnEgress: Enabled`, `l7Policy: Auto` and `exposure.gatewayAPI: Auto`. The own-kernel relaxation and the `runc` class are unchanged, because Cilium does not change the node's isolation.

#### `agent-operator/config/samples/agent_kind.yaml` (Create)

- **Type / Scope**: YAML, sample `Agent` for Kind.
- **Proposed Changes**: The servers.com sample with the Kind differences only: `storage.storageClassName: standard`, `sandbox.isolation.runtimeClassName: runc`, an egress `allowlist` given as IP ranges, and a commented domain-name allowlist for the Cilium variant. `exposure`, `webhooks` and `ingress` stay off. References a provider Secret by name; contains no secret value.

#### `agent-operator/hack/kind-up.sh` (Create)

- **Type / Scope**: Shell script, developer tooling. Described only; not written in this design.
- **Proposed Changes**: Takes a variant argument (`stock` or `cilium`). Checks the Kind version, creates the cluster from the matching config, installs Cilium for the Cilium variant, creates the `runc` RuntimeClass, optionally starts a local registry container on the Kind network and writes its containerd host entry on each node, applies the matching `PlatformProfile`, and installs the operator Helm chart with the generic `image.registry` value. Refuses to run against any kubectl context whose name does not start with `kind-`.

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
