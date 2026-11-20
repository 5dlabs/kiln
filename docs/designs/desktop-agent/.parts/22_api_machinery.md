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
apiVersion: agents.kaseonedge.dev/v1alpha1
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

### PlatformProfile (capability profile)

Every platform and CNI option stays in the `Agent` CRD on every cluster. The cluster-scoped `PlatformProfile` says which options this cluster can enforce. An `Agent` that asks for an unsupported option is rejected with a message naming the field. An `Agent` selects a profile with `spec.platformProfileRef.name` (default `default`).

| Field                                                                        | Type                                                                | Required?        | What it does                                                                                    | Justification                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `spec.cni.capabilities.{networkPolicy, fqdnEgress, l7Policy, egressGateway}` | `Auto` \| `Enabled` \| `Disabled` each                              | Default `Auto`   | Declares each network feature                                                                   | FQDN and L7 rules exist only on some CNIs        |
| `spec.runtimeClasses[]`                                                      | `{name, kernel: own \| userspace \| shared, vmm, storageClasses[]}` | Yes, one or more | Usable RuntimeClasses, the kernel attribute of each, and storage classes known to work under it | A class name does not reveal its isolation level |
| `spec.policy.requireOwnKernel`                                               | bool                                                                | Default `true`   | Rejects classes whose `kernel` is not `own`                                                     | The survey's own-kernel policy                   |
| `spec.storage.volumeSnapshot`                                                | `{mode, classNames[]}`                                              | Default `Auto`   | Whether snapshot schedules are accepted                                                         | Not every CSI driver snapshots                   |
| `spec.exposure.{gatewayAPI, ingress}`                                        | `{mode, classNames[]}`                                              | Default `Auto`   | Which exposure kinds exist                                                                      | Gateway API is not installed everywhere          |
| `spec.admission.imagePolicyEngine`                                           | `None` \| `Kyverno` \| `SigstorePolicyController` \| `Other`        | Default `None`   | Names the engine that can verify images (Decision 14)                                           | Cannot delegate to an absent engine              |
| `spec.virtualization.kvm`                                                    | `{available: bool, nodeSelector}`                                   | Yes              | Whether, and where, nodes have `/dev/kvm`                                                       | Kata needs KVM; the API cannot see devices       |
| `spec.registry.rewrite`                                                      | `{prefix, mirrors[], imagePullSecrets[]}`                           | No               | Cluster-wide image rewrite applied before `Agent.spec.image`                                    | Generic; no vendor default                       |
| `spec.defaults.{proxy, trust}`                                               | proxy URLs; `caBundleRef`                                           | No               | Fallbacks for `Agent.spec.proxy` and `spec.trust`                                               | Proxy and CA are per-cluster facts               |
| `status.{detected, effective}`                                               | capability shape                                                    | n/a              | What the probe found; what admission and the controller use                                     | Shows declared versus real                       |
| `status.conditions`                                                          | `[]metav1.Condition`                                                | n/a              | `Ready`, `CapabilityMismatch`                                                                   | Alerts on drift                                  |

**Detection versus declaration.** At start and every ten minutes the operator probes: CRDs present (`ciliumnetworkpolicies.cilium.io`, `gateways.gateway.networking.k8s.io`, `volumesnapshotclasses.snapshot.storage.k8s.io`, policy-engine CRDs) and the RuntimeClass, StorageClass and VolumeSnapshotClass lists. A capability is effective only if it is declared (or `Auto`) and detected. Detection can remove a capability; it cannot add one set to `Disabled`. A value declared `Enabled` but not detected is not effective, and `CapabilityMismatch=True` names the field. Three things cannot be detected and are declared only: the `kernel` attribute, KVM, and storage-class compatibility per RuntimeClass.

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
| `exposure` through a Gateway                                                                         | `gatewayAPI`                 | Rejected                                                                 |

Kind is a supported local and dev platform with its own profile; see "Kind as a supported local and dev cluster type".

Internal example (our servers.com cluster only; not a customer default):

