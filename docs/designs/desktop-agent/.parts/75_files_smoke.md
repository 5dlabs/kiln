### Smoke test, images and internal distribution

Operator paths are relative to `agent-operator/` (location is Decision 11). None of them exists yet. The file list is written against the drafting baselines: Decision 70 Option A (one image per engine), Decision 71 Option A (npm package layout), Decision 16 Option A (Claude Code first), Decision 6 Option B. T3 fork paths are relative to `/Users/edge/t3code`. Zot hostnames may appear only in files under `deploy/internal/` and `.buildkite/`.

#### `agent-operator/images/operator/Dockerfile` (Create)

- **Type / Scope**: Container build, operator controller.
- **Proposed Changes**: Multi-stage build: Go builder stage, then a distroless static, non-root final stage holding the manager binary. Build arguments for target OS and architecture. No registry name in the file.

#### `agent-operator/images/bot/Dockerfile.base` (Create)

- **Type / Scope**: Container build, shared bot base (`bot-base`).
- **Proposed Changes**: LTS slim base; Node at the version the fork pins; `git`, `ca-certificates`, `tini`; a non-root `agent` user with home `/home/agent` (the PVC mount point; no `subPath`, which Kata does not support). Copies the T3 server build output and installs its external native packages for the target architecture (Decision 71 baseline). Leaves out the browser feature's Chrome libraries. The T3 build context comes from the fork's build recipe below.

#### `agent-operator/images/bot/Dockerfile.claude-code` (Create)

- **Type / Scope**: Container build, engine image for the smoke test.
- **Proposed Changes**: `FROM` the base by digest; installs a pinned version of the Claude Code CLI on `PATH`; records the engine version in an image label so `status.versions` can report it. First engine image built (Decision 16 baseline).

#### `agent-operator/images/bot/Dockerfile.hermes` (Create)

- **Type / Scope**: Container build, second engine image.
- **Proposed Changes**: `FROM` the base; installs Python 3.14 and a pinned Hermes with the `acp` extra; sets `HERMES_HOME` under `/home/agent`. Built after the smoke test passes, or first if Decision 16 goes to Option B. Read-only root filesystem behaviour for Hermes is unverified.

#### `agent-operator/images/bot/entrypoint.sh` (Create)

- **Type / Scope**: Shell script, PID 1 wrapper for every bot image (run under `tini`).
- **Proposed Changes**: Sets `HOME`, `T3CODE_HOME`, port 3773, no-browser, browser sandbox off, port discovery off, analytics off; creates the home layout on first start; clones the workspace repository if absent; then `exec`s `t3 serve` with an explicit host. Prints no token, pairing URL or credential to the log (the default headless start prints them; the script must suppress or redirect that output; how is unverified).

#### `agent-operator/images/bot/.dockerignore` (Create)

- **Type / Scope**: Build context filter.
- **Proposed Changes**: Excludes everything except the Dockerfiles, the entrypoint and the staged T3 build output, so no dev state or secrets file can enter an image.

#### `agent-operator/.buildkite/pipeline.yml` (Create)

- **Type / Scope**: CI pipeline for the operator repository.
- **Proposed Changes**: Steps: lint, `make manifests generate` with a clean-diff check, `make test`, kind e2e, hostname-scope check, then (branch builds only) build, sign and push of the operator and bot images, and a digest artifact. Registry credential and signing key are named Buildkite secrets; no value in the file. No step deploys. Validated against the Buildkite pipeline schema before commit.

#### `agent-operator/hack/build-images.sh` (Create)

- **Type / Scope**: Build script called by the pipeline and usable locally.
- **Proposed Changes**: Builds each image for the node architecture, tags `<branch>-<short commit>`, takes the registry from an environment variable (no default), writes `digests.json`.

#### `agent-operator/hack/sign-and-push.sh` (Create)

- **Type / Scope**: Publish script.
- **Proposed Changes**: Pushes by digest to the registry given in the environment and signs each digest with cosign using a key reference supplied by name. Refuses to run on `main` unless an explicit approval variable is set by a person.

