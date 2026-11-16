# Research B: settings inventory of comparable platforms (for the `Agent` CRD)

Fetched 2026-11-13 from primary docs/source. `[U]` = unverified this session (from memory or inferred; page not reachable). Sources at the end, referenced as `[Sn]`.

## (a) Daytona — sandbox create params [S1][S2][S3]

| Setting                                                                                         | Meaning                                                                                               |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `resources.cpu/memory/disk/gpu/gpuType`                                                         | vCPU, GiB, GiB, GPU units, GPU model or ordered fallback list. Defaults 1/1/3.                        |
| `snapshot` \| `image` (+ `buildInfo.dockerfileContent`)                                         | Start from a named snapshot, or a pinned image (`latest`/`stable` tags rejected), or a dynamic build. |
| class (container, linux-vm, windows, macOS, GPU)                                                | Isolation class; implied by the snapshot. `kvm` exposes nested virt.                                  |
| `envVars`, `labels`, `user`, `language`                                                         | Env, key-value metadata, OS user, code runtime.                                                       |
| `volumes[]{volumeId, mountPath, subpath}`                                                       | Mount shared (S3-backed) volumes.                                                                     |
| `autoStopInterval` (15 min; 0 = off)                                                            | Idle minutes before stop.                                                                             |
| `autoPauseInterval`                                                                             | Idle minutes before pause (pausable classes); exclusive with auto-stop.                               |
| `autoArchiveInterval` (7 d)                                                                     | Stopped minutes before archive to cold storage.                                                       |
| `autoDeleteInterval` (off; 0 = on stop), `ephemeral`                                            | Stopped minutes before deletion.                                                                      |
| `networkBlockAll` \| `networkAllowList` (≤10 IPv4 CIDRs) \| `domainAllowList` (≤100, wildcards) | Egress policy; at most one of the three; updatable live.                                              |
| `outboundProxyUrl`                                                                              | Create-only egress proxy.                                                                             |
| `public`                                                                                        | Port preview URLs reachable without auth.                                                             |
| `target`, `spot`                                                                                | Region; preemptible capacity.                                                                         |

## (b) E2B — `Sandbox.create` [S4][S5][S6][S7]

| Setting                                                                                 | Meaning                                                                                                 |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `template`                                                                              | Template name/ID; CPU/RAM (`cpuCount`, `memoryMB`) are baked into the template `[U: build-time flags]`. |
| `timeoutMs` / `timeout` (300 s; max 24 h Pro, 1 h Hobby)                                | Lifetime; `setTimeout` resets it.                                                                       |
| `lifecycle.onTimeout` = `kill` (default) \| `pause` (or `{action, mode: 'filesystem'}`) | What happens at timeout.                                                                                |
| `lifecycle.autoResume` (false)                                                          | Resume a paused sandbox on inbound activity.                                                            |
| `metadata`, `envs`                                                                      | String map; env vars.                                                                                   |
| `secure` (true)                                                                         | Sandbox daemon requires an access token.                                                                |
| `allowInternetAccess` (true)                                                            | False = deny `0.0.0.0/0`.                                                                               |
| `network.allowOut` (IP/CIDR/domain/wildcard), `network.denyOut` (IP/CIDR)               | Egress rules; allow beats deny; domain filtering only on 80/443.                                        |
| `network.dnsServers`, `network.rules`                                                   | Allowed resolvers; per-host header transforms (beta).                                                   |
| `allowPublicTraffic`, `maskRequestHost`, `httpsPorts`                                   | Create-only exposure options; `getHost(port)` gives the public host.                                    |
| `mcp`                                                                                   | MCP servers to enable.                                                                                  |
| `pause()` / `connect()`                                                                 | Memory+filesystem snapshot; paused sandboxes kept indefinitely.                                         |

## (c) OpenHands — config + Helm [S8][S9][S10]

