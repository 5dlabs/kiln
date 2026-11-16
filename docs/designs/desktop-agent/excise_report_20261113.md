# Excise report, 2026-11-13

Scope: excision only, in place, on `design_draft.md`, `concepts_brief.md` and `open_decisions_extract.md`. No new design, options, vendors or defaults were written. Holes carry `[REMOVED 2026-11-13: … — needs a new decision]` markers (264 in the draft, 2 in the brief, 24 in the extract). Option letters were not changed. Nothing was committed, pushed or run against a cluster. The `.pre-excise-20261113` backups were not touched.

How it was done: the draft was split into 16 section chunks, 14 edited by parallel subagents under one shared rule sheet and 2 by the lead, then reassembled. The reassembled draft was not proofread end to end. Checks run on it: a term sweep for every named removal item outside markers, code-fence balance (26 fences, even), and the decision-heading list. Table column counts were not machine-checked.

## (a) What changed, by section

**design_draft.md**

- **Overview, Problem, Goals, Non-Goals, Open Questions, CUJs.** The "existing T3 Code fork" framing is gone. The Overview states the new rule once: the desktop app is a brand-new app unrelated to T3, the bot harness is not T3, and T3 Code / Claude Code is only the coding tool. The non-goal "building a new desktop shell" is a marker. Weak points and open questions about T3 internals are markers. `PlatformProfile` reads "platform capability profile". "The three CRDs" reads "the CRDs". CUJ 3 keeps only the `~/.t3/userdata` guardrail.
- **Operator architecture.** T3 labels in the system diagram, the T3 policy ConfigMap, T3 home and SQLite on the PVC, `t3 serve` as PID 1, the T3 descriptor-endpoint probes, T3 session minting, T3 polling for usage and approvals and `T3CODE_OTLP_*` are markers. The `PlatformProfile` controller and its rows are removed. `HTTPRoute` is removed from child objects. The "implemented / stub / stub" provider row is removed. API group is `<api-group TBD>`.
- **Webhooks, Cloudflare Tunnel, Prime Agent webhook gap.** The T3 scheduled-task webhook route and its fixed limits, the T3 server cells in the verification table and the T3 RPC port are markers. Gateway API specifics are removed. The Prime Agent webhook gap subsection is kept in full except one T3 identification.
- **Agent CRD (decided fields).** All 6a groups are kept. Removed inside them: `platformProfileRef`, `exposure.gateway` / `HTTPRoute`, the cert-manager `issuerRef`, T3 scope names as the `auth.apiKey.scopes` default, the T3 descriptor endpoint as the probe default, the T3 identification of `rollout.versions.harness`, T3 enforcement mechanisms, Kyverno. API group and label prefixes are `<api-group TBD>`.
- **Agent CRD (common additions, status, coverage matrix).** VPA parts of `scaling.vertical`, T3 OTLP and SQLite notes, the `T3CODE_` env rule, T3 port 3773 and the T3 mechanism in Decision 35 Option A are removed.
- **ProviderProfile, capability profile, API conventions, Kind.** The `PlatformProfile` subsection is renamed "Platform capability profile" and keeps only the decided concept and the capability table. Its kind definition, field table, detection machinery tied to the CRD and all three YAML sketches (servers.com and both Kind variants) are markers saying the representation is undecided. Cluster-scoped statements and printer columns are removed. Kind and its limits list and local smoke path are kept.
- **Desktop part.** Mostly markers. Removed: the "what the fork already has" table, T3 driver mapping, the `t3 serve` flow, T3 placement of the cluster bots view, T3's voice architecture, ElevenLabs, the Realtime path, settings migration, the T3 component column in the mockups table, dev-build rules. Kept: engine facts, the cluster bots view as a required screen, voice requirements, the screens list, the Magnific recipe, the `~/.t3/userdata` guardrail.
- **affectUI, connectors, mockups.** affectUI and the headless connector rule are kept. Removed: the fork-rule critique, the "T3 component it replaces" and client-runtime columns of the mapping table, the T3 server hop and fork rules in the connector flow, web/mobile surface rows tied to T3.
- **Smoke test.** The four steps are kept, restated without T3. Removed: T3 server in the bot image, T3 env and policy, the T3 build pre-flight check, Tailscale, Gateway API detection, the `PlatformProfile` sync wave. Decision 71 is deleted.
- **Alternatives, NFR, resources.** Alternative A ("build a new desktop shell", recorded as rejected) is a marker noting the rejection is reversed. T3 rows and clauses in the threat model, data handling, performance, reliability and rollback are markers. The T3 fork documents bullet is removed.
- **File lists.** The whole desktop file list (718 lines, all paths inside the T3 fork) is one marker plus the mockup task. affectUI and connector entries inside the T3 fork are one marker. Entries for `PlatformProfile` types, controller, CRD and samples, the T3 policy renderer, the T3 client, the T3 webhook renderer and the T3-fork build recipe are markers under neutral "(removed file entry)" headings. The T3 half of the Verification Plan is a marker.
- **Reconciliation.** T3-based contradiction rows and additions are markers. Decision 98 lost its "commit in the fork" option.
- **Open Decision Points.** Rewritten to match the body: removed options are markers in place, Decision 71 is gone, the list is 1 to 48.

