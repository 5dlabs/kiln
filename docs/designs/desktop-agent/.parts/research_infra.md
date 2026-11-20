# Infra research for agent-operator (fetched 13 Nov 2026)

Legend: **[V]** read from a primary source this session; **[U]** unverified (secondary source, inference, or not found). Release pages show day/month only; year 2026 inferred from asset timestamps.

## 1. Kata Containers (4.3.1, 21 Oct) [V]

- **Install:** `helm install kata-deploy oci://ghcr.io/kata-containers/kata-deploy-charts/kata-deploy --version <tag>`. Default `deploymentMode: job` (one node-pinned Job per node; `daemonset` optional). `k8sDistribution`: k8s/k3s/rke2/k0s/microk8s. Untolerated taints exclude nodes.
- **Prereqs:** bare metal or nested virt; `/dev/kvm`; modules `vhost_vsock`, `vhost_net`; K8s >= 1.22; containerd 2.1+ recommended (CRI-O supported).
- **RuntimeClasses (default chart):** `kata-qemu-runtime-rs` (default shim since 4.0), `kata-qemu` (Go runtime, deprecated, no removal date), `kata-clh-runtime-rs`, `kata-clh`, `kata-dragonball`. `kata-fc` is **not** default: needs `try-kata-fc` profile plus an operator-provisioned devmapper thin-pool. Restrict with `shims.disableAll: true` + per-shim `enabled: true`.
- **Pod overhead:** `runtimeClasses.overheadEnabled: true`; built-in defaults not published in docs. Example figures in chart comments: 160Mi/250m. Actual default **[U]** — read `kubectl get runtimeclass -o yaml` after install.
- **Storage:** rootfs/volumes go over virtio-fs (one `virtiofsd` per VM) unless a block-based snapshotter is used; block devices are hot-plugged. Direct-assigned block volumes (`csi-kata-directvolume`, `kata-ctl direct-volume add`) are documented only for runtime-rs + Dragonball.
  - Filesystem-mode PVCs from any CSI driver (local-path, OpenEBS, Longhorn, Rook-Ceph RBD) are kubelet-mounted on the host then shared via virtio-fs, so they should work at virtio-fs performance; `volumeMode: Block` is hot-plugged. **[U]** — no per-driver compatibility matrix found; test the chosen StorageClass.
- **Limits [V]:** `subPath` "is not supported by Kata Containers at the moment"; `hostNetwork` unsupported; no checkpoint/restore; block-backed `emptyDir` ignores `sizeLimit`; privileged = elevated inside guest only; `/proc` bind mounts mostly blocked. fsGroup: required explicitly for guest-pulled images; unsupported on direct block passthrough per a 2022 write-up **[U]**.
- **Security:** 4.3.0 fixed an over-permissive annotation allowlist (CVSS 7.9, review existing installs) and a dragonball virtio guest-to-host escape. Do not widen `containerd.extraPodAnnotations` to `io.katacontainers.*`.
- **Cilium notes [V]:** with kube-proxy replacement set `socketLB.hostNamespaceOnly=true`. Kata copies device MTU but ignores route MTU, so tunnel overhead causes drops; preferred fix is a NET_ADMIN initContainer running `ip route replace` with reduced MTU (e.g. 1450 for VXLAN), or lower cluster MTU.
- Sources: https://github.com/kata-containers/kata-containers/releases · https://kata-containers.github.io/kata-containers/installation/ · https://kata-containers.github.io/kata-containers/kata-deploy-runtimeclasses/ · https://github.com/kata-containers/kata-containers/blob/main/docs/Limitations.md · https://kata-containers.github.io/kata-containers/design/architecture/storage · https://docs.cilium.io/en/stable/network/kubernetes/kata/

## 2. kubernetes-sigs/agent-sandbox (v1.0.11, 12 Nov) [V]

