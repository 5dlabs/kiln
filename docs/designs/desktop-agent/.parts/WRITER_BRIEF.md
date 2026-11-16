# Shared brief for section writers (read fully before writing)

You are writing ONE section of a technical design document. Other writers are writing the other sections in parallel, so follow the fixed names below exactly. The lead assembles the parts.

## Inputs (read what your section needs)

All under `/Users/edge/t3code/docs/designs/desktop-agent/`:

- `concepts_brief.md` — the decided brainstorm output. Section 6a lists DECIDED main-CRD fields. Read in full.
- `agent_operator_survey_page.tsx.txt` — operator survey (sandbox providers, isolation policy, CRD sketch, OpenSandbox, secrets). Ignore every AWS option in it (EKS, Nitro, Lambda MicroVMs): Hedgehog uses no AWS.
- `effect_ui_references_manifest.md` — UI mockup reference asset IDs.
- `.parts/00_front.md` — the already-written Overview, Problem, Goals, Non-Goals and CUJs. Read it so your section agrees with it.
- `.parts/50_alternatives.md` — already-written Alternatives.
- `.parts/research_*.md` — research notes: `research_t3_adapters.md`, `research_t3_voice_ui.md`, `research_t3_remote.md` (facts about the T3 Code fork, with file paths), `research_crd_a.md` (kagent, Kubeflow Notebooks, Coder), `research_crd_b.md` (Daytona, E2B, OpenHands, LangGraph Platform, Argo, agent-sandbox), `research_operator_conventions.md`, `research_infra.md` (Kata, agent-sandbox, Cilium, Envoy, ToolHive, OpenConnector, 1Password, Zot, E2B/OpenSandbox), `research_engines.md` (Hermes, OpenClaw, Prime Agent, ACP, Claude Code, Cursor). Some may not exist yet when you start; if a file you need is missing, re-check once after doing other reading, then proceed and mark the affected claims "unverified".
- The T3 Code fork itself at `/Users/edge/t3code` (Read/Glob/Grep only; Bash is restricted). NEVER read anything under `/Users/edge/.t3` or any secrets file.

## Hard rules

- Design only. No implementation code. Schemas, YAML sketches, pseudocode and ASCII diagrams are allowed, inside fenced blocks.
- Do not touch any cluster, do not run git commit/push, do not print secret values. No AWS anywhere.
- Zot may be mentioned ONLY as our internal operator distribution registry and for our own smoke test on servers.com. The customer-facing CRD uses a generic, customer-configured registry and provenance block (customers bring JFrog/JCR, Docker Hub, Harbor, ECR/GCR/ACR, Quay or any OCI registry). No Zot default, no Zot example in CRD field docs.
- Speed over polish. Do not spend time on extra research beyond the notes unless a claim is load-bearing.

## Writing style (enforced)

- Plain English. Short sentences. Explain the mechanism directly. A reader who was not in the brainstorm must be able to follow.
- Banned words: seamless, robust, blazingly, effortlessly, literally, drastically, obviously, simply, powerful, leverage, great, brilliant, smart, perfect, excellent. No promotional adjectives. No apologies.
- Critique first: where the brief's idea has a weak point, say what is wrong or risky before describing the plan.
- Mark anything you could not confirm as "unverified".
- Markdown: your part starts at heading level `###` (the lead supplies the `##` heading) unless told otherwise. Valid tables. Fenced code blocks with a language tag.

## Author decides architecture (most important rule)

When a design choice has more than one defensible answer, DO NOT PICK. Write a decision block in this exact shape, inline where the choice matters:

```
#### Decision N: <title> (OPEN)

Why this is open: <one or two sentences>

| | Option A: <name> | Option B: <name> | Option C: <name> |
|---|---|---|---|
| Mechanism | ... | ... | ... |
| Trade-offs | ... | ... | ... |
| Fails when | ... | ... | ... |

Drafting baseline: Option <X>. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: <one line per other option>.
```

Up to three options. Do not rank them, do not write "recommended", do not mark a default other than the "Drafting baseline" line. Mechanical choices with one defensible answer (file names, formatting) you decide yourself without a block.

### Fixed decision numbers and owners

Refer to these by number everywhere ("see Decision 8"). Only the owner writes the full block; everyone else just references the number.

| N   | Title                                                                                                                          | Owner part    |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| 1   | How the desktop app reaches a bot                                                                                              | desktop       |
| 2   | Which part of a bot runs where: StatefulSet pod versus sandbox provider, and which providers are implemented first             | operator      |
| 3   | Plain StatefulSet versus kubernetes-sigs/agent-sandbox `Sandbox` as the workload object                                        | operator      |
| 4   | Who may turn off the own-kernel rule (gVisor as a runtimeClassName value)                                                      | api-machinery |
| 5   | Behaviour when `storage.storageClassName` is omitted                                                                           | agent-crd     |
| 6   | Which decided field groups are enforced by a controller in the smoke test versus present in the schema only                    | smoke         |
| 7   | How much adapter code Hermes, OpenClaw and Prime Agent get (generic ACP entry versus ACP flavor package versus native adapter) | desktop       |
| 8   | Egress proxy topology and how far TLS interception / DLP goes                                                                  | operator      |
| 9   | Exact rules that keep voice from approving, including the three indirect paths                                                 | desktop       |
| 10  | Admission mechanism: webhooks versus CEL / ValidatingAdmissionPolicy                                                           | api-machinery |
| 11  | Operator repository location, API group and kind names                                                                         | api-machinery |
| 12  | Where budgets (tokens, cost, rate limits, subagent count) are enforced                                                         | operator      |
| 13  | Where `approvalPolicy` is enforced                                                                                             | operator      |
| 14  | Who verifies image signatures and provenance (operator itself versus delegating to a cluster policy engine)                    | agent-crd     |
| 15  | Network path and authentication from the Mac Mini to a bot in the cluster                                                      | desktop       |
| 16  | Engine for the smoke test: Claude Code or Hermes                                                                               | smoke         |
| 17  | What "ultra code" mode maps to in Claude Code settings                                                                         | smoke         |
| 18  | Which speech vendors get the first two `VoiceSpeechProvider` implementations                                                   | desktop       |
| 19  | Whether the MCP gateway (ToolHive + OpenConnector) is in the smoke test                                                        | operator      |
| 20  | Typed fields only versus a `podTemplate` override escape hatch                                                                 | agent-crd     |
| 21  | Confirm the reconstructed "Alternatives Considered" reasons                                                                    | lead          |
| 22  | How the model provider credential reaches the engine given "secrets never mounted into Kata pods"                              | operator      |