**concepts_brief.md**

- Section 2 now opens with the rule (new app, unrelated to T3; harness not T3; T3 is only the coding tool; `~/.t3/userdata` guardrail). The "extend the T3 Code fork; do not build a new shell" bullet is a marker.
- "T3 Code fork" removed from the list of existing pieces in section 1. "Use the dev build at `~/.t3/dev`" removed from the guardrails and from section 2. Smoke step 3 no longer says "T3 fork, dev build".
- Nothing else was removed: the brief contained no `PlatformProfile`, API group, Tailscale, cert-manager, VPA, Kyverno or ElevenLabs.

**open_decisions_extract.md**

- Same excisions as the decision list in the draft; the two are now identical. Decision 71 removed.

## (b) Line counts

| File                        | Before | After |
| --------------------------- | ------ | ----- |
| `design_draft.md`           | 4763   | 3657  |
| `concepts_brief.md`         | 126    | 129   |
| `open_decisions_extract.md` | 74     | 75    |

Counts are after the second pass. After the first pass they were 3651, 127 and 75.

## (c) Decisions affected

Status is one of: deleted / needs new options / stands with fewer options / stands (wording only) / unchanged.

| Decision                                                | Why affected (or not)                                                                                                              | Status                                                                                                            |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1                                                       | Option A was the T3 server in the bot; the baseline was Option A; Options B and C named the desktop's local T3 server as caller    | Stands with fewer options (B, C); baseline removed                                                                |
| 2                                                       | Option A said `kata` is the only provider built first                                                                              | Stands, all three options; that clause removed, so "which providers first" has no answer                          |
| 4                                                       | Option A named the cluster-scoped `PlatformProfile`                                                                                | Stands (wording only): "platform capability profile only"; representation undecided                               |
| 5                                                       | Option C was a default named in a `PlatformProfile` field                                                                          | Stands with fewer options (A, B)                                                                                  |
| 7                                                       | All three options were T3 provider-driver constructs                                                                               | Needs new options                                                                                                 |
| 9                                                       | "What is true today" and the three indirect paths were T3 code analysis                                                            | Stands with all three options; per-path rules removed                                                             |
| 10                                                      | Option A named cert-manager; Option B used `PlatformProfile` as the policy parameter kind                                          | Stands, all three options; cert-manager removed; Option B's cross-object mechanism now has a hole                 |
| 11                                                      | Option B was a directory inside the T3 fork; the API group was named                                                               | Stands with fewer options (A, C); group is `<api-group TBD>`                                                      |
| 12                                                      | Option B's mechanism was the operator polling the T3 server; the baseline was B                                                    | Stands, all three options; Option B hollowed; baseline removed                                                    |
| 13                                                      | Option A's mechanism was the T3 runtime mode and managed policy file; the baseline was A                                           | Stands, all three options; Option A hollowed; baseline removed                                                    |
| 14                                                      | Kyverno was named in Option B                                                                                                      | Stands (wording only); Kyverno removed                                                                            |
| 15                                                      | First pass: Option B was Tailscale; Option A carried Gateway API and T3 proxy details. Second pass: superseded by Simon's decision | Deleted in the second pass and replaced by a DECIDED entry (Cloudflare Tunnel); see "Second pass" below           |
| 17                                                      | About Claude Code as the coding tool, not T3 as product                                                                            | Unchanged                                                                                                         |
| 18                                                      | Every option was "ElevenLabs plus X", resting on the T3 fork                                                                       | Needs new options                                                                                                 |
| 35                                                      | Option A was written as polling the T3 server                                                                                      | Stands, all three options; T3 mechanism removed from A; baseline A left in place (see "kept, needs confirmation") |
| 36                                                      | Option B was a generated VPA object                                                                                                | Stands with fewer options (A, C)                                                                                  |
| 60                                                      | Option C was derived from T3 environments                                                                                          | Stands with fewer options (A, B)                                                                                  |
| 61                                                      | Premise was T3's Realtime voice path                                                                                               | Needs new options (body is a marker)                                                                              |
| 62                                                      | All options rested on T3 environments, servers or peer links                                                                       | Needs new options                                                                                                 |
| 63                                                      | All options were T3 fork changes or T3 token flows                                                                                 | Needs new options; the decided API-key sentence is kept                                                           |
| 71                                                      | Packaging the T3 server                                                                                                            | Deleted                                                                                                           |
| 80                                                      | Checked: no option or baseline named the T3 receiver                                                                               | Unchanged (T3 cells removed from nearby tables only)                                                              |
| 82                                                      | Option B and the baseline were defaults on the `PlatformProfile`; `parentRefs` named                                               | Stands with fewer options (A, C); baseline removed                                                                |
| 85                                                      | Option B said "when the profile opts in"                                                                                           | Stands (wording only)                                                                                             |
| 86                                                      | Checked: options rest on Kata, KVM and RuntimeClass, not the CRD kind                                                              | Unchanged                                                                                                         |
| 90                                                      | All options were about replacing or restyling T3 screens                                                                           | Needs new options; "built from affectUI" is kept as decided                                                       |
| 94                                                      | Premise was T3's no-continuous-repaint rule                                                                                        | Needs new options                                                                                                 |
| 21                                                      | Alternative A's recorded rejection is reversed                                                                                     | Stands; Alternative A is a marker                                                                                 |
| 31                                                      | Option C named a `PlatformProfile` defaults field                                                                                  | Stands, narrowed to the per-namespace object                                                                      |
| 98                                                      | Option C was committing in the T3 fork                                                                                             | Stands with fewer options (A, B)                                                                                  |
| 16, 70, 91, 92                                          | T3 reasoning stripped from cells; options intact                                                                                   | Stands (wording only)                                                                                             |
| 3, 6, 8, 19, 20, 22, 30, 37, 40, 81, 83, 93, 95, 96, 97 | Checked; not affected                                                                                                              | Unchanged                                                                                                         |