- **APIs:** `Sandbox` in `agents.x-k8s.io/v1beta1`; `SandboxTemplate`, `SandboxClaim`, `SandboxWarmPool` in `extensions.agents.x-k8s.io`. Install: `sandbox-with-extensions.yaml` from releases, or Helm (CRDs must be applied manually on upgrade).
- **SandboxSpec:** `podTemplate` (required), `volumeClaimTemplates` (immutable, max 128, PVC named `<template>-<sandbox>`, owned by Sandbox), `service` (*bool, headless Service), `failedPodPolicy` (`Retain`|`Recreate`, 5s–5m backoff, added v1.0.8), `shutdownTime`, `shutdownPolicy` (`Delete`|`Retain`), `operatingMode` (`Running`|`Suspended`; suspend deletes Pod, keeps PVCs). No `replicas` field in v1beta1 types (single pod by design).
- **Status:** `serviceFQDN`, `podIPs`, `nodeName`, conditions `Ready`, `Suspended`, `PodScheduled`, `Finished`.
- **SandboxTemplate:** `networkPolicyManagement` `Managed` (default; nil policy = ingress only from Sandbox Router, egress public internet only, RFC1918 + metadata blocked) or `Unmanaged` ("lets external systems such as Cilium manage networking"); `envVarsInjectionPolicy`, `volumeClaimTemplatesPolicy` default `Disallowed`.
- **Clients:** Go `sigs.k8s.io/agent-sandbox/clients/go/sandbox`; Python `k8s-agent-sandbox`; TypeScript; optional Sandbox Router. Delegates isolation to RuntimeClass (Kata/gVisor).
- **vs StatefulSet:** Sandbox is a singleton with stable hostname + PVCs, plus suspend/resume, TTL, warm pools, claims. StatefulSet gives ordinals, rolling updates, `persistentVolumeClaimRetentionPolicy`, and no extra controller dependency. For an always-on bot, StatefulSet(replicas=1) is sufficient; Sandbox pays off if suspend/TTL/warm pools are wanted. (Comparison is my assessment, not from docs.)
- Sources: https://github.com/kubernetes-sigs/agent-sandbox/releases · https://raw.githubusercontent.com/kubernetes-sigs/agent-sandbox/main/api/v1beta1/sandbox_types.go · https://agent-sandbox.sigs.k8s.io/docs/

## 3. Cilium egress control (1.20.4, 23 Oct) [V]

- **Default deny:** an endpoint becomes default-deny per direction as soon as any policy with that direction selects it. `enableDefaultDeny.{ingress,egress}: false` adds allows without flipping the mode (does not apply to L7 rules).
- **toFQDNs:** `matchName` / `matchPattern` (`*` within a label, `**.` any depth). Requires `--enable-l7-proxy=true` **and** a DNS rule (`toPorts 53` + `rules.dns`) to kube-dns: "toFQDNs rules do nothing if there is no L7 DNS rule covering the endpoint." Cannot combine with `toEndpoints`/`toCIDR` in one rule. IPs are learned only from proxied DNS answers; 50 IPs per hostname per endpoint; FQDN selectors multiply identities. Allow-by-IP means shared CDN IPs over-allow.
- **L7 HTTP:** `method`, `path`, `host` regex, `headers`, `headerMatches`; deny returns 403. Enforced by node-local Envoy (DaemonSet or embedded).
- **TLS interception:** `terminatingTLS`/`originatingTLS` on a toFQDNs rule; needs an internal CA trusted in the pod and a cert **per destination**.
- **CiliumEnvoyConfig / CCEC:** needs `kubeProxyReplacement=true`, `envoyConfig.enabled=true`; minimal validation, cluster-admin only. cilium-envoy build enables `ext_proc`, `ext_authz`, `dynamic_forward_proxy`, `sni_dynamic_forward_proxy`, `wasm`, `oauth2`, `jwt_authn`, `rbac`; **`credential_injector` and `lua` are compiled out**.
- **Egress gateway:** `CiliumEgressGatewayPolicy` only SNATs via a gateway node (needs BPF masquerade + KPR, CRD identity mode); no proxy redirect.
- **Forcing traffic through a separate Envoy:** no native "redirect to external proxy" primitive found **[U]**. Practical pattern: CNP allows egress only to the proxy pods (`toEndpoints`) + DNS; workload uses `HTTPS_PROXY` (explicit CONNECT). Consequence: Cilium sees only pod→proxy; pod-side `toFQDNs` is meaningless (proxy resolves names), so the FQDN allowlist must live in the proxy, with a second CNP `toFQDNs` on the proxy pod as a backstop. Transparent redirect would need iptables/TPROXY in the pod netns, awkward under Kata **[U]**.
- Sources: https://docs.cilium.io/en/stable/security/policy/intro/ · https://docs.cilium.io/en/stable/security/policy/layer3/ · https://docs.cilium.io/en/stable/security/policy/layer7/ · https://docs.cilium.io/en/stable/security/tls-visibility/ · https://docs.cilium.io/en/stable/network/servicemesh/l7-traffic-management/ · https://docs.cilium.io/en/stable/network/egress-gateway/egress-gateway/ · https://raw.githubusercontent.com/cilium/proxy/main/envoy_build_config/extensions_build_config.bzl

