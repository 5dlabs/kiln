#### `agent-operator/api/v1alpha1/agent_common_types.go` (Create)

- **Type / Scope**: Go API types (kubebuilder). Common-pattern additions to `AgentSpec`.
- **Proposed Changes**: Declares the types for `env`, `envFrom`, `volumes`, `volumeMounts`, `sidecars`, `initContainers`, `podMetadata`, `hostAliases`, `dns`, `proxy`, `trust`, `locale`, `mcp`, `observability`, `scaling`, `backup`, `clusterRef`, `deletionPolicy`, `suspend`, `terminationGracePeriodSeconds`, and `podTemplateOverrides` (present only if Decision 20 chooses the escape hatch). Embeds corev1 types where the table says so, with `+listType=map` keys for server-side apply. Carries the static defaults and the CEL rules that need no other object: `clusterRef.name == "local"`, `scaling.vertical.mode` limited to `Off` under the Decision 36 baseline, no `hostPath` volume source, no proxy variable names in `env`. Sub-fields that the section places inside part 1 groups (`lifecycle.preStop`, `lifecycle.failedPodPolicy`, `probes.startup`, `rollout.restartOnSecretChange`, `rollout.revisionHistoryLimit`, `identity.automountServiceAccountToken`, `securityContext.shareProcessNamespace`, `exposure.service.annotations`) are added by part 1's type files, not here.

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
- **Proposed Changes**: Resolves `trust.bundles[]` (ConfigMap, Secret or trust-manager `Bundle` name) into one merged PEM ConfigMap per bot, returns the volume, the mount and the four environment variables (`SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`, `REQUESTS_CA_BUNDLE`, `GIT_SSL_CAINFO`). Adds the egress proxy's interception CA when Decision 8 turns interception on. Returns the bundle hash for the `EgressEnforced` condition message and the audit log. Refuses `secretRef` sources when the PlatformProfile forbids Secrets in the guest (Decision 22).

#### `agent-operator/deploy/internal/argocd/health/agent.lua` (Create)

- **Type / Scope**: Lua, Argo CD custom health check for `agents.kaseonedge.dev/Agent`. Internal deployment only.
- **Proposed Changes**: Implements the health mapping table: Progressing when status is missing or `observedGeneration` is behind, Degraded on `Degraded=True`, Suspended on `Suspended=True`, Healthy on `Ready=True`, Progressing otherwise. Registered in our Argo CD through `resource.customizations.health` in the internal overlay. Needed because Argo CD otherwise reports a custom kind Healthy as soon as it exists.

#### `agent-operator/charts/agent-operator/templates/argocd-health-configmap.yaml` (Create)

- **Type / Scope**: Helm template, customer-facing, off by default (`argocd.healthCheck.enabled: false`).
- **Proposed Changes**: Ships the same Lua check as a ConfigMap fragment a customer can merge into their own `argocd-cm`. The chart does not patch `argocd-cm` itself, because that object belongs to the customer's Argo CD installation. Include this file only if a customer-facing equivalent is wanted; otherwise the Lua text goes into the chart documentation.

#### `agent-operator/config/samples/agent_with_additions.yaml` (Create)

- **Type / Scope**: YAML sample, kustomize `config/samples/`.
- **Proposed Changes**: One `Agent` that sets every addition once: a ConfigMap-backed `trust` bundle, an upstream `proxy`, `locale`, one sidecar, one init container, extra volume, `dns.config`, `mcp` servers, `observability.otlp`, `backup.export`, `deletionPolicy`, `suspend: false`. Uses a placeholder registry host, no Zot hostname. Used by the render tests as input and by the docs as the reference for the additions.
