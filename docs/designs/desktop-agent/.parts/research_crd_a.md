# Research A: CRD field inventory (kagent, Kubeflow Notebooks, Coder)

Fetched 2026-11-13. `[U]` = unverified (from memory or secondary source, not read in a primary source this session). "absent" = not in the API surface read.

## (a) kagent — `kagent.dev/v1alpha2`

Kinds: Agent, SandboxAgent, AgentHarness, ModelConfig, ModelProviderConfig, RemoteMCPServer. Pod fields live in `spec.{declarative,byo}.deployment` (SharedDeploymentSpec). Workload is a Deployment, not a StatefulSet.

| Category              | Field → meaning                                                                                                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resources/GPU         | `deployment.resources` (core ResourceRequirements; GPU only via extended resources)                                                                                                                                                                                     |
| Scheduling            | `tolerations`, `affinity`, `nodeSelector`. priorityClass, topologySpread: absent                                                                                                                                                                                        |
| Security              | `securityContext` (container), `podSecurityContext`                                                                                                                                                                                                                     |
| runtimeClassName      | absent (sandboxing is separate: `spec.sandbox.network.allowedDomains`, SandboxAgent `substrate.workerPoolRef`)                                                                                                                                                          |
| ServiceAccount        | `serviceAccountName` XOR `serviceAccountConfig{labels,annotations}`                                                                                                                                                                                                     |
| Image                 | BYO `image`,`cmd`,`args`,`workingDir`; declarative `imageRegistry`; `imagePullPolicy`, `imagePullSecrets`                                                                                                                                                               |
| Env                   | `env`, `envFrom`                                                                                                                                                                                                                                                        |
| Volumes               | `volumes`, `volumeMounts`                                                                                                                                                                                                                                               |
| Sidecars/init         | `extraContainers`; `skills.initContainer{resources,env}` only; general initContainers absent                                                                                                                                                                            |
| Labels/annotations    | `labels`, `annotations` (pod), `deploymentAnnotations`                                                                                                                                                                                                                  |
| hostAliases/DNS       | absent                                                                                                                                                                                                                                                                  |
| HTTP proxy            | Helm `proxy.url` (chart-level, not CRD)                                                                                                                                                                                                                                 |
| CA bundles            | ModelConfig/RemoteMCPServer `tls{caCertSecretRef,caCertSecretKey,disableVerify,disableSystemCAs}`                                                                                                                                                                       |
| Timezone/locale       | absent                                                                                                                                                                                                                                                                  |
| Idle/TTL              | no agent culling; Helm `config.sessions.idleTtl` (7d), `config.sandboxes.{defaultTtl,maxTtl}`; `memory.ttlDays`                                                                                                                                                         |
| Persistence           | no PVC field (use `volumes`); state in Postgres; AgentHarness `substrate.snapshotsConfig.location` (gs://)                                                                                                                                                              |
| Probes                | absent (controller-set)                                                                                                                                                                                                                                                 |
| Exposure              | A2A on :8080, `a2aConfig.skills`, `allowedNamespaces{from,selector}`; UI via Helm `ui.service`, `ui.httpRoute`, oauth2-proxy                                                                                                                                            |
| Model/provider        | `declarative.modelConfig` → ModelConfig{`model`,`provider` enum (10), `apiKeySecret`,`apiKeySecretKey`,`apiKeyPassthrough`,`defaultHeaders`, per-provider block: baseUrl, temperature, maxTokens, reasoningEffort…}; ModelProviderConfig{`type`,`endpoint`,`secretRef`} |
| Prompt                | `systemMessage`, `systemMessageFrom`, `promptTemplate.dataSources`, `context.compaction.*`, `stream`                                                                                                                                                                    |
| Tools/MCP             | `tools[]{type: McpServer                                                                                                                                                                                                                                                | Agent, mcpServer{name,kind,apiGroup,namespace,toolNames,requireApproval,allowedHeaders}, agent}`; RemoteMCPServer{`url`,`protocol`,`headersFrom`,`timeout`,`sseReadTimeout`,`terminateOnClose`}; `skills{refs,gitRefs,s3Refs,gitAuthSecretRef}` |
| Chat channels         | AgentHarness `channels[]` (telegram/slack: `botToken`, `appToken`, `allowedUserIDs`)                                                                                                                                                                                    |
| Budgets/rate limits   | absent (only model `maxTokens`, Bedrock `guardrail`)                                                                                                                                                                                                                    |
| Replicas/autoscaling  | `replicas` (default 1); HPA absent                                                                                                                                                                                                                                      |
| Status                | `observedGeneration`, `conditions`; RemoteMCPServer `discoveredTools`; `secretHash`                                                                                                                                                                                     |
| Finalizers / webhooks | [U] not visible in API ref                                                                                                                                                                                                                                              |
| Multi-cluster         | absent                                                                                                                                                                                                                                                                  |
| Backups               | AgentHarness snapshots only                                                                                                                                                                                                                                             |
| Observability         | Helm `config.telemetry`, `controller.metrics.{enabled,serviceMonitor}`, `config.logging.level`                                                                                                                                                                          |
| Pause/stop            | absent (scale `replicas`)                                                                                                                                                                                                                                               |

Sources: https://www.kagent.dev/docs/kagent/resources/api-ref · https://raw.githubusercontent.com/kagent-dev/kagent/main/helm/kagent/values.yaml

## (b) Kubeflow Notebooks

v1 `Notebook` = `spec.template.spec` is a raw `corev1.PodSpec` (everything PodSpec offers, no curation). v2 = `Workspace` (user) + `WorkspaceKind` (admin, cluster-scoped), StatefulSet-backed.

| Category                  | Field → meaning                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resources/GPU             | v1 PodSpec; v2 `podConfig.values[].spec.resources` (user picks an option id, not raw values)                                                                                                                                                                                                                                                                            |
| Scheduling                | v2 podConfig `affinity`, `nodeSelector`, `tolerations`, `schedulerName`. priorityClass absent in v2                                                                                                                                                                                                                                                                     |
| Security                  | v2 `podSpec.securityContext`, `mainContainer.securityContext`; v1 controller env `ADD_FSGROUP`                                                                                                                                                                                                                                                                          |
| runtimeClassName          | v1 via PodSpec; v2 absent                                                                                                                                                                                                                                                                                                                                               |
| ServiceAccount            | v2 `serviceAccount{clusterRoles[],metadata.annotations}` (per-workspace SA, workload identity)                                                                                                                                                                                                                                                                          |
| Image                     | v2 `imageConfig.values[].spec{image,imagePullPolicy,ports[]}`; imagePullSecrets absent in v2                                                                                                                                                                                                                                                                            |
| Env                       | v2 `mainContainer.extraEnv`, `podConfig…extraEnv`; envFrom absent in v2                                                                                                                                                                                                                                                                                                 |
| Volumes                   | v2 `podSpec.extraVolumes`, `mainContainer.extraVolumeMounts`; Workspace `volumes.data[]{pvcName,mountPath,readOnly}`, `volumes.secrets[]{secretName,mountPath,defaultMode}`                                                                                                                                                                                             |
| Sidecars/init             | v1 PodSpec / PodDefault; v2 absent                                                                                                                                                                                                                                                                                                                                      |
| Labels/annotations        | v2 `podMetadata`, `statefulSetMetadata`                                                                                                                                                                                                                                                                                                                                 |
| hostAliases/DNS           | v1 PodSpec; v2 absent                                                                                                                                                                                                                                                                                                                                                   |
| HTTP proxy                | egress proxy absent; `ports[].httpProxy{removePathPrefix,requestHeaders}` is ingress path rewriting                                                                                                                                                                                                                                                                     |
| CA bundles, timezone      | absent (inject via PodDefault env/volumes)                                                                                                                                                                                                                                                                                                                              |
| Idle/culling              | v1 controller env `ENABLE_CULLING` (false), `CULL_IDLE_TIME` (1440 min), `IDLENESS_CHECK_PERIOD` (1 min), annotations `notebooks.kubeflow.org/last-activity`, `kubeflow-resource-stopped` [U, secondary sources]. v2 `activityProbe{podExec.script,probeIntervalSeconds}`, `activityRules[]{config.secondsSinceActive,minRunningSeconds, match, effect.pauseWorkspace}` |
| Persistence               | v2 `volumes.home` (existing PVC name), `volumeMountPaths.home`; PVCs are created outside the CRD                                                                                                                                                                                                                                                                        |
| Probes                    | v2 `mainContainer.{startupProbe,livenessProbe,readinessProbe}`                                                                                                                                                                                                                                                                                                          |
| Exposure                  | Service + Istio VirtualService per notebook [U for v1]; v2 `ports[]{id,protocol: HTTP}`; auth delegated to mesh                                                                                                                                                                                                                                                         |
| Model/provider, tools/MCP | absent                                                                                                                                                                                                                                                                                                                                                                  |
| Budgets/quotas            | absent in CRD (namespace ResourceQuota via Profile [U]); v2 `filterRules[]` deny options per namespace                                                                                                                                                                                                                                                                  |
| Replicas                  | fixed 1; `status.readyReplicas`                                                                                                                                                                                                                                                                                                                                         |
| Status                    | v1 `conditions`, `containerState`; v2 `state` enum (Running/Paused/Pending/Error…), `stateMessage`, `pendingRestart`, `pauseTime`, `activity.*`, `podTemplateOptions.*.redirectChain` (no `conditions`)                                                                                                                                                                 |
| Finalizers / webhooks     | [U] v2 ships validating webhooks and protects in-use WorkspaceKinds; PodDefault is a mutating webhook                                                                                                                                                                                                                                                                   |
| Multi-cluster, backups    | absent                                                                                                                                                                                                                                                                                                                                                                  |
| Observability             | controller `metrics-addr`; no OTel                                                                                                                                                                                                                                                                                                                                      |
| Pause/stop                | v2 `spec.paused`; v1 stop annotation                                                                                                                                                                                                                                                                                                                                    |
| Option migration          | v2 `values[].redirect{to,message}`, `spawner.{hidden,deprecated}`                                                                                                                                                                                                                                                                                                       |

PodDefault (`kubeflow.org/v1alpha1`, label-selected pod mutation): `selector`, `desc`, `env`, `tolerations`, `annotations`, `command`, `args` (confirmed); `envFrom`, `volumes`, `volumeMounts`, `labels`, `serviceAccountName`, `automountServiceAccountToken`, `imagePullSecrets`, `initContainers`, `sidecars` [U].

Sources: https://raw.githubusercontent.com/kubeflow/notebooks/notebooks-v2/workspaces/controller/api/v1beta1/workspacekind_types.go · …/workspace_types.go · https://raw.githubusercontent.com/kubeflow/notebooks/notebooks-v1/components/notebook-controller/api/v1/notebook_types.go · https://www.deploykf.org/guides/tools/kubeflow-poddefaults/ · https://awslabs.github.io/kubeflow-manifests/docs/deployment/configure-notebook-culling

## (c) Coder on Kubernetes

No CRDs. Three layers: Helm values (control plane), Terraform template (workspace pod), server/template settings (policy).

| Category              | Setting → meaning                                                                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resources/GPU         | Helm `coder.resources`; template `resources.requests/limits` driven by `coder_parameter` (`cpu`, `memory`)                                                     |
| Scheduling            | Helm `nodeSelector`, `tolerations`, `affinity`, `topologySpreadConstraints`, `priorityClassName`; template pod anti-affinity                                   |
| Security              | Helm `securityContext` (runAsNonRoot, seccomp RuntimeDefault, no privilege escalation), `podSecurityContext`; template `run_as_user`, `fs_group`               |
| runtimeClassName      | absent in chart (settable in template [U])                                                                                                                     |
| ServiceAccount        | Helm `serviceAccount.{name,disableCreate,annotations,workspacePerms,enableDeployments,extraRules,workspaceNamespaces}`                                         |
| Image                 | Helm `image.{repo,tag,pullPolicy,pullSecrets}`; template `image`, `image_pull_policy`                                                                          |
| Env                   | Helm `env`, `envFrom`; template `env` (`CODER_AGENT_TOKEN`), `coder_agent.env`                                                                                 |
| Volumes               | Helm `volumes`, `volumeMounts`                                                                                                                                 |
| Sidecars/init         | Helm `initContainers`, `lifecycle.{postStart,preStop}`, `extraTemplates`; sidecars absent in chart                                                             |
| Labels/annotations    | Helm `labels`, `annotations`, `podLabels`, `podAnnotations`; template `com.coder.*` owner labels                                                               |
| hostAliases/DNS       | Helm `hostAliases`; dnsConfig absent                                                                                                                           |
| HTTP proxy            | `HTTP_PROXY`/`NO_PROXY` via `env` [U]; `CODER_AI_GATEWAY_PROXY_*`, `CODER_PROXY_TRUSTED_HEADERS`                                                               |
| CA bundles            | Helm `certs.secrets[]{name,key}` → `/etc/ssl/certs`; `tls.secretNames`                                                                                         |
| Timezone              | `CODER_QUIET_HOURS_DEFAULT_SCHEDULE` (cron + tz) only                                                                                                          |
| Idle/TTL              | template schedule: default autostop TTL, activity bump (1h), autostart; Premium: autostop requirement, `failure_ttl`, `time_til_dormant`, dormancy auto-delete |
| Persistence           | template PVC `home` (`home_disk_size`, immutable, RWO) at `/home/coder`; survives stop                                                                         |
| Probes                | Helm `readinessProbe`, `livenessProbe`; `coder_app.healthcheck{url,interval,threshold}`                                                                        |
| Exposure              | Helm `service.*`, `ingress.*` (+`wildcardHost`), `httproute.*`, `listenerset.*`; `coder_app{subdomain,share}`; OIDC/GitHub auth env                            |
| Model/provider        | `CODER_AI_GATEWAY_*` (central gateway, `ALLOW_BYOK`); keys otherwise plain env                                                                                 |
| Tools/MCP             | `CODER_MCP_ALLOWED_PRIVATE_CIDRS`, `CODER_OAUTH2_PROVIDER_ENABLE`; no declarative tool list                                                                    |
| Budgets/quotas        | `coder_metadata.daily_cost` + group Quota Allowance (Premium); `CODER_AI_BUDGET_POLICY/PERIOD`; `CODER_AI_GATEWAY_RATE_LIMIT`, `_MAX_CONCURRENCY`              |
| Replicas              | Helm `replicaCount`, `strategy`; workspace `replicas=1`, `Recreate`                                                                                            |
| Status                | agent lifecycle + `coder_agent.metadata` blocks (cpu/ram/disk scripts); health checks                                                                          |
| Finalizers / webhooks | absent (not an operator)                                                                                                                                       |
| Multi-cluster         | `workspaceProxy`, external provisioners (`provisionerDaemon.pskSecretName`), `use_kubeconfig`, workspace tags                                                  |
| Backups               | absent (external Postgres)                                                                                                                                     |
| Observability         | `CODER_PROMETHEUS_ENABLE/ADDRESS`, `CODER_TRACE_ENABLE`, `CODER_LOGGING_JSON`, `CODER_PPROF_ENABLE`                                                            |
| Pause/stop            | `coder_workspace.start_count` (0 = stopped, PVC kept)                                                                                                          |
| User parameters       | `coder_parameter{default,mutable,option,validation}`                                                                                                           |
| Startup               | `coder_agent.startup_script`, `os`, `arch`                                                                                                                     |

Sources: https://raw.githubusercontent.com/coder/coder/main/helm/coder/values.yaml · https://raw.githubusercontent.com/coder/coder/main/examples/templates/kubernetes/main.tf · https://coder.com/docs/admin/templates/managing-templates/schedule · https://coder.com/docs/admin/users/quotas · https://coder.com/docs/reference/cli/server

## Common patterns (present in ≥2 of 3)

All three:

- `resources` requests/limits; `nodeSelector`, `tolerations`, `affinity`
- pod + container `securityContext`
- ServiceAccount with annotations (workload identity)
- `image` + `imagePullPolicy`
- extra `env`; extra `volumes` + `volumeMounts`
- pod labels/annotations, plus separate workload-level metadata
- idle/TTL policy (kagent only for sessions/sandboxes)
- metrics endpoint
- status with a readiness signal and human message

Two of three:

- `imagePullSecrets` (kagent, Coder; Kubeflow via PodDefault [U])
- `envFrom` (kagent, Coder)
- init/sidecar containers (kagent `extraContainers`, Coder `initContainers`, Kubeflow v1/PodDefault)
- probes (Kubeflow v2, Coder)
- CA bundle from Secret (kagent `tls.caCertSecretRef`, Coder `certs.secrets`)
- egress HTTP proxy as install-level setting (kagent `proxy.url`, Coder env [U])
- explicit pause/stop that keeps storage (Kubeflow `spec.paused`, Coder `start_count`)
- activity-based auto-pause (Kubeflow `activityRules`, Coder autostop + activity bump)
- home-directory PVC with configurable mount path (Kubeflow, Coder)
- secret mounts/refs for credentials (kagent `apiKeySecret`, Kubeflow `volumes.secrets`, Coder `envFrom`)
- admin-defined option menus with user selection (Kubeflow `imageConfig`/`podConfig`, Coder `coder_parameter`)
- model config as a separate referenced object with API-key secret ref (kagent ModelConfig, Coder AI Gateway)
- budgets/rate limits (Coder; Kubeflow only `filterRules`) — weak
- `replicas` (kagent, Coder control plane); workspaces pinned to 1 (Kubeflow, Coder)
- `schedulerName`/`priorityClassName` — one each, not common
- Gateway API `HTTPRoute` exposure (kagent UI, Coder)
- OTel/tracing toggle (kagent `config.telemetry`, Coder `CODER_TRACE_ENABLE`)
- `observedGeneration` + `conditions` (kagent, Kubeflow v1)
- snapshots (kagent AgentHarness only) — not common

Absent or rare everywhere: `runtimeClassName`, `dnsConfig`/`dnsPolicy`, timezone/locale, backups, autoscaling, multi-cluster in the CRD.