## 4. Envoy forward proxy, DLP, credential injection (Envoy 1.40.2, 27 Oct) [V]

- **Dynamic forward proxy:** HTTP filter `envoy.filters.http.dynamic_forward_proxy` + cluster `envoy.clusters.dynamic_forward_proxy` sharing a DNS cache. Docs warn of confused-deputy/SSRF (localhost, link-local, metadata, private nets): add default-deny RBAC.
- **HTTPS bodies:** CONNECT tunnels and the SNI forward proxy pass TLS through; body DLP and header injection require terminating TLS with an internal CA. No upstream on-demand cert-minting ("bumping") filter found; only an experimental PoC (`epk/envoy-egress-mitm`) **[U]**. Without MITM: host allowlist only.
- **ext_proc:** bidirectional gRPC; can mutate headers/bodies/trailers or return an immediate response. Body modes `NONE` (default), `STREAMED`, `BUFFERED` (error past buffer limit), `BUFFERED_PARTIAL`, `FULL_DUPLEX_STREAMED`. The right hook for DLP. ext_authz comparison not fetched **[U]**.
- **credential_injector:** `envoy.extensions.filters.http.credential_injector.v3.CredentialInjector`; sources Generic (SDS/file secret, `header`, `header_value_prefix`) and OAuth2 client-credentials; `overwrite`, `allow_request_without_credential`. Documented for workload identity, not end-user auth.
- **Packaged projects:**
  - **agentgateway** v1.7.0 (27 Oct), Apache-2.0, Rust, hosted by Agentic AI Foundation (LF). MCP auth/OIDC, guardrails incl. tool outputs, CEL MCP guardrails, egress credential injection, K8s CRDs (`AgentgatewayBackend`, …). TLS interception not mentioned.
  - **Envoy AI Gateway** v1.2.1 (6 Nov), Apache-2.0; CRDs `AIGatewayRoute`, `AIServiceBackend`, `BackendSecurityPolicy` (credential injection, `credentialOverride`), `MCPRoute` at `v1beta1`. An LLM/MCP reverse gateway, not a general forward proxy.
  - **kgateway** v2.5.2 (13 Nov), Apache-2.0, CNCF sandbox; agentgateway control plane moved out at 2.3.0.
- Sources: https://github.com/envoyproxy/envoy/releases · https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_filters/dynamic_forward_proxy_filter · https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_filters/credential_injector_filter · https://www.envoyproxy.io/docs/envoy/latest/api-v3/extensions/filters/http/ext_proc/v3/processing_mode.proto · https://github.com/agentgateway/agentgateway/releases · https://github.com/envoyproxy/ai-gateway/releases · https://github.com/kgateway-dev/kgateway

## 5. ToolHive (v0.65.0, 13 Nov; Apache-2.0) [V]

- **Install:** `oci://ghcr.io/stacklok/toolhive/toolhive-operator-crds` then `.../toolhive-operator`, ns `toolhive-system`. Docs pin chart `0.12.1` (current chart version **[U]**). `operator.rbac.scope`: `cluster` | `namespace`.
- **CRDs (`toolhive.stacklok.dev/v1beta1`):** MCPServer, MCPRemoteProxy, MCPServerEntry, VirtualMCPServer, MCPGroup, MCPOIDCConfig, MCPExternalAuthConfig, MCPAuthzConfig, MCPToolConfig, MCPTelemetryConfig, MCPWebhookConfig, VirtualMCPCompositeToolDefinition, EmbeddingServer, MCPRegistry (deprecated).
- **Client path:** Service `mcp-<name>-proxy`, port `proxyPort` (8080), path `/mcp`. VirtualMCPServer Service name **[U]**.
- **Auth:** `oidcConfigRef` → MCPOIDCConfig `inline` or `kubernetesServiceAccount` (client presents its projected SA token; unique `audience` per server). Without it "the proxy runs UNAUTHENTICATED". Cedar authz via `authzConfig`/`authzConfigRef`. Upstream auth: MCPExternalAuthConfig types `tokenExchange`, `headerInjection`, `bearerToken`, `unauthenticated`, `embeddedAuthServer`, `awsSts`, `upstreamInject`, `obo`, `xaa`.
- **Secrets:** `spec.secrets[]` {name, key, targetEnvName}, same-namespace K8s Secret → works with 1Password operator output.
- **Limit:** `spec.permissionProfile` is deprecated and ignored on Kubernetes; network isolation must come from NetworkPolicy/CNP.
- Sources: https://github.com/stacklok/toolhive/releases · https://docs.stacklok.com/toolhive/reference/crd-spec · https://docs.stacklok.com/toolhive/reference/crds/mcpserver · https://docs.stacklok.com/toolhive/guides-k8s/run-mcp-k8s · https://docs.stacklok.com/toolhive/guides-k8s/auth-k8s · https://docs.stacklok.com/toolhive/guides-k8s/deploy-operator

