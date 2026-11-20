### Kind as a supported local and dev cluster type

Kind (Kubernetes in Docker) runs each cluster node as a Docker container. It is a supported local and dev cluster type with its own `PlatformProfile`. The primary smoke-test target stays the servers.com cluster.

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
| Ingress / Gateway API     | No controller, no Gateway API CRDs                                                                       | An ingress controller plus `extraPortMappings` to reach it from the host; Gateway API CRDs plus a controller (Cilium can serve both; unverified on Kind)                                                                                                  | `exposure`, `webhooks` and `ingress` routes that need a missing class are rejected                                                                                                  |
| GPU                       | None                                                                                                     | Out of scope for Kind                                                                                                                                                                                                                                     | An `Agent` requesting a GPU resource stays unschedulable; no special handling                                                                                                       |
| Storage                   | One class, `standard` (local-path provisioner): no VolumeSnapshot, no expansion, volume tied to one node | Nothing recommended                                                                                                                                                                                                                                       | Snapshot schedules rejected. Growing `storage.size` is accepted by the schema and then fails at the PVC; the controller reports `Degraded` with reason `VolumeExpansionUnsupported` |
| RuntimeClasses            | No RuntimeClass objects; containerd runs runc                                                            | gVisor: `runsc` baked into a custom node image plus a containerd patch (unverified). Kata: needs `/dev/kvm` inside the node container, so a Linux host with KVM or nested virtualization; not expected to work under Docker Desktop on macOS (unverified) | See "Own-kernel rule on Kind" below                                                                                                                                                 |
| Image loading             | Nodes cannot see the host's Docker images                                                                | `kind load docker-image`, or a local registry container with a containerd registry patch                                                                                                                                                                  | Nothing; a missing image is `ImagePullBackOff`, copied to `Progressing=False`                                                                                                       |
| 1Password Connect         | Absent                                                                                                   | Optional: install Connect and the operator as on servers.com. Otherwise create plain Secrets with the names the profiles reference                                                                                                                        | Nothing; the operator only sees Secrets. Plain Secrets are a dev-only stand-in and must not be used on a shared cluster                                                             |

Both profiles are named `default` because that is what `Agent.spec.platformProfileRef` defaults to. Field names are those of the PlatformProfile section.

```yaml
# Variant 1: stock Kind (v0.24.0 or later), kindnet
apiVersion: agents.kaseonedge.dev/v1alpha1
kind: PlatformProfile
metadata: { name: default }
spec:
  cni:
    {
      capabilities:
        {
          networkPolicy: Enabled,
          fqdnEgress: Disabled,
          l7Policy: Disabled,
          egressGateway: Disabled,
        },
    }
  runtimeClasses:
    - { name: runc, kernel: shared, storageClasses: [standard] } # RuntimeClass object created by hack/kind-up.sh
  policy: { requireOwnKernel: false }
  storage: { volumeSnapshot: { mode: Disabled } }
  exposure: { gatewayAPI: { mode: Disabled }, ingress: { mode: Auto } }
  admission: { imagePolicyEngine: None }
  virtualization: { kvm: { available: false } }
  registry: { rewrite: { prefix: "localhost:5001" } } # only when the local registry is used
```

```yaml
# Variant 2: Kind + Cilium (disableDefaultCNI: true)
apiVersion: agents.kaseonedge.dev/v1alpha1
kind: PlatformProfile
metadata: { name: default }
spec:
  cni:
    {
      capabilities:
        { networkPolicy: Enabled, fqdnEgress: Enabled, l7Policy: Auto, egressGateway: Disabled },
    }
  runtimeClasses:
    - { name: runc, kernel: shared, storageClasses: [standard] }
  policy: { requireOwnKernel: false }
  storage: { volumeSnapshot: { mode: Disabled } }
  exposure: { gatewayAPI: { mode: Auto }, ingress: { mode: Auto } }
  admission: { imagePolicyEngine: None }
  virtualization: { kvm: { available: false } }
```

#### Decision 85: What the operator does on a platform that cannot enforce default-deny NetworkPolicy (OPEN)

Why this is open: the brief says the operator "should refuse or warn". Refusing keeps the air-gapped default honest. Warning lets a developer on an old Kind or a non-enforcing CNI work on everything except egress. The API cannot prove enforcement either way (see the detection note in the file list).