If you find a NEW open decision, number it from your part's reserved range and write the block: agent-crd 30-39, api-machinery 40-49, operator 50-59, desktop 60-69, smoke 70-79.

## Fixed names (do not vary)

- API group/version: `agents.kaseonedge.dev/v1alpha1` (carried over from the survey's draft; naming is Decision 11).
- Kinds: `Agent` (namespaced, the main CRD; one Agent = one bot), `ProviderProfile` (namespaced; model provider endpoints, models and credential secret references), `PlatformProfile` (cluster-scoped; capability profile for the cluster: CNI features, available RuntimeClasses, storage classes, policy such as requireOwnKernel; options the platform cannot support are disabled and rejected at admission).
- Operator repository root is written as `agent-operator/` (location is Decision 11). Go, kubebuilder / controller-runtime layout: `api/v1alpha1/`, `internal/controller/`, `internal/sandbox/` (provider interface + implementations), `internal/render/` (builds child objects), `internal/policy/` (capability checks), `config/` (kustomize: crd, rbac, manager, samples), `charts/agent-operator/` (Helm), `images/` (Dockerfiles for bot images), `deploy/internal/` (OUR Argo CD apps and overlays for servers.com; the only place Zot hostnames may appear), `.buildkite/`, `test/e2e/`.
- Desktop paths are relative to the T3 fork root `/Users/edge/t3code` (e.g. `apps/server/src/voice/VoiceSpeechProvider.ts`).
- `Agent.spec` top-level keys (use exactly these; shapes underneath are yours to design within your part):
  `engine`, `providerProfileRef`, `platformProfileRef`, `workload`, `storage`, `sandbox` (contains `provider`, `requireOwnKernel`, `isolation.runtimeClassName`, `isolation.vmm`, `network.egress`, `credentialsRef`), `resources`, `scheduling`, `securityContext`, `identity` (serviceAccount + RBAC scope), `image` (registry and provenance), `lifecycle`, `budgets`, `models` (fallback chain and timeouts), `approvalPolicy`, `exposure`, `workspace`, `dataRetention`, `probes`, `rollout` (strategy, PodDisruptionBudget, harness and engine version pinning), `tenancy`,
  then the common-pattern additions: `env`, `envFrom`, `volumes`, `volumeMounts`, `sidecars`, `initContainers`, `podMetadata`, `hostAliases`, `dns`, `proxy`, `trust` (CA bundles), `locale` (timezone and locale), `mcp`, `observability`, `scaling`, `backup`, `clusterRef`, `deletionPolicy`, `suspend`, `terminationGracePeriodSeconds`, `podTemplateOverrides` (only if Decision 20 goes that way).
- `Agent.status` keys: `conditions` (types `Ready`, `Suspended`, `BudgetExceeded`, `AwaitingApproval`, plus `Progressing`, `Degraded`, `EgressEnforced`, `ImageVerified`, `SandboxReady`), `observedGeneration`, `phase`, `endpoint`, `versions`, `usage`, `lastActivityTime`, `volume`.
- Egress modes: `deny-all` | `allowlist` (`allow-all` is rejected at admission).
- Sandbox provider values in scope: `kata` (pod under a Kata RuntimeClass; the portable default), `opensandbox` (lifecycle API, pinned to kata / kata-fc), `e2b` (Cloud or Embed). `gvisor` exists only as a `runtimeClassName` value permitted when the PlatformProfile turns the own-kernel rule off. Others from the survey are "reserved, not implemented".
- Drafting baseline for Decision 1 (NOT a decision): the bot pod runs the headless T3 server (`t3 serve`) together with the engine CLI, and the desktop app adds the bot as a remote environment. Facts supporting feasibility are in `research_t3_remote.md`.

## Output

- Write your part to the exact file path given in your task, using the Write tool. Plain markdown, no front matter.
- If your task asks for an implementation file list, put it in a separate file as told, in this shape per file:

```
#### `<path>` (Create | Modify | Delete)

*   **Type / Scope**: ...
*   **Proposed Changes**: what changes and why it is needed (2-5 lines; no code).
```

- Your final chat message to the lead: the file path(s) written, the list of decision numbers you wrote blocks for (with any NEW ones and their titles), and any contradiction you found between the brief and the facts (one line each). Nothing else.
