Files for the webhooks part. Paths are relative to the operator repository root (location is Decision 11). The list is written against the drafting baselines of Decision 80 (Option B: the engine's native receiver verifies), Decision 81 (Option A: separate `cloudflared` Deployment with direct egress), Decision 82 (Option B: route class and hostname from the `PlatformProfile`) and Decision 83 (Option A: reject while suspended). API type files are listed by the agent-crd part.

#### `agent-operator/internal/render/webhooks.go` (Create)

- **Type / Scope**: Go, child-object renderer.
- **Proposed Changes**: Builds the `<agent>-webhooks` Service, one `Ingress` or Gateway `HTTPRoute` per `webhooks.routes[]` entry (exact path, listed methods), and the NetworkPolicy / CiliumNetworkPolicy ingress rule that opens only the receiver port to the ingress controller, Gateway or `cloudflared` pods. Renders nothing when `webhooks.enabled` is false. Returns 503 routing while `Suspended` is true.

#### `agent-operator/internal/render/webhooks_test.go` (Create)

- **Type / Scope**: Go, unit tests.
- **Proposed Changes**: Table tests: disabled renders no objects; one route object per webhook; no prefix or catch-all match; policy rule names only the receiver port and the expected source pods; Cilium L7 rule lists only enabled paths; `exposure` objects are untouched.

#### `agent-operator/internal/render/cloudflared.go` (Create)

- **Type / Scope**: Go, child-object renderer.
- **Proposed Changes**: Builds the `cloudflared` Deployment (image through `image.rewrite` and `allowedRegistries`, replicas, resources), its config with one ingress rule per `routes[]` entry plus a final 404 rule, the credentials Secret mount, and the egress policy for the `cloudflared` pod only (tunnel edge plus DNS). Never adds an egress rule to the bot pod.

#### `agent-operator/internal/render/cloudflared_test.go` (Create)

- **Type / Scope**: Go, unit tests.
- **Proposed Changes**: Checks that only enabled webhook paths appear in the tunnel config, that a route naming a missing webhook is an error, that the credential is mounted only in `cloudflared`, and that the bot's policy is unchanged when the tunnel is turned on.

#### `agent-operator/internal/webhooks/hermes.go` (Create)

- **Type / Scope**: Go, per-engine config rendering.
- **Proposed Changes**: Maps `webhooks.routes[]` onto Hermes `platforms.webhook` routes on port 8644 (`/webhooks/<name>`), including the mapping from `signature.header` / `.algorithm` to a pinned signature scheme. Returns a typed error for combinations Hermes cannot express so the controller can set a condition.

#### `agent-operator/internal/webhooks/openclaw.go` (Create)

- **Type / Scope**: Go, per-engine config rendering.
- **Proposed Changes**: Maps routes onto OpenClaw `hooks.enabled`, `hooks.path`, `hooks.token` and `hooks.mappings`. Reports routes that require HMAC as unsupported under the Decision 80 baseline.

#### `agent-operator/internal/webhooks/t3.go` (Create)

- **Type / Scope**: Go, per-engine config rendering and T3 API client.
- **Proposed Changes**: For bots whose harness is the T3 server (Claude Code under the Decision 1 baseline), creates or updates one webhook scheduled task per route through the T3 API, reads back the generated `/api/hooks/<taskId>/<token>` path, and supplies the rewrite target to `render/webhooks.go`. Records the limits the T3 server fixes (1 MiB, 60 per minute, HMAC-SHA256 only).

#### `agent-operator/internal/webhooks/webhooks_test.go` (Create)

- **Type / Scope**: Go, unit tests.
- **Proposed Changes**: Golden-file tests: one `spec.webhooks` input rendered for each engine; unsupported combinations produce the expected typed errors; no secret value appears in any rendered ConfigMap.

#### `agent-operator/internal/auth/apikey.go` (Create)

- **Type / Scope**: Go, scope model and Secret reference resolution.
- **Proposed Changes**: Defines the scope names and validation for `auth.apiKey.scopes`, resolves `secretRef` for `auth.apiKey` and `ingress.cloudflareTunnel.apiKey` (existence, key present, same namespace), and computes expiry from `expiresAfter`. Holds references and hashes only, never values. How the key is honoured by the T3 server is Decision 63 (desktop part).

#### `agent-operator/internal/auth/apikey_test.go` (Create)

- **Type / Scope**: Go, unit tests.
- **Proposed Changes**: Scope validation, missing Secret or key, expiry arithmetic, and a check that no code path logs or returns key material.

#### `agent-operator/config/samples/agent_with_webhook.yaml` (Create)

- **Type / Scope**: YAML, sample `Agent`.
- **Proposed Changes**: A minimal Agent with `webhooks.enabled: true`, one route with a source allowlist and HMAC `secretRef`, and `ingress.cloudflareTunnel` enabled with `credentialsRef` and `apiKey.secretRef`. Secret names are placeholders; no values and no registry hostnames.

#### `agent-operator/docs/webhooks.md` (Create)

- **Type / Scope**: Markdown, operator documentation.
- **Proposed Changes**: Explains the fields, the verification order, what each engine supports and does not, the `cloudflared` egress exception, the 1Password items to create, and how to test a route with a signed request.

#### `agent-operator/images/prime-webhook-shim/` (Create) — FUTURE, not part of the smoke test

- **Type / Scope**: Container image (Dockerfile and receiver source).
- **Proposed Changes**: The receiver described in "Prime Agent webhook gap": route matching, the four checks, prompt templating, idempotency dedupe, forward to Prime, 202 with `runId`, metrics, audit and dead-letter. Not started until `prime-agent --help` confirms the forward mode.

#### `agent-operator/internal/webhooks/prime_shim.go` (Create) — FUTURE, not part of the smoke test

- **Type / Scope**: Go, per-engine config rendering and sidecar injection.
- **Proposed Changes**: Renders shim config from `spec.webhooks` and injects the shim container only when `webhooks.enabled` is true and the engine is `prime`. Until it exists, admission rejects that combination.