|                                           | Option A: Refuse                                                                                                                | Option B: Warn, when the profile opts in                                                                                                                                                                            | Option C: Refuse, except in a development namespace                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Mechanism                                 | Every `Agent` is rejected when `networkPolicy` is not effective. This is the existing "Any `Agent`" row of the capability table | New field `PlatformProfile.spec.policy.allowUnenforcedNetwork: true`. The `Agent` is admitted and runs with `EgressEnforced=False`, reason `NetworkPolicyNotEnforced`, and a warning event. Without the field: as A | As A, unless the `Agent`'s namespace carries a label such as `agents.kaseonedge.dev/environment: development`; then as B |
| Trade-offs                                | One rule, no unenforced bot anywhere. A developer must upgrade Kind or install a CNI before anything runs                       | The cluster administrator owns the relaxation, in the same object as `requireOwnKernel`. A bot runs with open egress and only a condition says so                                                                   | Scoped per namespace. Adds a second place to audit, and the admission rule must read namespace labels                    |
| Fails when                                | The detection is wrong and blocks a cluster that does enforce                                                                   | Someone copies the Kind profile to a shared cluster                                                                                                                                                                 | Tenants can label their own namespaces                                                                                   |
| CUJ 2 egress check on an unenforcing Kind | Cannot start: the `Agent` is rejected. CUJ 2 needs Kind v0.24.0 or later, or Cilium                                             | `Agent` reaches `Ready`; "a request to any other host fails" does not hold. CUJ 2 is recorded as partial, egress not tested                                                                                         | As B in a labelled namespace; as A elsewhere                                                                             |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds one profile field, one condition reason, one event and one rule change in `internal/policy/capabilities.go`. Option C adds the same plus a namespace-label lookup in the admission policy and the controller.

**Own-kernel rule on Kind.** Under the Decision 4 baseline only the profile can relax the rule, so a Kind profile sets `policy.requireOwnKernel: false` and lists `runc` as `kernel: shared`. Each `Agent` then reports `SandboxReady=True` with reason `SharedKernelPermitted`, which is the visible record that the run proves nothing about isolation. If Decision 4 goes to Option B or C the relaxation moves to a namespace or to the `Agent`, and the Kind profile can stay strict. An `Agent` that sets `sandbox.requireOwnKernel: true` is rejected on Kind, as designed.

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
4.  **Operator.** Create the `runc` RuntimeClass, apply the matching Kind `PlatformProfile`, then install the Helm chart with the generic `image.registry` value set to the local registry (or to the prefix the loaded images were tagged with). Nothing in the chart is Kind-specific.
5.  **Secrets and profile.** Create the model provider Secret by hand (dev-only stand-in for a `OnePasswordItem`) and apply the sample `ProviderProfile`.
6.  **Bot.** Apply `config/samples/agent_kind.yaml`: `storage.storageClassName: standard`, `sandbox.isolation.runtimeClassName: runc`, egress `allowlist` with IP ranges (stock) or domain names (Cilium).
7.  **Desktop.** `exposure` stays off. Reach the bot with `kubectl port-forward`, or enable `exposure` through the ingress controller and the mapped host port (network path is Decision 15). Authentication is the scoped API key, as on servers.com.

| CUJ                                  | Kind stock (v0.24.0+)                                                                                                                                                                                          | Kind + Cilium                                                         | servers.com       |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------- |
| 1. Deploy operator                   | Partial: Helm, not Argo CD. Registry path only with the local registry                                                                                                                                         | Partial, same                                                         | Full              |
| 2. Create one bot                    | Partial: StatefulSet, PVC and `Ready` pass. Egress passes for IP-range rules only; whether the proxy-based allowlist of Decision 8 works without Cilium is unverified. Runtime is runc. Secrets are stand-ins  | Partial: egress check passes with domain names. Runtime is still runc | Full              |
| 3. Drive from desktop with approval  | Pass                                                                                                                                                                                                           | Pass                                                                  | Full              |
| 4. Voice issues task, cannot approve | Pass (desktop-side)                                                                                                                                                                                            | Pass                                                                  | Full              |
| 5. Disallowed spec rejected          | Partial: `allow-all` is rejected by the schema. The gVisor case needs a second, strict profile, because the Kind profile relaxes own-kernel. An FQDN allowlist is rejected here, which servers.com cannot show | Partial: `allow-all` and the strict-profile case                      | Full              |
| 6. Idle suspend and resume           | Pass; the volume is node-local, so the pod returns to the same node                                                                                                                                            | Pass                                                                  | Full (post-smoke) |

A Kind run is reported as "Kind: N of 6, isolation not tested", never as a smoke-test pass.
