### Agent: the main CRD

**Critique first.** The decision owner's rule is that every field group in section 6a of the brief is REQUIRED: not optional, not proposed. Taken at face value this has three costs.

1.  **The smallest valid `Agent` is long.** Section 6a lists 21 groups (the 17 counted in the Overview plus four added on 13 Nov 2026: the air-gapped network posture, `webhooks`, `ingress.cloudflareTunnel` and `auth`). On top sit the six groups decided earlier (`engine`, both profile references, `workload`, `storage`, `sandbox`).
2.  **"Required" in a Kubernetes CRD interacts with defaulting.** The API server applies schema defaults before it checks `required`. A required field with a default can never be missing, so "required" on such a field tells the user nothing. The only reading that can be checked is: **every group is present in the stored object after defaulting**, so `kubectl get agent -o yaml` always shows the full parameter set and no controller branches on "is this group nil".
3.  **Present is not the same as active.** A group whose default is "off" (`lifecycle.idleSuspendAfter: 0s`, `webhooks.enabled: false`) satisfies the rule and does nothing. Other groups have no safe static default at all (a cost cap, an owner, a storage class). Which of those the user must write is Decision 31. Which groups a controller acts on in the smoke test is Decision 6. How defaults that depend on another object (the `PlatformProfile`) are applied is Decision 10, because schema defaults can only be constants.

**Shape.** One `Agent` is one bot. The operator renders it into one StatefulSet with `replicas: 1` (or `0` when suspended) and one PVC from `volumeClaimTemplates`. The spec is grouped by concern: what runs (`engine`, `image`, `models`, `rollout.versions`), where it runs (`workload`, `storage`, `sandbox`, `resources`, `scheduling`, `securityContext`, `identity`), what it may do (`budgets`, `approvalPolicy`, `sandbox.network`), how it is reached (`exposure`, `auth`, `webhooks`, `ingress.cloudflareTunnel`), what it keeps (`workspace`, `dataRetention`), how it changes over time (`lifecycle`, `probes`, `rollout`) and who owns it (`tenancy`). The common-pattern additions (`env` through `terminationGracePeriodSeconds`) and `Agent.status` are specified in the next section and are only referenced here.

The table shows, against the Decision 31 drafting baseline, who fills each group.

| Group                                              | Who fills it                                                                | Note                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `engine`                                           | User writes `type`                                                          | `configRef` optional                                       |
| `providerProfileRef`, `platformProfileRef`         | User writes                                                                 | Names of existing objects                                  |
| `workload`                                         | Default (`mode: stateful`)                                                  |                                                            |
| `storage`                                          | User writes `storageClassName`; rest defaulted                              | Decision 5                                                 |
| `sandbox`                                          | User writes `isolation.runtimeClassName`; rest defaulted                    | Class names are cluster-specific                           |
| `resources`                                        | User writes                                                                 | No safe constant; a wrong default starves or wastes a node |
| `scheduling`                                       | Default (empty)                                                             |                                                            |
| `securityContext`                                  | Default (hardened)                                                          |                                                            |
| `identity`                                         | Default (own ServiceAccount, no RBAC, no token mount)                       |                                                            |
| `image`                                            | User writes `registry`, `repository`, and `tag` or `digest`                 | No registry default is allowed                             |
| `lifecycle`                                        | Default (all three timers off)                                              | Present, inert                                             |
| `budgets`                                          | User writes at least one cap                                                | A default of "no cap" would be a label, not a control      |
| `models`                                           | User writes `fallbackChain` (one entry minimum)                             |                                                            |
| `approvalPolicy`                                   | Default (every class `always`)                                              |                                                            |
| Network posture                                    | Default (deny both directions)                                              | Not a key of its own                                       |
| `webhooks`, `ingress.cloudflareTunnel`, `exposure` | Default (`enabled: false`)                                                  |                                                            |
| `auth`                                             | Default (`mode: apiKey`); `secretRef` required only when `exposure.enabled` |                                                            |
| `workspace`                                        | Default (no repo, no snapshots)                                             |                                                            |
| `dataRetention`                                    | Default                                                                     |                                                            |
| `probes`                                           | Default (T3 server descriptor endpoint)                                     |                                                            |
| `rollout`                                          | User writes `versions.engine` and `versions.harness`; rest defaulted        | A defaulted version is not a pin                           |
| `tenancy`                                          | User writes                                                                 |                                                            |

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

#### `providerProfileRef`, `platformProfileRef`