```yaml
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
    - { name: kata, kernel: own, storageClasses: [] } # unverified: Kata and storage not yet checked
  policy: { requireOwnKernel: true }
  virtualization: { kvm: { available: true } } # unverified
  registry:
    { rewrite: { prefix: "<internal Zot host>", imagePullSecrets: [{ name: registry-pull }] } }
```

#### Decision 40: What happens to a running bot when a capability it depends on stops being effective (OPEN)

Why this is open: admission only checks writes. If Cilium's CRDs or a RuntimeClass disappear, existing bots keep running unless the controller acts, and acting stops work in progress.

|            | Option A: Report only                                                                         | Option B: Suspend                                           |
| ---------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Mechanism  | Set `Degraded=True` and `EgressEnforced=False` or `SandboxReady=False`; leave the pod running | Same conditions, then scale to zero and keep the PVC        |
| Trade-offs | No lost sessions. A bot may run without its egress rules                                      | Fail-closed. A probe error stops every bot                  |
| Fails when | Nobody watches the condition                                                                  | The probe is wrong or the API server is briefly unreachable |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds a debounce and a suspend path to the Agent controller.

### gVisor and the own-kernel rule

The brief lists gVisor as a `runtimeClassName` value. The survey says gVisor is not an isolation boundary under an own-kernel policy. Both hold once the kernel attribute is explicit. Each `runtimeClasses[]` entry declares `kernel`: `own` (a guest kernel in a VM, such as Kata), `userspace` (gVisor, a kernel reimplemented in a user process) or `shared` (the host kernel, runc). When `requireOwnKernel` is true, `userspace` and `shared` classes are rejected. When it is false they are accepted, and the `Agent` gets `SandboxReady=True` with reason `SharedKernelPermitted` so the weaker isolation is visible. In every option below, `Agent.spec.sandbox.requireOwnKernel: true` can tighten a permissive cluster.

The weak point: `kernel` is a declaration. Nothing stops an administrator labelling a runc class `own`.

#### Decision 4: Who may turn off the own-kernel rule (OPEN)

Why this is open: the rule protects the cluster from the bot, so whoever relaxes it should answer for the cluster. Teams without KVM nodes still need a way to run.

|            | Option A: Cluster profile only                                                                                                       | Option B: Per-namespace override                                                                                         | Option C: Per-Agent field with audit                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | Only `PlatformProfile.spec.policy.requireOwnKernel: false` relaxes it. An `Agent` setting `false` under a `true` profile is rejected | Profile gains `policy.namespaceOverrides[]: {namespaceSelector, requireOwnKernel}`, written by the cluster administrator | `Agent.spec.sandbox.requireOwnKernel: false` is accepted when the profile sets `policy.allowAgentOverride: true`; a condition and an event record it |
| Trade-offs | One switch, one owner. All-or-nothing per cluster                                                                                    | One namespace can use gVisor while others stay strict. More to audit                                                     | Most flexible. The bot's author relaxes the bot's own boundary                                                                                       |
| Fails when | One team needs gVisor on a strict cluster                                                                                            | Tenants can edit namespace labels                                                                                        | Any developer can write Agents                                                                                                                       |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B adds one list field and a selector lookup in `internal/policy/`. Option C adds one profile field, one condition reason and an audit event.

### API conventions and versioning

**Required groups and defaults.** The brief makes every decided field group required. Read literally, the smallest valid `Agent` would be hundreds of lines. The rule here: a group must be present after defaulting. The API server applies defaults before it validates. A group whose sub-fields all have defaults carries `default: {}`, so the user may omit it and the stored object still contains it. A group with a sub-field that has no safe default carries no group default, and omitting it fails with `spec.<group>: Required value`. Defaulted (shapes are in the agent-crd part): `workload.mode: stateful`, `sandbox.requireOwnKernel: true`, `sandbox.network.egress: deny-all`, `platformProfileRef.name: default`, `securityContext`, `probes`, `rollout`, `lifecycle`, `dataRetention`, `approvalPolicy`, `exposure` (off), `suspend: false`, `deletionPolicy: Retain`. Written by the user: `engine`, `providerProfileRef.name`, `image`, `storage.size` (and `storage.storageClassName`, subject to Decision 5), `resources`, `budgets`, `models`, `tenancy.owner`. Cost: defaults are persisted, so changing one later affects only new objects.