| Setting                                                                                                                                                                                                                              | Meaning                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `core.max_iterations` (100)                                                                                                                                                                                                          | Step cap per task.                                                        |
| `core.max_budget_per_task` (0.0 = none)                                                                                                                                                                                              | Spend cap per task (USD).                                                 |
| `core.runtime` (`docker`\|`process`\|`remote`), `default_agent`, `file_store`                                                                                                                                                        | Sandbox provider, agent, state store.                                     |
| `llm.model`, `base_url`, `api_key`, `api_version`, `custom_llm_provider`                                                                                                                                                             | Provider config.                                                          |
| `llm.num_retries` (8), `retry_min_wait` (15), `retry_max_wait` (120), `retry_multiplier` (2.0), `timeout`                                                                                                                            | Retry/backoff.                                                            |
| `llm.temperature`, `max_input_tokens`, `max_output_tokens`, `caching_prompt`                                                                                                                                                         | Sampling, token caps, prompt cache.                                       |
| LLM fallback models                                                                                                                                                                                                                  | `[U]` not in the config reference; routed via LiteLLM proxy in the chart. |
| `sandbox.timeout` (120 s), `user_id` (1000), `base_container_image`, `use_host_network`, `runtime_extra_deps`, `runtime_startup_env_vars`, `volumes`                                                                                 | Command timeout, UID, image, network mode, env, mounts.                   |
| `sandbox.runtime_container_image`, `enable_gpu`, `close_delay`, `keep_runtime_alive`, `remote_runtime_resource_factor`                                                                                                               | `[U]` prebuilt image, GPU, idle close, keep-alive, size multiplier.       |
| `security.confirmation_mode` (false), `security.security_analyzer`                                                                                                                                                                   | Human approval of actions; risk analyzer.                                 |
| `[kubernetes]` (namespace, PVC size/class, CPU/memory request+limit, image pull secret, node selector, tolerations, privileged)                                                                                                      | `[U]` K8s runtime section.                                                |
| Helm: `image.*`, `global.agentServerImage.*`, `runtime-api.env.RUNTIME_CLASS`, `MEMORY_REQUEST`/`CPU_REQUEST`/`EPHEMERAL_STORAGE_SIZE`                                                                                               | Server image, sandbox image, runtimeClass, per-sandbox resources.         |
| Helm: `runtime-api.warmRuntimes.{enabled,count}`, `env.OH_SANDBOX_MAX_NUM_SANDBOXES`, `automation.runBehavior.sandboxCleanupDelaySeconds`                                                                                            | Warm pool, concurrency cap, cleanup delay.                                |
| Helm: `autoscaling.{enabled,minReplicas,maxReplicas,targetCPUUtilizationPercentage}`, `ingress.*`, `serviceAccount.*`, `securityContext.*`, `affinity`, `postgresql`/`redis`/`externalDatabase`, `keycloak`/`github`/`enterpriseSSO` | Standard chart knobs; no `nodeSelector`/`tolerations` at top level.       |

## (d) LangGraph Platform / LangSmith Deployment [S11][S12][S13][S14][S15]