#### `agent-operator/hack/check-internal-hostnames.sh` (Create)

- **Type / Scope**: Static check.
- **Proposed Changes**: Fails if the internal registry hostname pattern appears outside `deploy/internal/` and `.buildkite/`. Enforces G6 mechanically.

#### `agent-operator/hack/preflight.sh` (Create)

- **Type / Scope**: Read-only cluster checks.
- **Proposed Changes**: Runs the `get`, `describe` and `auth can-i` commands for pre-flight checks 2 to 9 and 13 and prints a pass, fail or unknown line per check. Creates nothing, reads no Secret data, and prints which checks need a person with node access (KVM, containerd trust). Run only after Simon approves cluster access.

#### `agent-operator/cosign.pub` (Create)

- **Type / Scope**: Public verification key.
- **Proposed Changes**: The public half of the signing key, referenced by the smoke `Agent`'s `image.verification` block. The private key stays in the vault and is referenced by name only.

#### `agent-operator/deploy/internal/argocd/agent-operator-smoke.yaml` (Create)

- **Type / Scope**: Argo CD `Application` (internal only).
- **Proposed Changes**: Source: the Entire-hosted repository, `targetRevision` the smoke branch (not `main`), path `deploy/internal/overlays/servers-com-smoke`. Manual sync, no prune, no self-heal. AppProject name to be confirmed in pre-flight check 8. Includes, as a comment block, the custom health check for `Agent` to be added to `argocd-cm` with approval.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/kustomization.yaml` (Create)

- **Type / Scope**: Kustomize overlay root.
- **Proposed Changes**: Pulls `config/default`, lists the files below, sets image digests, declares the three namespaces and the sync-wave annotations (CRDs, `PlatformProfile`, operator, egress proxy, `OnePasswordItem` and `ProviderProfile`, `Agent`).

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/platformprofile.yaml` (Create)

- **Type / Scope**: `PlatformProfile` for our cluster.
- **Proposed Changes**: Capability values filled from the pre-flight results (CNI features, the Kata RuntimeClass and its VMM, storage classes proven under Kata, KVM node selector, snapshot and exposure modes). Every value not yet checked carries an `# unverified` comment.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/registry-patch.yaml` (Create)

- **Type / Scope**: Kustomize patch. The only manifest where a Zot hostname appears.
- **Proposed Changes**: Sets the generic `image.registry` / `image.rewrite` values for the operator Deployment and `PlatformProfile.spec.registry.rewrite` to our Zot host, and references the pull Secret by name. Same fields a customer sets for their own registry.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/pull-secret-onepassworditem.yaml` (Create)

- **Type / Scope**: `OnePasswordItem` for the registry pull credential.
- **Proposed Changes**: References the vault item by path (vault "Hedgehog Master Secrets", item name to be confirmed) and produces the pull Secret in each namespace that pulls. No value.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/onepassworditem.yaml` (Create)

- **Type / Scope**: `OnePasswordItem` objects for the model provider credential and the bot's API key.
- **Proposed Changes**: Two items by name only: the model credential, placed in `agent-egress` under the Decision 22 proxy-injection path (or the bot namespace under the environment path), and the `spec.auth` API key. Item names to be confirmed with Simon.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/providerprofile.yaml` (Create)

- **Type / Scope**: `ProviderProfile`.
- **Proposed Changes**: Type `anthropic`, model `claude-fable-5-2`, `credentials.secretRef` naming the synced Secret, `injection.mode` per Decision 22.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/agent-smoke.yaml` (Create)

- **Type / Scope**: The one `Agent` for the smoke test, namespace `agents-smoke`.
- **Proposed Changes**: `workload.mode: stateful`; supplied `storage.storageClassName` and size; engine Claude Code; `sandbox.provider: kata`; `exposure` and `auth` (API key) turned on explicitly; `webhooks` and `ingress.cloudflareTunnel` disabled; `approvalPolicy` gating shell; image by digest with the verification block; every schema-only group left at its default.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/egress-allowlist-patch.yaml` (Create)