Decisions the excision opened and for which no options were written: what the desktop app is built on; what the bot harness is; how the platform capability profile is represented; the API group name.

## (d) Kept, needs confirmation

- **"Gateway or Ingress" wording.** The brief itself says "Service, Gateway or Ingress, TLS" and "a dedicated Ingress or Gateway route per webhook". That brief-level wording is kept throughout (including `exposure.ingress.*` fields, the IngressClass pre-flight check, and Decision 15 Option A). Only Gateway API specifics were removed. Confirm whether the brief-level wording should go too.
- **T3 Code screenshots as Magnific stand-ins.** This fact is in the brief and remains in the brief (two lines) and in the Mockups section and Decision 93 (three lines). It is a statement about existing reference assets, not about the product.
- **Kata as the working assumption.** "Only Kata built first" statements are gone, but Kata remains the default `sandbox.provider` value, the smoke `Agent`'s value, the diagram's RuntimeClass, and the Decision 2 baseline ("whole bot in the Kata pod").
- **Policy engines other than Kyverno.** Sigstore policy-controller and Ratify in Decision 14 Option B; "policy engine" generically elsewhere.
- **ValidatingAdmissionPolicy** as the Decision 10 baseline mechanism.
- **Items that look invented and were not on the removal list:** agentgateway, Envoy AI Gateway and kgateway (inside Decision 8); the chart-installed baseline deny policy; the `egress-check` init container and canary Service; the read-only operator status API (Decision 60 Option B); trust-manager `Bundle`; Velero; in-place pod resize; ServiceMonitor / PodMonitor; kubernetes-sigs/agent-sandbox `Sandbox` and OpenSandbox `BatchSandbox` (Decision 3); the "reserved, not implemented" provider list; namespace names; KEDA / HPA mentions.
- **Neutral "harness" wording whose mechanism was T3:** "operator polls the harness" (Decision 35 Option A and its baseline), "meter in the harness" (Decision 12 Option B), "mirrors the harness's pending-request state", `status.versions.harness`, "Harness not ready" in the failure table.
- **Capability names that were fields of the removed kind:** `fqdnEgress`, `networkPolicy`, `l7Policy`, `egressGateway`, `volumeSnapshot`, `kvm.available`, `storageClasses`, `requireOwnKernel`, `kernel: own | userspace | shared`, `allowUnenforcedNetwork`. Kept as capability names.
- **UI terms that originated in T3's model:** "thread", "subagent work group", "diff panel", "checkpoints", `/settings/connectors`, "command palette entry". Kept as screens and behaviour of the new app.
- **`VoiceSpeechProvider` as the interface name** and the heading "Voice: generalize VoiceSpeechProvider". The brief asks for the abstraction by that name; "generalize" implies an existing one.
- **Removed with T3 blocks but possibly generic:** "never stop a process by name pattern"; "mobile not in this scope"; `Host` / `X-Forwarded-Proto` / WebSocket route requirements.
- **Stale counts left as written:** Decision 1's intro still says "three mechanisms" with two options left; Decision 36's "three mechanisms exist"; "Two source trees are involved" above one bullet and a marker; pre-flight check numbers cited by `hack/preflight.sh`.
- **Document title and Overview label** still say "Desktop Agent Shell" / "The desktop shell".
- **`.parts/` and `.excise/` scratch folders** are still in the directory and still hold pre-excision text and research notes about the T3 fork. They were not part of the three files and were left alone.
- **One addition to flag:** the decision list and the extract end with a one-paragraph pointer naming the four questions the excision opened. It proposes no options. Remove it if any addition is unwanted.