| Setting                                                                                                                                                           | Meaning                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LangGraphPlatform` CR                                                                                                                                            | Operator renders Deployment/Service/Postgres/Redis from templates. Placeholders seen: `${image}`, `${replicas}`, `${cpu}`, `${memory_mb}`, `${cpu_limit}`, `${memory_limit}`, `${storage_gi}`, `${max_connections}`, `${secret_name}`. Full CRD schema `[U]`. |
| `operator.templates.{deployment,service,db,redis}`                                                                                                                | Cluster admin overrides pod shape here, not per CR.                                                                                                                                                                                                           |
| `operator.kedaEnabled`, `<svc>.autoscaling.hpa.{minReplicas,maxReplicas}` / `.keda.{minReplicaCount,maxReplicaCount}`                                             | Queue-depth (KEDA) or CPU (HPA) scaling; not both.                                                                                                                                                                                                            |
| `<svc>.deployment.resources`, `.replicas`, `pdb.{enabled,minAvailable}`, `terminationGracePeriodSeconds`                                                          | Compute, disruption budget, drain time.                                                                                                                                                                                                                       |
| `serviceAccount.{create,name,annotations,automountServiceAccountToken}`, `rbac.create`                                                                            | Identity.                                                                                                                                                                                                                                                     |
| `images.*`, `imagePullSecrets`, `registry`                                                                                                                        | Images.                                                                                                                                                                                                                                                       |
| `commonEnv`, `commonLabels`, `commonAnnotations`, `commonVolumes`, `commonVolumeMounts`, `commonDnsConfig`                                                        | Cross-cutting pod settings.                                                                                                                                                                                                                                   |
| `config.existingSecretName`, `redis.external.*`, external Postgres                                                                                                | Secret refs; bring-your-own stores.                                                                                                                                                                                                                           |
| `ingress.*`, `gateway.*`, `istioGateway.*`, `config.watchNamespaces`                                                                                              | Exposure; namespace scope.                                                                                                                                                                                                                                    |
| `checkpointer.ttl.{strategy: delete\|keep_latest, default_ttl, sweep_interval_minutes}`, `store.ttl.{default_ttl, refresh_on_read}`, per-thread `ttl`             | State retention.                                                                                                                                                                                                                                              |
| `BG_JOB_TIMEOUT_SECS` (86400), `BG_JOB_MAX_RETRIES` (3), `BG_JOB_SHUTDOWN_GRACE_PERIOD_SECS` (180), `N_JOBS_PER_WORKER` (10), `LANGGRAPH_DEFAULT_RECURSION_LIMIT` | Run timeout, retries, drain, concurrency, step cap.                                                                                                                                                                                                           |
| `LANGGRAPH_AES_KEY`, `CORS_ALLOW_ORIGINS`, `LOG_LEVEL`, `LOG_JSON`, `LANGSMITH_TRACING`, `DD_API_KEY`                                                             | Encryption at rest, CORS, logs, tracing. Auth via `langgraph.json` `auth` `[U]`.                                                                                                                                                                              |

## (e) Argo [S16][S17][S18]

**Workflows `WorkflowSpec`** (all names confirmed in `fields.md`; subfields `[U]`):

| Setting                                                                                                                   | Meaning                                     |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `activeDeadlineSeconds`                                                                                                   | Max runtime before termination.             |
| `ttlStrategy` (`secondsAfterCompletion/Success/Failure`)                                                                  | Delete finished object after N s.           |
| `podGC` (`strategy`, `deleteDelayDuration`), `volumeClaimGC`, `artifactGC`                                                | Cleanup of pods, PVCs, artifacts.           |
| `retryStrategy` (`limit`, `retryPolicy`, `backoff{duration,factor,maxDuration}`, `expression`)                            | Retries.                                    |
| `suspend`, `shutdown`, `onExit`, `hooks`                                                                                  | Pause, stop, exit handlers.                 |
| `parallelism`, `synchronization` (mutex/semaphore), `priority`                                                            | Concurrency and queue order.                |
| `podMetadata`, `workflowMetadata`, `podSpecPatch`, `templateDefaults`                                                     | Pod labels/annotations; escape-hatch patch. |
| `securityContext`, `serviceAccountName`, `automountServiceAccountToken`, `executor`                                       | Security and identity.                      |
| `nodeSelector`, `tolerations`, `affinity`, `schedulerName`, `podPriorityClassName`, `podDisruptionBudget`                 | Scheduling.                                 |
| `imagePullSecrets`, `volumes`, `volumeClaimTemplates`                                                                     | Images, storage.                            |
| `hostAliases`, `dnsConfig`, `dnsPolicy`, `hostNetwork`                                                                    | DNS/hosts.                                  |
| `archiveLogs`, `metrics`                                                                                                  | Observability.                              |
| status: `phase`, `conditions`, `message`, `progress`, `startedAt`, `finishedAt`, `resourcesDuration`, `estimatedDuration` | Status shape.                               |

**Rollouts:** `replicas`, `workloadRef`, `minReadySeconds`, `revisionHistoryLimit`, `paused`, `progressDeadlineSeconds` (600), `progressDeadlineAbort`, `restartAt`, `rollbackWindow`; `strategy.blueGreen{activeService, previewService, autoPromotionEnabled, autoPromotionSeconds, scaleDownDelaySeconds, pre/postPromotionAnalysis}`; `strategy.canary{steps[setWeight|pause|analysis], maxSurge, maxUnavailable, trafficRouting, canaryMetadata, stableMetadata}`; status `pauseConditions`.

**Argo CD health:** statuses Healthy / Progressing / Degraded / Suspended / Missing / Unknown. A custom Lua check reads `obj.status.conditions[]` (`type`, `status`, `message`) and defaults to Progressing when absent. CRD authors should publish `conditions` (with `reason`) plus `status.observedGeneration`, and surface child failures in the parent's own status, since health is not inherited from children.

## (f) kubernetes-sigs/agent-sandbox (`agents.x-k8s.io/v1beta1`) [S19]

| Setting                                                                                                                                                       | Meaning                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `Sandbox.spec.podTemplate{metadata, spec}`                                                                                                                    | Full `PodSpec` plus labels/annotations.                                                        |
| `volumeClaimTemplates[]` (≤128, immutable)                                                                                                                    | PVCs owned by the Sandbox; kept on suspend/expiry.                                             |
| `operatingMode` = `Running` \| `Suspended`                                                                                                                    | Suspend deletes the pod, keeps volumes.                                                        |
| `shutdownTime`, `shutdownPolicy` = `Retain` \| `Delete`                                                                                                       | Absolute expiry; whether the object survives.                                                  |
| `failedPodPolicy` = `Retain` \| `Recreate`                                                                                                                    | Recreate uses 5 s to 5 min backoff.                                                            |
| `service` (bool)                                                                                                                                              | Headless Service.                                                                              |
| status: `conditions` (`Ready`, `Suspended`, `PodScheduled`, `Finished`), `serviceFQDN`, `podIPs`, `nodeName`, `selector`                                      | Status shape.                                                                                  |
| `SandboxTemplate.spec.networkPolicy{ingress,egress}`, `networkPolicyManagement` = `Managed` \| `Unmanaged`                                                    | Default: ingress from router only, egress public internet only (RFC1918 and metadata blocked). |
| `SandboxTemplate.spec.envVarsInjectionPolicy`, `volumeClaimTemplatesPolicy` = `Disallowed` \| `Allowed` \| `Overrides`                                        | What a claim may override.                                                                     |
| `SandboxClaim.spec.warmPoolRef`, `env[]`, `volumeClaimTemplates`, `additionalPodMetadata`, `lifecycle{shutdownTime, ttlSecondsAfterFinished, shutdownPolicy}` | Per-claim overrides (env/volumes force a cold start).                                          |
| `SandboxWarmPool.spec.replicas` (scale subresource, HPA), `sandboxTemplateRef`, `updateStrategy` = `OnReplenish` \| `Recreate`                                | Warm pool; status has `readyReplicas`, `observedGeneration`.                                   |

## Common patterns (present in ≥2 systems)

- **Resources:** CPU/memory requests+limits (a, c, d, e, f via PodSpec; b via template); ephemeral/disk size (a, c, d); GPU (a, c`[U]`).
- **Scheduling:** nodeSelector/tolerations/affinity (c, e, f); priorityClass, schedulerName (e, f); PDB (d, e); region/target (a).
- **Security:** pod/container securityContext, run-as UID (a `user`, c, d, e, f); privileged/host network toggle (c, e); access-token-protected daemon (b, a).
- **Runtime/isolation:** runtimeClass or sandbox class (a, c, f via PodSpec); VM vs container (a, b).
- **Identity:** serviceAccountName + automount toggle (c, d, e, f; f defaults automount off).
- **Images:** image or snapshot/template ref, pull secrets, pull policy (all six); pinned tags enforced (a).
- **Env/config:** env map (all); secret references rather than inline values (a, c, d, e, f); override policy for env (f).
- **Volumes/persistence:** volumes + mounts (a, c, d, e, f); volumeClaimTemplates (e, f); storage size/class (c, d); PVC GC policy (e, f).
- **Pod metadata:** labels/annotations passthrough (a, b `metadata`, d, e, f).
- **DNS/hosts:** dnsConfig/dnsPolicy/hostAliases (d, e, f); allowed DNS servers (b).
- **Network egress:** deny-all switch (a, b); CIDR allowlist (a, b, f); domain allowlist (a, b); managed vs unmanaged NetworkPolicy (f); egress proxy (a, c via LiteLLM).
- **Lifecycle:** max lifetime/deadline (b, d, e, f); idle auto-stop/pause (a, b, c`[U]`); TTL after finish (a, d, e, f); suspend/pause flag (a, b, e, f, Rollouts `paused`); retain-vs-delete policy (a, b, f); grace period (d, e).
- **Budgets/retries/fallbacks:** retry count + exponential backoff (c, d, e, f); step/recursion cap (c, d); spend cap (c only); model fallback (c via proxy `[U]`).
- **Approvals/confirmation:** confirmation mode (c); manual promotion/pause gates (Rollouts, e `suspend`).
- **Exposure/auth:** ingress/gateway (c, d); per-port public URL + public/private flag (a, b); headless Service + FQDN in status (f); SSO/auth provider (c, d).
- **Status:** `conditions[]` with `Ready` + reasons (e, f, Argo CD); `phase`/state enum (a, b, e); `observedGeneration` (f, Argo CD); endpoints in status (b, f).
- **Observability:** log level/JSON, tracing, metrics, log archiving (c, d, e).
- **Autoscaling/replicas:** min/max replicas HPA or KEDA (c, d); warm pool size (c, f); scale subresource (f, Rollouts).
- **Backups/snapshots:** memory/filesystem snapshot on pause (a, b); archive to cold storage (a); checkpoint/state retention (d).

## Sources

- [S1] https://www.daytona.io/docs/en/sandboxes/
- [S2] https://www.daytona.io/docs/en/typescript-sdk/daytona/
- [S3] https://www.daytona.io/docs/en/network-limits/
- [S4] https://docs.e2b.dev/docs/sandbox
- [S5] https://docs.e2b.dev/docs/sandbox/internet-access
- [S6] https://docs.e2b.dev/docs/sandbox/persistence
- [S7] https://docs.e2b.dev/sdk-reference/python-sdk/v2.8.1/sandbox_sync
- [S8] https://docs.openhands.dev/openhands/usage/v0/advanced/V0_configuration-options.md (legacy V0 `config.toml`)
- [S9] https://docs.openhands.dev/openhands/usage/advanced/configuration-options (V1 env vars)
- [S10] https://raw.githubusercontent.com/All-Hands-AI/OpenHands-Cloud/main/charts/openhands/values.yaml
- [S11] https://github.com/langchain-ai/helm/tree/main/charts/langgraph-dataplane (legacy chart; successor `langgraph-cloud`)
- [S12] https://docs.langchain.com/langsmith/deploy-hybrid.md
- [S13] https://docs.langchain.com/langsmith/self-host-scale.md
- [S14] https://docs.langchain.com/langsmith/configure-ttl.md
- [S15] https://docs.langchain.com/langsmith/env-var.md
- [S16] https://raw.githubusercontent.com/argoproj/argo-workflows/main/docs/fields.md
- [S17] https://argo-rollouts.readthedocs.io/en/stable/features/specification/
- [S18] https://argo-cd.readthedocs.io/en/stable/operator-manual/health/
- [S19] https://github.com/kubernetes-sigs/agent-sandbox (`api/v1beta1/sandbox_types.go`, `extensions/api/v1beta1/*_types.go`)