## 6. OpenConnector = `oomol-lab/open-connector` [V]

- Self-hostable connector gateway for agents ("alternative to Composio/Pipedream"): 1,000+ providers, 10,000+ Actions; credentials stay server-side.
- **Surface:** MCP at `/mcp` (tools `list_apps`, `search_actions`, `get_action_guide`, `execute_action`), HTTP `/v1/actions/*`, `/openapi.json`. Runtime tokens (separate from admin token) + built-in OAuth 2.1 server (DCR, PKCE). Policy via `OOMOL_CONNECT_ALLOWED_ACTIONS` / `_BLOCKED_ACTIONS`.
- **Runtime:** Node 22+; SQLite (default) or PostgreSQL 15+ (manual migrations); Helm chart with PVC/Postgres/NetworkPolicy options. Credential encryption only if an encryption key is supplied. Self-hosted OAuth providers need your own OAuth client apps.
- **License:** modified Apache-2.0 ("OpenConnector License"): self-host and embed allowed; offering it as a hosted connector service needs a commercial licence. <= v1.9.4 is plain Apache-2.0. Latest version and per-tenant scoping detail **[U]**.
- Fits behind ToolHive as an `MCPRemoteProxy`/`MCPServerEntry` backend (my inference).
- Sources: https://github.com/oomol-lab/open-connector · https://oomol.com/en/docs/openconnector-self-hosting/

## 7. 1Password [V]

- **Chart:** `1password/connect` (repo `https://1password.github.io/connect-helm-charts/`), chart 2.4.3 (22 Oct); Connect server v1.8.2 as of chart 2.4.0 (later bump **[U]**). `--set-file connect.credentials=1password-credentials.json --set operator.create=true --set operator.token.value=…`.
- **Operator** v1.12.1 (21 Oct): CRD `onepassword.com/v1` `OnePasswordItem` (short name `opi`), `spec.itemPath: vaults/<vault>/items/<item>`; Secret named after the CR, deleted with it. Env: `POLLING_INTERVAL` (600 s), `AUTO_RESTART` (false), `WATCH_NAMESPACE`.
- **Auto-restart:** `operator.1password.io/auto-restart` on namespace / Deployment / OnePasswordItem; Deployment annotations `item-path`, `item-name`. Docs name only **Deployments** — StatefulSet restart support **[U]**; agent-operator should roll its own StatefulSets on Secret hash change.
- **Modes:** Connect (`OP_CONNECT_HOST`/`OP_CONNECT_TOKEN`) or service account (`operator.authMethod=service-account`). One credential at a time; whole-item sync only.
- **Rate limits:** service accounts — Business 10,000 reads / 1,000 writes per hour per token, 50,000/day per account; Teams 1,000/100 per hour, 5,000/day. Connect caches locally; quotas apply only to its upstream fetches.
- **Bitwarden:** `sm-operator` chart (`https://charts.bitwarden.com/`), CRD `k8s.bitwarden.com/v1` `BitwardenSecret` (`organizationId`, `secretName`, `authToken`, `map[]`). Refresh min 180 s; machine-account token; self-hosted via URL overrides.
- Sources: https://www.1password.dev/k8s/operator/ · https://github.com/1Password/onepassword-operator/releases · https://github.com/1Password/connect-helm-charts/releases · https://www.1password.dev/service-accounts/rate-limits/ · https://www.1password.dev/connect/ · https://bitwarden.com/help/secrets-manager-kubernetes-operator/