- **Type / Scope**: Kustomize patch on the `Agent`.
- **Proposed Changes**: Sets `sandbox.network.egress` to `allowlist` with the model provider host and, if the workspace is cloned over the network, the git host. Kept as a separate patch so the allowlist is reviewed on its own.

#### `agent-operator/deploy/internal/overlays/servers-com-smoke/egress-proxy.yaml` (Create)

- **Type / Scope**: Reference to the egress proxy deployment in `agent-egress`.
- **Proposed Changes**: Pins the upstream Envoy image by digest (mirrored into the internal registry through the same rewrite). The proxy's own manifests belong to the operator part (Decision 8); this file only selects them for the overlay.

#### `agent-operator/test/e2e/e2e_suite_test.go` (Create)

- **Type / Scope**: Go e2e suite entry (kind).
- **Proposed Changes**: Brings up kind, loads the locally built operator image, installs CRDs and the operator, and runs the tests below. No Kata, no real engine, no network to a model provider.

#### `agent-operator/test/e2e/kind-config.yaml` (Create)

- **Type / Scope**: Minimal kind cluster configuration for CI e2e only.
- **Proposed Changes**: One node, default settings. The fuller local smoke path and its `PlatformProfile` are in `test/kind/*` and `config/samples/platformprofile_kind.yaml`, owned by the Kind part (`.parts/23_kind.md`); if that part's configuration serves CI as well, this file is dropped in its favour.

#### `agent-operator/test/e2e/admission_test.go` (Create)

- **Type / Scope**: e2e tests for CUJ 5 and Decision 6 reporting.
- **Proposed Changes**: Applies invalid objects (`runtimeClassName: gvisor` under own-kernel, egress `allow-all`, FQDN egress without the capability, a non-default value in a schema-only group, `webhooks.enabled: true`) and asserts rejection with the field named. Asserts the `FieldNotEnforced` event for accepted schema-only groups.

#### `agent-operator/test/e2e/policy_render_test.go` (Create)

- **Type / Scope**: e2e tests for rendered children.
- **Proposed Changes**: Applies a valid `Agent` and asserts the StatefulSet, PVC template, default-deny policies in both directions, ServiceAccount with no token, and no Service while `exposure` is off. Asserts the Service and ingress allow rule appear when `exposure` is on.

#### `agent-operator/test/e2e/testdata/` (Create)

- **Type / Scope**: Manifests used by the e2e tests and by step 4 of the manual smoke script.
- **Proposed Changes**: Valid and invalid `Agent` samples with a neutral registry placeholder. No internal hostname.

#### `agent-operator/docs/smoke-test.md` (Create)

- **Type / Scope**: Runbook.
- **Proposed Changes**: Pre-flight checks, the numbered smoke script with evidence to capture, the negative checks, rollback, the guardrails, and the list of groups not enforced under Decision 6. States what a run without KVM does and does not prove.

#### `agent-operator/docs/internal-distribution.md` (Create)

- **Type / Scope**: Internal build and distribution notes.
- **Proposed Changes**: How images are built, tagged, signed and pinned; the hostname rule; how the overlay sets the generic registry values; no public publishing. Names the registry only by role ("internal registry"); the hostname stays in `deploy/internal/`.

#### `scripts/build-bot-server.ts` (Create; path unverified)

- **Type / Scope**: T3 fork build recipe for the headless server used in the bot image.
- **Proposed Changes**: Runs the existing server build and stages `apps/server/dist` plus a manifest of the external native packages into one output directory for the image build. The fork already has `scripts/build-cli-archive.ts` and `apps/server` `build:exe`; if either already produces a usable Linux artifact, this script is not created and the documentation page below describes that command instead. To be settled by reading those two scripts before writing anything.

#### `docs/operations/bot-image.md` (Create)

- **Type / Scope**: T3 fork maintainer procedure.
- **Proposed Changes**: How to build the server for a container, the environment variables and policy file a container needs, the readiness endpoint, the home layout on one volume, and what is left out. The fork's AGENTS.md puts instructions for operating an installed server in the user guides, so the run-time half may belong in `docs/user/remote-access.md` instead; the split is settled at implementation time.