| Path                      | Type                            | Default         | What it does                                                                                                                              | Honored by |
| ------------------------- | ------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `providerProfileRef.name` | LocalObjectReference            | none (required) | Default `ProviderProfile` (same namespace) for model endpoints and credential references. `models.fallbackChain` entries may name others. | All        |
| `platformProfileRef.name` | cluster-scoped object reference | none (required) | The `PlatformProfile` this bot is validated against: available RuntimeClasses, CNI features, storage classes, own-kernel policy.          | All        |

#### `workload`

| Path            | Type                           | Default    | What it does                                                                                                     | Honored by                                                       |
| --------------- | ------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `workload.mode` | enum `stateful` \| `ephemeral` | `stateful` | `stateful` renders a StatefulSet with one replica. `ephemeral` is reserved and rejected at admission. Immutable. | All (Decision 2 decides what the pod holds for remote providers) |

#### `storage`

| Path                       | Type              | Default           | What it does                                                               | Honored by                                    |
| -------------------------- | ----------------- | ----------------- | -------------------------------------------------------------------------- | --------------------------------------------- |
| `storage.storageClassName` | string            | see Decision 5    | Class of the bot's PVC. Immutable (`volumeClaimTemplates` cannot change).  | Any CSI class listed in the `PlatformProfile` |
| `storage.size`             | resource.Quantity | `20Gi`            | PVC size. May only grow; growth needs a class with `allowVolumeExpansion`. | Same                                          |
| `storage.accessModes`      | []string          | `[ReadWriteOnce]` | PVC access modes. Immutable.                                               | Same                                          |

Kata compatibility: a Kata pod mounts a PVC through the guest (virtio-fs or a block device). Admission checks the pair (`storageClassName`, `sandbox.isolation.runtimeClassName`) against the `PlatformProfile`'s list of classes confirmed to work under each RuntimeClass. A pair not on the list is rejected. Filesystem-mode PVCs are mounted on the host by the kubelet and shared into the guest over virtio-fs, so most CSI classes should work, but no per-driver compatibility matrix exists (`research_infra.md` item 1). The list for servers.com is unverified until the Verification Plan check runs.

#### Decision 5: Behaviour when `storage.storageClassName` is omitted (OPEN)

Why this is open: the brief says the storage class is a CRD input and leaves "cluster default versus required" open. The three behaviours differ in what a user must know and in whether the Kata compatibility check can run at admission.

|            | Option A: reject at admission                                                                            | Option B: cluster default StorageClass                                                                                                                                           | Option C: default named in `PlatformProfile`                                                                                                                                          |
| ---------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | The field is required with no default. An `Agent` without it is refused with a message naming the field. | The operator leaves `storageClassName` out of the claim template; Kubernetes binds to the class annotated as cluster default. The resolved class is recorded in `status.volume`. | `PlatformProfile.spec.storage.defaultStorageClassName` is copied into the `Agent` at admission, so the stored object carries a concrete name.                                         |
| Trade-offs | No hidden behaviour; the Kata check always has a name to check. Every user must know a class name.       | Shortest spec. The class is not visible in the spec, and the Kata check needs a live lookup of the default class.                                                                | Short spec and a concrete stored value. Needs a mutating step that reads another object, which a schema default cannot do (Decision 10).                                              |
| Fails when | A user copies a sample between clusters with different class names; the error is immediate.              | The cluster has no default class (PVC stays `Pending`), has two, or the default is a class that does not work under Kata; found only at pod start.                               | The profile's default is changed later: existing bots keep the old class, new bots get the new one, and the two populations differ without a spec difference a reviewer would notice. |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to B, remove the required marker, add the default-class lookup to the capability check and one status field; to C, add one `PlatformProfile` field and a defaulting step in whichever admission mechanism Decision 10 selects.

#### `sandbox`

Starting point is the survey's "Draft CRD sandbox spec". Changes: both AWS-only providers and the `isolation.mode` field are removed; `isolation.class` and `isolation.modalRuntime` are removed because they belong to providers not in scope; the survey's `sandbox.resources` and `sandbox.lifecycle` move to the top-level `resources` and `lifecycle` groups; `defaultEgress` and `network.egress` merge into `network.egress.mode`.