## (e) Decision 71

Confirmed removed entirely: the decision block, its drafting baseline, its entry in the decision list and in `open_decisions_extract.md`, and every cross-reference. The only remaining occurrence of the string "Decision 71" is the sentence in both decision lists that says it was removed on 2026-11-13.

## Second pass: two decisions from Simon's voice call, 2026-11-13

Excise/insert only. No tunnel details, CRD fields, API methods, proto files, auth schemes or message layouts were added. Session id: `9e79a67b-2193-44a0-a9ab-2dc0ff13bd00`.

**Where the two DECIDED entries were added**

| Entry                                                                              | File                        | Place                                                                                                                                                             |
| ---------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop-to-bot transport: Cloudflare Tunnel (Simon, 2026-11-13)                    | `design_draft.md`           | New heading "DECIDED: Desktop-to-bot transport is Cloudflare Tunnel", under "Connecting the desktop app to a bot in the cluster", where the Decision 15 block was |
| Bot-to-desktop API, if one is needed, will be designed in gRPC (Simon, 2026-11-13) | `design_draft.md`           | New heading "DECIDED: The bot-to-desktop API, if one is needed, will be designed in gRPC", directly after the entry above                                         |
| Both                                                                               | `design_draft.md`           | "Open Decision Points for Simon", item 15 (was Decision 15)                                                                                                       |
| Both                                                                               | `open_decisions_extract.md` | Item 15 (was Decision 15)                                                                                                                                         |
| Both                                                                               | `concepts_brief.md`         | Two new bullets in section 6a, after the `spec.auth` bullet                                                                                                       |