**Immutable fields** use CEL transition rules (`self == oldSelf`): `storage.storageClassName`, `workload.mode`, `sandbox.provider`, `clusterRef`, the service account name under `identity`, and `ProviderProfile.spec.type`. `storage.size` may only grow. For an optional field the rule sits on the parent, because a rule on an absent field does not run.

**Enums** are closed lists. `allow-all` is not in the egress enum, so the schema rejects it with no extra rule. Surveyed providers that are not implemented are not in the `sandbox.provider` enum; adding a value later is additive. A boolean that may gain a third state is an enum from the start.

**Secret references** are always `{name, key}` in the object's own namespace, with no `namespace` field. `ProviderProfile.allowedNamespaces` is the only cross-namespace path, and it shares a profile, not a Secret.

**Status.** All three kinds enable the `status` subresource, use `[]metav1.Condition` and set `observedGeneration` at the top level and per condition. `phase` is for people; no code branches on it. Printer columns: `Agent`: Engine, Phase, Ready, Runtime, Suspended, Age. `ProviderProfile`: Type, Ready, Credentials, Age. `PlatformProfile`: OwnKernel, FQDN, Ready, Age. The `scale` subresource is not enabled in `v1alpha1`: it needs an integer replicas field, which would be a second way to say what `spec.suspend` says, and a user could ask for 2. Enabling it later (so `kubectl scale` or KEDA can drive 0↔1) is additive. This is deferred, not settled.

**Finalizer and deletion order.** `Agent` carries `agents.kaseonedge.dev/cleanup` for state that garbage collection cannot reach. On delete the controller: (1) scales the StatefulSet to zero; (2) deletes remote sandboxes at `opensandbox` or `e2b`; (3) revokes tokens it issued; (4) applies `deletionPolicy` to the PVC and VolumeSnapshots (`Retain`, the default, keeps them, and they carry no owner reference; `Delete` removes them); (5) removes the finalizer. If a step fails the finalizer stays and `Degraded=True` with reason `CleanupFailed` names the step. The profile kinds have no finalizer: deleting one in use turns its Agents `Ready=False` and leaves running pods alone.

**Owner references and events.** The `Agent` is controller-owner of every child in its namespace (StatefulSet, Services, ConfigMaps, network policies, ServiceAccount, Role, RoleBinding, PodDisruptionBudget). Children in another namespace cannot have a namespaced owner; they are labelled and removed by the finalizer. Events record reconcile-time facts (`CapabilityMissing`, `CredentialsUnavailable`, `QuotaExceeded`, `CleanupFailed`). Admission rejections go to the client and are not events.

**Versions and conversion.** `v1alpha1` is the only served version and the storage version. The CRDs set `conversion.strategy: None` now. Later, `v1beta1` becomes the hub and storage version and `v1alpha1` a spoke behind a conversion webhook. Nothing is built for the smoke test. To keep that conversion lossless: change by addition, never reuse a field name with a new meaning, never encode two facts in one string, and keep units in types (`metav1.Duration`, `resource.Quantity`).

**Tenancy scope.** `Agent` and `ProviderProfile` are namespaced; `PlatformProfile` is cluster-scoped. A `--watch-namespaces` flag limits which namespaces are reconciled; the operator still needs cluster-wide read on `PlatformProfile`, RuntimeClass, StorageClass and CRDs. The operator sets requests and limits on every container it renders, because a namespace with a ResourceQuota refuses pods without them. A quota refusal appears on the StatefulSet; the controller copies it to `Progressing=False` with reason `QuotaExceeded`.