| Path                                     | Type                                                               | Default                                   | What it does                                                                                                                                                                      | Honored by                                                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sandbox.provider`                       | enum `kata` \| `opensandbox` \| `e2b`                              | `kata`                                    | Where untrusted code is isolated.                                                                                                                                                 | `kata`: pod under a Kata RuntimeClass. `opensandbox`: lifecycle API, pinned to `kata` / `kata-fc`. `e2b`: Cloud or Embed.                              |
| `sandbox.requireOwnKernel`               | bool                                                               | `true`                                    | Refuses any runtime that shares the host kernel. May be `false` only when the `PlatformProfile` turns the rule off (Decision 4).                                                  | Admission check; all providers                                                                                                                         |
| `sandbox.isolation.runtimeClassName`     | string                                                             | none (required for `kata`, `opensandbox`) | RuntimeClass of the pod: `kata`, `kata-clh`, `kata-fc`, `kata-qemu`, or `gvisor` when the own-kernel rule is off. Must be listed in the `PlatformProfile`.                        | `kata`, `opensandbox`. Rejected for `e2b` (no pod runtime to choose).                                                                                  |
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

Enforced by: an admission check against the `PlatformProfile` (class exists, class satisfies the own-kernel rule), then kubelet through `pod.spec.runtimeClassName`.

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

|            | Option A: operator verifies                                                                                                                                                            | Option B: delegate to a cluster policy engine                                                                                                                                                                                          | Option C: both                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Before rendering the StatefulSet the operator fetches signatures and attestations, checks them against `image.verification`, pins the digest, and sets `ImageVerified`.                | The operator translates `image.verification` into the policy objects of an engine the customer runs (Sigstore policy-controller, Kyverno, or Ratify) and reads back the result. The engine's admission webhook blocks unverified pods. | A, plus generated policy objects where `PlatformProfile` reports an engine.                                                     |
| Trade-offs | No cluster prerequisite; identical on every cluster. The operator needs registry credentials, verification libraries and their CVE upkeep. Only pods the operator renders are covered. | Covers every pod in the namespace, and customers who already run an engine keep one source of truth. Needs one renderer per engine and RBAC to write policy objects, which are often cluster-scoped.                                   | Works with or without an engine. Two code paths, and two verdicts that can disagree.                                            |
| Fails when | Someone edits the StatefulSet directly, or the registry content changes between verification and a later mutable-tag pull (closed only because the pod is pinned by digest).           | No engine is installed, the engine's webhook is set to fail open, or the engine's policy schema changes under the generated objects.                                                                                                   | The operator passes an image the engine rejects (different trust roots); the pod is blocked while the `Agent` reports verified. |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: to B, drop the verifier package and add one policy renderer per supported engine plus the RBAC for it; to C, keep A and add the renderers behind a `PlatformProfile` capability flag.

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

Enforced by: Decision 13 (engine harness permission hook, the T3 server, or both).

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

Weak point: on a CNI that does not enforce NetworkPolicy the objects exist and do nothing; the `PlatformProfile` must report enforcement and `EgressEnforced` must reflect it. With all four defaults in place nothing can reach the bot, including the desktop app, so the smoke test needs `exposure` or Decision 15's path turned on.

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

| Path                                            | Type                                     | Default                      | What it does                                                                                      |
| ----------------------------------------------- | ---------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------- |
| `ingress.cloudflareTunnel.enabled`              | bool                                     | `false`                      | Operator runs `cloudflared`.                                                                      |
| `….tunnelId`                                    | string                                   | none                         | Tunnel to join.                                                                                   |
| `….credentialsRef`                              | SecretKeySelector                        | none                         | Tunnel credentials; never inline.                                                                 |
| `….routes[].hostname`, `.webhook`               | string, string                           | none                         | Public hostname mapped to one `webhooks.routes[].name`. Only enabled webhook paths can be routed. |
| `….apiKey.secretRef`, `.header`                 | SecretKeySelector, string                | none, `X-API-Key`            | The only auth for calls through the tunnel.                                                       |
| `….deployment.image`, `.replicas`, `.resources` | image block, int32, ResourceRequirements | operator default, `1`, small | The `cloudflared` workload. Its image passes through `image.rewrite` and `allowedRegistries`.     |

Enforced by: the operator's reconciler (renders `cloudflared` and its config) and the webhook receiver (API key check).

Weak point: the tunnel is an outbound connection from `cloudflared`, so the default-deny egress policy must allow that one workload to reach the tunnel service; "air-gapped" then has a standing exception. The top-level key `ingress` holds only the tunnel while `exposure.ingress` holds a Kubernetes Ingress; the two names are easy to confuse.

#### `exposure`

Justification (brief): "How the desktop app reaches each bot"; "off by default (air-gapped), opt-in."

| Path                                             | Type                                                         | Default                         | What it does                                                            |
| ------------------------------------------------ | ------------------------------------------------------------ | ------------------------------- | ----------------------------------------------------------------------- |
| `exposure.enabled`                               | bool                                                         | `false`                         | Renders the objects below and an ingress allow rule.                    |
| `exposure.service.type`, `.port`, `.annotations` | enum `ClusterIP` \| `LoadBalancer` \| `NodePort`, int32, map | `ClusterIP`, harness port, `{}` | Service in front of the pod.                                            |
| `exposure.gateway.parentRefs`, `.hostnames`      | Gateway API types                                            | unset                           | Renders an `HTTPRoute`.                                                 |
| `exposure.ingress.className`, `.host`            | string                                                       | unset                           | Renders an `Ingress`. At most one of `gateway`, `ingress`.              |
| `exposure.tls.secretRef`                         | LocalObjectReference                                         | unset                           | Existing certificate.                                                   |
| `exposure.tls.issuerRef`                         | cert-manager issuer reference                                | unset                           | Certificate to request. One of the two is required when a route is set. |

Who may call is `auth`. The network path from the Mac Mini is Decision 15.

Enforced by: the operator's reconciler (Service, route, policy) and the Gateway or Ingress controller.

Weak point: the T3 server speaks plain HTTP and derives its own URLs from forwarded headers (`research_t3_remote.md`). TLS ends at the route, and the hop from route to pod is clear text unless a mesh covers it. A `LoadBalancer` Service with no route has no TLS at all; admission rejects that combination.

#### `auth`

Justification (brief): "scoped API key ONLY for now."

| Path                                             | Type              | Default                                       | What it does                                       |
| ------------------------------------------------ | ----------------- | --------------------------------------------- | -------------------------------------------------- |
| `auth.mode`                                      | enum `apiKey`     | `apiKey`                                      | Only value.                                        |
| `auth.apiKey.secretRef`                          | SecretKeySelector | none; required when `exposure.enabled`        | Bearer key for the desktop app.                    |
| `auth.apiKey.scopes`                             | []string          | `[orchestration:read, orchestration:operate]` | Allowed scopes, using the T3 server's scope names. |
| `auth.apiKey.expiresAfter`, `.rotation.interval` | metav1.Duration   | `720h`, `0s` (off)                            | Expiry and rotation.                               |

There is no `auth.oidc` field. The owner's decision is that OAuth, OIDC, device-code and browser login stay out of the CRD in this scope and are listed only under the deferred roadmap. The task brief for this part asked for `exposure.auth.oidc`; that conflicts with the owner's decision and is not written.

Enforced by: the T3 server in the bot (validates the bearer session and checks a scope per RPC).

Weak point: the T3 server issues its own tokens (`t3 auth session issue`, run on the server's host); no path to import a key created elsewhere was found (`research_t3_remote.md`). "A key synced from 1Password" therefore needs either a proxy that checks the 1Password key and holds the T3 session, or the reverse flow where the operator mints the T3 token and writes it out. This belongs to Decision 15. OIDC does not exist in the T3 server at all, so adding it later is server work, not a CRD field.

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

Weak point: a snapshot schedule needs the CSI snapshot controller, its CRDs and a `VolumeSnapshotClass` for the driver; the `PlatformProfile` must list one or admission rejects the schedule. A snapshot of a running bot is crash-consistent only. `homeSize` is not a real quota on one shared PVC unless the filesystem supports project quotas. The clone needs the git host on the egress allowlist. `backup` (other part) covers off-cluster copies; snapshots stay on the same storage system.

#### `dataRetention`

Justification (brief): "Compliance and disk control."

| Path                                          | Type                                        | Default                                    | What it does                 |
| --------------------------------------------- | ------------------------------------------- | ------------------------------------------ | ---------------------------- |
| `dataRetention.transcripts.maxAge`, `.action` | metav1.Duration, enum `delete` \| `archive` | `2160h`, `delete`                          | Thread and session history.  |
| `dataRetention.memory.maxAge`, `.action`      | same                                        | `0s` (keep), `delete`                      | Engine memory files.         |
| `dataRetention.auditLogs.maxAge`, `.action`   | same                                        | `8760h`, `delete`                          | Approval and action records. |
| `dataRetention.objectStoreRef`                | LocalObjectReference                        | unset; required if any action is `archive` | Target for archived data.    |

Enforced by: the engine harness, running a periodic job inside the pod, because the data is on the PVC and the operator cannot read it.

Weak point: each engine stores transcripts and memory in its own layout, and the T3 server keeps threads in one SQLite file; deleting "transcripts older than N" means engine-specific code and, for SQLite, row deletion, not file deletion. A suspended bot runs no job, so its data ages past the limit. Snapshots keep data the retention job has deleted. Audit logs on the bot's own PVC can be altered by the bot.

#### `probes`

Justification (brief): "Lets Kubernetes restart wedged harness processes."

| Path               | Type         | Default                                                        | What it does                           |
| ------------------ | ------------ | -------------------------------------------------------------- | -------------------------------------- |
| `probes.startup`   | corev1.Probe | HTTP GET `/.well-known/t3/environment`, 5s period, 60 failures | Covers slow first boot (clone, index). |
| `probes.liveness`  | corev1.Probe | same endpoint, 30s period, 3 failures                          | Restart on failure.                    |
| `probes.readiness` | corev1.Probe | same endpoint, 10s period                                      | Gates the Service and `Ready`.         |

The defaults follow the Decision 1 drafting baseline: the T3 server has no `/healthz` and its unauthenticated descriptor endpoint is the documented stand-in (`research_t3_remote.md`).

Enforced by: kubelet through the pod spec.

Weak point: the descriptor endpoint proves the T3 server answers HTTP. It says nothing about the engine process behind it, so a wedged engine with a healthy harness is not restarted. A liveness restart during a long turn loses that turn.

#### `rollout`

Justification (brief): "Safe, deliberate upgrades without dropping live sessions."

| Path                                  | Type                               | Default         | What it does                                                                    |
| ------------------------------------- | ---------------------------------- | --------------- | ------------------------------------------------------------------------------- |
| `rollout.updateStrategy.type`         | enum `RollingUpdate` \| `OnDelete` | `OnDelete`      | StatefulSet update strategy.                                                    |
| `rollout.podDisruptionBudget.enabled` | bool                               | `false`         | Renders a PDB with `maxUnavailable: 0`.                                         |
| `rollout.versions.engine`             | string                             | none (required) | Engine CLI version the image must contain.                                      |
| `rollout.versions.harness`            | string                             | none (required) | Harness (T3 server) version the image must contain.                             |
| `rollout.deferWhileBusy`              | bool                               | `true`          | An update does not restart a bot that has a running turn or a pending approval. |
| `rollout.force`                       | bool                               | `false`         | Overrides `deferWhileBusy` for the current generation.                          |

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

| Path              | Type   | Default         | What it does                                                           |
| ----------------- | ------ | --------------- | ---------------------------------------------------------------------- |
| `tenancy.owner`   | string | none (required) | Rendered as label `agents.kaseonedge.dev/owner` on every child object. |
| `tenancy.team`    | string | none (required) | Label `agents.kaseonedge.dev/team`.                                    |
| `tenancy.project` | string | none (required) | Label `agents.kaseonedge.dev/project`.                                 |

Values must be valid label values: at most 63 characters, alphanumeric at both ends, with `-`, `_` and `.` allowed inside. An email address is not a valid label value, so `owner` is a short identifier.

Enforced by: the operator's reconciler (labels on StatefulSet, pod, PVC, Service, policies, ServiceAccount) and an admission check on the value format.

Weak point: these are labels. They isolate nothing; any user who can create an `Agent` can write any owner. Isolation between tenants comes from namespaces, RBAC and network policy. PVCs created from a claim template keep the labels they were created with, so a later change does not reach them without a separate patch.

#### Decision 31: What "required" means for groups with no safe constant default (OPEN)

Why this is open: the owner's rule says no group is optional. For `budgets`, `resources`, `tenancy`, `rollout.versions` and `image` there is no constant that is right for every bot, so either the user writes them every time or a default comes from somewhere.

|            | Option A: present after defaulting; user writes only what has no safe constant                                  | Option B: user writes every group                                                                                                                   | Option C: defaults from a per-namespace or platform object                                                                           |
| ---------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Mechanism  | Schema defaults fill every group that has a safe constant. The groups named above are required with no default. | No defaults for groups. Admission rejects an `Agent` missing any of them.                                                                           | Missing groups are copied from `PlatformProfile.spec.agentDefaults` (or a namespaced defaults object) at admission.                  |
| Trade-offs | Shortest spec that still stores every group. Several stored groups are present but inert.                       | Nothing is implicit; every bot's settings were typed by someone. The minimal `Agent` is well over 100 lines and samples get copied without thought. | Short specs and site-specific values. Needs a mutating step that reads another object (Decision 10) and one more schema to maintain. |
| Fails when | A reader takes "present in the object" for "enforced" (see Decision 6).                                         | Users paste a large sample and never review values such as budgets.                                                                                 | The defaults object changes: existing bots keep old values, new ones differ, with no visible spec difference.                        |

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
apiVersion: agents.kaseonedge.dev/v1alpha1
kind: Agent
metadata:
  name: example-bot
  namespace: agents
spec:
  engine:
    type: claude-code # configRef optional; configMode defaulted per engine
  providerProfileRef:
    name: default-provider
  platformProfileRef:
    name: default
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