**Old Decision 15: removed, confirmed.** The block (why-open line, the A/B/C table, the drafting baseline of port-forward for the smoke test) is gone from the draft. No open A/B/C choice remains in the draft, the brief or the extract. The string "Decision 15" now appears only in sentences that say it was removed or superseded, and in REMOVED markers. List item numbering was kept (item 15 is now the DECIDED entry), so the lists are still 1 to 48.

**Passages retargeted to the decided transport** (all in `design_draft.md`)

- Open Questions, "Mac Mini reachability".
- System overview diagram label between the Mac Mini and the cluster.
- "Network posture" weak point in the `Agent` CRD part.
- `exposure` field text ("the network path from the Mac Mini is…").
- Smoke test step 3.
- Pre-flight check 6 (fallback sentence replaced by a marker).
- Pre-flight check 10 (the port-forward / Tailscale / Gateway check and its port-forward fallback replaced by a marker; the check for the tunnel path needs a new decision).
- Decision 6 enforcement table, `exposure` row ("except by port-forward" replaced by a marker).

**Other decisions and passages affected**

- **Decision 1** (how the desktop app reaches a bot). Still open with Options B (ACP gateway) and C (`kubectl exec` as the ACP command) as left by the first pass. Both assume ACP as the protocol between desktop and bot, which sits badly with "gRPC if an API is needed" and with a tunnel transport. No replacement was invented. A note under the block and in both decision lists points at the two DECIDED entries and says B and C predate them. Simon should say whether Decision 1 still has a live question.
- **Decision 63** (how the `spec.auth` API key is honoured by a bot). Still "needs new options" from the first pass. A note under the block and in both lists points at the gRPC entry. How the key is honoured is still open.
- **`spec.auth`.** Unchanged: scoped API key, bearer over TLS.
- **`spec.ingress.cloudflareTunnel` and `exposure`.** Not edited beyond the retargeted sentence. See the first item below.

**Kept, needs confirmation (second pass)**

- **The tunnel fields as written route only webhook paths.** The brief and the draft say the operator "routes ONLY the enabled webhook paths" through the tunnel and that desktop API-key access is "a separate exposure path". The new decision makes the tunnel the desktop transport too. I did not change the tunnel fields or invent a desktop route. The DECIDED entry carries a marker saying how the desktop path is carried over the tunnel needs a new decision.
- **`exposure` (Service, Gateway or Ingress, TLS) is kept as a decided 6a field group.** With the tunnel as the desktop transport, what `exposure` is still for is unclear. Left as is.
- **Kind local smoke path, step 7** still says to reach the bot with `kubectl port-forward` or the ingress controller's mapped host port. I kept it and added one sentence saying it is a local-dev test aid on Kind only and that the product transport is Cloudflare Tunnel. Confirm it should stay.
- **Smoke-test drafting baseline.** The old baseline for reaching the bot in the smoke test was port-forward. It is removed with Decision 15. The smoke test on servers.com now assumes the tunnel, which needs a Cloudflare account, a tunnel and its credentials in 1Password; none of that is specified.
- **Diagram label** now reads "CF Tunnel (dec.)" to fit the box width; the line under it still says "HTTPS + WS", which came from the earlier design.
- **Operator-side ACP gateway and `kubectl exec`** remain as Decision 1 options, as noted above.

## Remaining T3 mentions

Outside REMOVED markers, the draft mentions T3 only in: the new-rule sentence in the Overview (coding tool), the `~/.t3/userdata` guardrail (CUJ 3, the desktop part, the smoke section, the rollback note), and the Magnific stand-in fact listed under (d). The brief: the rule, the guardrail, and the stand-in fact. The extract: markers only.