**Leader election** is on by default with a Lease in the operator's namespace. The smoke test runs one replica.

#### Decision 10: Admission mechanism (OPEN)

Why this is open: G5 and CUJ 5 need rejection at admission. CEL rules embedded in a CRD see only the object being written, so they cannot compare an `Agent` with its `PlatformProfile` or `ProviderProfile`.

|                     | Option A: Webhooks with cert-manager                                                                | Option B: CEL plus ValidatingAdmissionPolicy, no webhook                                                                                                                                  | Option C: Hybrid                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Mechanism           | Defaulting and validating webhooks in the operator; cert-manager issues the certificate             | Single-object rules and defaults in the CRD. Cross-object rules in a ValidatingAdmissionPolicy with `paramKind: PlatformProfile`; the operator writes one binding per profile             | CRD CEL for single-object rules; one validating webhook for cross-object rules; no defaulting webhook |
| Cross-object checks | All: the webhook reads both profiles                                                                | `PlatformProfile` only, through params (reading `status.effective` from params is unverified). `ProviderProfile` checks run at reconcile: the object is accepted, then goes `Ready=False` | All, as in A                                                                                          |
| Trade-offs          | Computed defaults, any check. Needs cert-manager and a reachable operator for every write           | No certificates, no availability dependency. Needs Kubernetes 1.30 or later (cluster version unverified). Static defaults only                                                            | Fewer webhook rules; still one certificate                                                            |
| Fails when          | Operator down: with `failurePolicy: Fail` no Agent can be written; with `Ignore` bad objects get in | A rule needs an object params cannot reach                                                                                                                                                | As A, for cross-object rules                                                                          |

In every option the controller re-checks the same rules at reconcile, because a profile can change after an `Agent` is admitted.

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A adds `internal/webhook/v1alpha1/`, `config/webhook/`, `config/certmanager/` and a cert-manager dependency, and removes `config/admission/`. Option C adds the same webhook files for one validator and keeps the CRD rules.

#### Decision 11: Operator repository location, API group and kind names (OPEN)

Why this is open: the survey's wording ("put this on Architecture, with Bot-level overrides", "beside EngineAdapter") implies earlier agent-operator work. No such repository was found on this machine (the lead's search; not re-checked here), and the GitHub repositories were deleted on 12 Nov.

|            | Option A: New standalone repository in Entire                                 | Option B: Directory inside the T3 fork                                                                   | Option C: Existing agent-operator repository                                    |
| ---------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Mechanism  | New Go repository with its own Buildkite pipeline and Argo CD source          | `agent-operator/` at the fork root, built by a path-filtered pipeline                                    | Add the three kinds to what exists                                              |
| Trade-offs | Own history and release cadence. Desktop and operator changes land separately | One branch holds both halves of the smoke test. Adds Go to a TypeScript monorepo that tracks an upstream | Reuses prior `Bot`, `Architecture` and `EngineAdapter` work, if any             |
| Fails when | A change must land in both halves at once                                     | Upstream merges conflict, or customers need the operator without the fork                                | The repository cannot be located, or its types conflict with the decided fields |

Two sub-questions to answer with the location:

1.  **API group.** `agents.kaseonedge.dev` (the survey's draft) or a Hedgehog-owned domain. A conversion webhook converts between versions, not groups, so renaming a group after objects exist means recreating every object. Settle it before anything outside our cluster installs the CRDs.
2.  **Kind name.** `Agent` (one object per bot) or the survey's `Architecture` plus `Bot` pair (a shared template and an instance that overrides it). The pair removes repetition across many bots and adds a second controller and merge rules. kagent also has a kind named `Agent` in its own group (unverified here); nothing collides, but `kubectl get agent` is ambiguous on a cluster with both.

Drafting baseline: Option A, with group `agents.kaseonedge.dev` and kind `Agent`. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B moves the tree and adds a path filter to the fork's pipeline. Option C needs a mapping from `Agent` to the existing kinds, written once that repository is found.