## 8. Zot (v2.1.23, 2 Nov) and image verification [V]

- **Zot:** OCI-native; referrers API; cosign v3 bundles discovered via referrers. Extensions (sync, search, scrub, trust, ui) only in the full image.
  - `extensions.trust {enable, cosign, notation}`; upload keys to `/v2/_zot/ext/cosign`, certs to `/v2/_zot/ext/notation?truststoreType=ca`. Verification is **reported** (GraphQL `IsSigned`/`SignatureInfo`), not enforced on pull.
  - `sync.registries[]`: `urls`, `onDemand`, `pollInterval`, `onlySigned`, `content[].{prefix,destination,stripPrefix,tags}`, `certDir`.
  - Auth: htpasswd, LDAP, mTLS, API keys, bearer, and OIDC workload identity (`auth.bearer.oidc`) so kubelet/CI can use Kubernetes SA JWTs; `accessControl` repo-glob policies.
- **Cluster enforcement:** Kyverno 1.20.0 (12 Nov) `ImageValidatingPolicy` (`policies.kyverno.io/v1`); legacy `verifyImages` slated for removal around 1.20 **[U]**; CVE-2026-100704 fixed in 1.19.1 **[U]**. Sigstore policy-controller v0.15.1 (26 Mar) `ClusterImagePolicy`. Ratify v1.4.8 stable, v2.0.0-beta.2 (`config.ratify.sh/v2beta1`) with Gatekeeper.
- **Node level (not CRD):** containerd `config_path=/etc/containerd/certs.d`, `<registry>/hosts.toml` with `server`, `[host."https://zot…"] capabilities=["pull","resolve"]`, `ca`, `skip_verify`, `override_path`; `_default` fallback; no restart needed. Admission controllers need the registry CA and credentials configured separately. Kata guest-pull paths need the CA inside the guest **[U]**.
- Sources: https://github.com/project-zot/zot/releases · https://zotregistry.dev/v2.1.23/articles/verifying-signatures/ · https://zotregistry.dev/v2.1.23/articles/mirroring/ · https://zotregistry.dev/v2.1.23/articles/authn-authz/ · https://github.com/containerd/containerd/blob/main/docs/hosts.md · https://github.com/kyverno/kyverno/releases · https://github.com/sigstore/policy-controller/releases · https://github.com/notaryproject/ratify/releases

## 9. E2B and OpenSandbox [V]

- **E2B:** `Sandbox.create(network={"deny_out": lambda ctx: [ctx.all_traffic], "allow_out": ["api.example.com", "10.0.0.0/8"]})` (JS `denyOut`/`allowOut`); allow beats deny. Domain filtering only on 80 (Host) and 443 (SNI); no QUIC; blocked TCP may look connected. Public-beta egress proxy injects headers on MITM'd HTTPS (`network.rules[host].transform.headers`, secrets via `Secret.fill`; 10 domains/sandbox).
  - Long-lived: max continuous runtime 24 h (Pro) / 1 h (Hobby), reset by pause/resume; paused sandboxes kept indefinitely with memory + processes; clients disconnected on pause. Volumes (`Volume.create`, `volume_mounts`) are **private beta**. Not a drop-in for an always-on StatefulSet + PVC.
- **OpenSandbox** (alibaba/OpenSandbox, Apache-2.0, AAIF project): `POST /v1/sandboxes`, header `OPEN-SANDBOX-API-KEY`; body `image.uri`, `entrypoint`, `resourceLimits`, `timeout` (>= 60 s; **null = no auto-expiry**), `networkPolicy {defaultAction: deny, egress:[{action: allow, target: "pypi.org"}]}`, `volumes[]` (one backend each: pvc/host/ossfs; field schema **[U]**). Also `/pause`, `/resume`, `/renew-expiration`. Docker and Kubernetes runtimes; self-hosted, so long-lived + PVC is feasible in principle.
- Sources: https://docs.e2b.dev/sandbox/internet-access · https://docs.e2b.dev/sandbox/persistence · https://docs.e2b.dev/volumes · https://github.com/alibaba/OpenSandbox · https://raw.githubusercontent.com/alibaba/OpenSandbox/main/specs/sandbox-lifecycle.yml
