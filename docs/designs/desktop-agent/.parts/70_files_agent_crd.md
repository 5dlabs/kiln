### Agent CRD: API types, defaults, validation, samples

Written against the drafting baselines of Decision 5 (Option A), Decision 14 (Option A), Decision 20 (Option A), Decision 30 (Option B) and Decision 31 (Option A). Controllers and renderers are listed by the operator part.

#### `agent-operator/api/v1alpha1/agent_types.go` (Create)

- **Type / Scope**: Go API types; `Agent`, `AgentList`, `AgentSpec` root.
- **Proposed Changes**: Declares the `Agent` kind (namespaced, `status` subresource, printer columns) and the top-level `AgentSpec` with every key fixed in the writer brief. Holds the small groups directly: `engine`, both profile references, `workload`, `storage`, `resources`, `scheduling`, `securityContext`, `identity`, `probes`, `rollout`, `tenancy`. Embeds corev1 types where the field is a pass-through (`ResourceList`, `Affinity`, `Toleration`, `Probe`). The common-pattern fields and `AgentStatus` are added to this package by the other CRD part.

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
- **Proposed Changes**: Rules that need only the `Agent` itself: immutability of `workload.mode`, `storage.storageClassName` and `accessModes`; `storage.size` may only grow; tag-or-digest and no `latest`; at least one budget cap; at most one of `exposure.gateway` and `exposure.ingress`; `auth.apiKey.secretRef` required when exposed; label-value format for `tenancy`; `allowCIDRs` must not overlap the metadata address; rejected values `ephemeral` and `cursor`. Written as CEL where the rule fits, with the same rule as a Go function for unit tests and for a webhook if Decision 10 selects one. Checks against the `PlatformProfile` are not here; they belong to `internal/policy/`.

#### `agent-operator/api/v1alpha1/agent_defaults_test.go` (Create)

- **Type / Scope**: Go unit tests.
- **Proposed Changes**: Applies defaults to the minimal sample and asserts that every decided group is non-nil in the result and that each default equals the value in the design's field tables. Covers the per-engine `configMode` default. This is the test for "present after defaulting".

#### `agent-operator/api/v1alpha1/agent_validation_test.go` (Create)

- **Type / Scope**: Go unit tests, table-driven; envtest for the CEL rules.
- **Proposed Changes**: One accepted and one rejected case per rule in `agent_validation.go`, asserting that the rejection message names the field. Includes the CUJ 5 cases that need no profile (`allow-all`, `ephemeral`).

#### `agent-operator/config/crd/bases/agents.kaseonedge.dev_agents.yaml` (Create, generated)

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
