## Open Decision Points for Simon

Nothing below has been decided by this draft. Each item names the options as written in the body, where the full block (mechanism, trade-offs, failure conditions) is found by searching for "Decision N:". No option is ranked. The "drafting baseline" named in each block is only the option the file list was written against.

The list is numbered 1 to 48. The label in bold is the decision's ID as used in the body. IDs 1 to 22 match the list numbers; later IDs have gaps because section writers numbered new decisions from reserved ranges. Decision 71 was removed entirely on 2026-11-13. Option letters were not changed where an option was removed.

**How the desktop reaches a bot**

1.  **Decision 1: How the desktop app reaches a bot.** (A) [REMOVED 2026-11-13: depended on T3 (T3 server in the bot, desktop adds it as a remote environment) — needs a new decision]; (B) an operator-side ACP gateway that [REMOVED 2026-11-13: depended on T3 (the desktop's local T3 server as the caller) — needs a new decision] dials; (C) `kubectl exec` into the pod as the ACP command. Still stands with fewer options; the drafting baseline was removed. Decided since (Simon, 2026-11-13): the transport is Cloudflare Tunnel, and any bot-to-desktop API, if one is needed, will be designed in gRPC (see item 15); options B and C predate that and no replacement is proposed.
2.  **Decision 2: Which part of a bot runs where.** (A) the whole bot in the Kata-isolated StatefulSet pod [REMOVED 2026-11-13: unconfirmed "`kata` is the only provider built first" — needs a new decision]; (B) harness in the pod, tool execution in a remote E2B or OpenSandbox sandbox; (C) the whole bot inside the provider sandbox with the StatefulSet as a thin proxy.
3.  **Decision 3: Workload object.** (A) a StatefulSet rendered directly; (B) a kubernetes-sigs/agent-sandbox `Sandbox`; (C) chosen per provider.
4.  **Decision 4: Who may turn off the own-kernel rule (gVisor).** (A) the platform capability profile only [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision]; (B) a per-namespace override; (C) a per-`Agent` field with an audit condition.
5.  **Decision 5: `storage.storageClassName` omitted.** (A) reject at admission; (B) use the cluster default StorageClass; (C) [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (default named in a PlatformProfile field) — needs a new decision]. Still stands with fewer options.
6.  **Decision 6: Enforcement scope for the smoke test.** (A) every decided group enforced first; (B) a named subset enforced, the rest reported and restricted to defaults; (C) a named subset enforced, the rest accepted silently.
7.  **Decision 7: Adapter code for Hermes, OpenClaw and Prime Agent.** [REMOVED 2026-11-13: depended on T3 (all three options were T3 provider-driver constructs: generic ACP entry, ACP flavor package, native adapter in the fork) — needs a new decision]. Needs new options.
8.  **Decision 8: Egress proxy and TLS interception.** (A) a shared Envoy with host allowlisting and no interception; (B) a shared Envoy with TLS interception, body DLP and credential injection; (C) Cilium only for the smoke test, proxy later.
9.  **Decision 9: Rules that keep voice from approving.** (A) voice never resolves an approval; (B) a two-step spoken challenge shown on screen; (C) voice may decline but never approve. [REMOVED 2026-11-13: depended on T3 (each option's rule for the three T3-specific indirect paths) — needs a new decision]
10. **Decision 10: Admission mechanism.** (A) webhooks [REMOVED 2026-11-13: unconfirmed cert-manager — how the webhook certificate is issued needs a new decision]; (B) CEL rules plus ValidatingAdmissionPolicy, no webhook; (C) a hybrid.
11. **Decision 11: Operator repository, API group and kind names.** (A) a new standalone repository in Entire; (B) [REMOVED 2026-11-13: depended on T3 (a directory inside the T3 fork) — needs a new decision]; (C) an existing agent-operator repository if one exists. Sub-questions: the API group (`<api-group TBD>` or a Hedgehog-owned domain) and the kind name (`Agent` or the survey's `Bot` / `Architecture`). Still stands with fewer options.
12. **Decision 12: Where budgets are enforced.** (A) at the egress proxy or an LLM gateway; (B) in the harness [REMOVED 2026-11-13: depended on T3 (operator polling the bot's T3 server for usage) — needs a new decision]; (C) both. The drafting baseline was removed.
13. **Decision 13: Where `approvalPolicy` is enforced.** (A) engine-native hooks through the harness [REMOVED 2026-11-13: depended on T3 (T3 runtime mode pinned by the T3 managed policy file) — needs a new decision]; (B) choke points outside the engine (proxy and MCP gateway); (C) both layers. The drafting baseline was removed.
14. **Decision 14: Who verifies image signatures and provenance.** (A) the operator itself; (B) a cluster policy engine the operator configures; (C) both.
15. **DECIDED (was Decision 15, removed): Desktop-to-bot transport: Cloudflare Tunnel (Simon, 2026-11-13).** The former options (Gateway or Ingress with TLS, Tailscale, `kubectl port-forward`) are obsolete. Also **DECIDED: the bot-to-desktop API, if one is needed, will be designed in gRPC (Simon, 2026-11-13).** The API is not designed here.
16. **Decision 16: Engine for the smoke test.** (A) Claude Code; (B) Hermes; (C) both, in sequence.
17. **Decision 17: What "ultra code" maps to.** (A) `--effort ultracode`, which also raises effort to `xhigh`; (B) the `"ultracode": true` setting with effort left at medium; (C) the `ultracode` keyword per task, which has no effect on agent-launched runs.
18. **Decision 18: First two speech vendors.** [REMOVED 2026-11-13: depended on T3 / unconfirmed ElevenLabs as first vendor (every option was "ElevenLabs plus X") — needs a new decision]. Needs new options.
19. **Decision 19: MCP gateway in the smoke test.** (A) ToolHive plus OpenConnector; (B) ToolHive with one MCP server; (C) no gateway, schema only.
20. **Decision 20: Typed fields versus a pod template override.** (A) typed fields only; (B) an unrestricted `podTemplateOverrides`; (C) a restricted override that the operator re-asserts.
21. **Decision 21: Confirm the reconstructed "Alternatives Considered" reasons.** The brief has no "Alternatives Weighed" section; alternatives B to R were rebuilt from the brief and survey. Confirm or correct each reason. [REMOVED 2026-11-13: depended on T3 (Alternative A, "build a new desktop shell", was recorded as rejected in favour of the T3 fork; that is reversed) — needs a new decision]
22. **Decision 22: How the model credential reaches the engine.** (A) a placeholder key swapped at the proxy; (B) a short-lived per-bot key, mounted; (C) a mounted Secret as a documented exception.

**`Agent` CRD shape**

23. **Decision 30: What `lifecycle.maxRuntime` bounds.** (A) one turn; (B) one pod session; (C) two fields.
24. **Decision 31: What "required" means for groups with no safe constant default.** (A) present after defaulting, user writes only what has no safe constant; (B) user writes every group; (C) defaults from a per-namespace object [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (platform object as the source of defaults) — needs a new decision].
25. **Decision 35: How `AwaitingApproval`, `BudgetExceeded` and usage reach the status.** (A) the operator polls the harness [REMOVED 2026-11-13: depended on T3 (polling the T3 server) — needs a new decision]; (B) a reporter in the pod pushes; (C) an enforcement point outside the guest reports.
26. **Decision 36: How `scaling.vertical` changes a running bot.** (A) in-place resize; (B) [REMOVED 2026-11-13: unconfirmed VPA — needs a new decision]; (C) restart on change only. Still stands with fewer options.
27. **Decision 37: Default for `deletionPolicy.volume`.** (A) `Retain`; (B) `Snapshot`; (C) `Delete`.
28. **Decision 40: A capability a running bot depends on stops being effective.** (A) report only; (B) suspend the bot.
29. **Decision 95: Which namespaces may hold Secrets an `Agent` references.** (A) the operator namespace only; (B) the `Agent`'s own namespace; (C) both, by kind of secret.
30. **Decision 96: What "fallback chain: Fable, then Cursor" means.** (A) model-level only; (B) engine-level fallback; (C) both, as two fields.

**Desktop, voice and UI**

31. **Decision 60: Where the cluster bots view gets its data.** (A) the desktop reads the Kubernetes API; (B) a read-only operator status API; (C) [REMOVED 2026-11-13: depended on T3 (derived from already-added T3 environments) — needs a new decision]. Still stands with fewer options.
32. **Decision 61:** [REMOVED 2026-11-13: depended on T3 (T3's Realtime voice path that bypasses T3's VoiceSpeechProvider) — needs a new decision]. Needs new options.
33. **Decision 62: Where the voice session runs when the thread lives on a bot.** [REMOVED 2026-11-13: depended on T3 (all options rested on T3 environments, T3 servers or T3 peer links) — needs a new decision]. Needs new options.
34. **Decision 63: How the `spec.auth` API key is honoured by a bot.** Decided: scoped API key only, synced from 1Password, bearer token over TLS. [REMOVED 2026-11-13: depended on T3 (all three options were T3 fork changes or T3 token flows) — needs a new decision]. Needs new options. Any bot-to-desktop API, if one is needed, will be designed in gRPC (decided, see item 15).
35. **Decision 90: How affectUI is used in the desktop app.** That the UI is built from affectUI is decided. [REMOVED 2026-11-13: depended on T3 (all options were about replacing or restyling existing T3 screens) — needs a new decision]. Needs new options.
36. **Decision 91: Where Pro-licensed affectUI source lives.** (A) committed in the app's repository; (B) a private package or registry; (C) MIT components only for now.
37. **Decision 92: Which backend API the connector screens talk to.** (A) ToolHive objects through the Kubernetes API; (B) the OpenConnector HTTP API; (C) MCP tool calls through the gateway.
38. **Decision 93: affectUI captures for Magnific.** (A) capture first, then generate mockups; (B) generate from the existing stand-in references now and regenerate later; (C) skip Magnific mockups and review real screens.
39. **Decision 94: Voice Orb motion.** [REMOVED 2026-11-13: depended on T3 (T3's no-continuous-repaint rule was the premise) — needs a new decision]. Needs new options.

**Images, webhooks, Kind and housekeeping**

40. **Decision 70: Bot images.** (A) one image per engine on a shared base; (B) one image with every engine; (C) a base image with the engine installed onto the PVC at first start.
41. **Decision 80: Which component verifies webhook secrets.** (A) an operator-run receiver outside the bot pod; (B) the engine's native receiver; (C) split.
42. **Decision 81: Where `cloudflared` runs and how its outbound connection is allowed.** (A) a separate Deployment with direct egress; (B) a sidecar in the bot pod; (C) a separate Deployment with egress through the Envoy proxy.
43. **Decision 82: Where a webhook route gets its class, hostname and certificate.** (A) reuse the `exposure` fields; (B) [REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind (defaults on the PlatformProfile) — needs a new decision]; (C) new fields under `webhooks`. Still stands with fewer options; the drafting baseline was removed.
44. **Decision 83: A webhook arrives for a suspended bot.** (A) reject; (B) wake and rely on the sender's retry; (C) buffer and wake.
45. **Decision 85: A platform that cannot enforce default-deny NetworkPolicy.** (A) refuse; (B) warn, when the platform capability profile opts in; (C) refuse except in a development namespace.
46. **Decision 86: An `Agent` on a platform without KVM (typical Kind).** (A) tie the KVM check to the runtime class; (B) add a provider value; (C) Kind needs KVM.
47. **Decision 97: Tunnel webhook senders that cannot send an API key header.** One key per webhook in a header is decided. For senders that cannot set a header: (A) header only, no exception; (B) the key carried in the path for named routes; (C) a relay we control adds the header.
48. **Decision 98: Where this design and its research notes live.** (A) here, uncommitted; (B) in the operator repository; (C) [REMOVED 2026-11-13: depended on T3 (committed in the T3 fork as an exception) — needs a new decision]. Still stands with fewer options.

**New decisions opened by the excision** (no options are proposed here): what the desktop app is built on; what the bot harness is; how the platform capability profile is represented (object, field or config); the API group name.

**Facts to confirm before deciding** (from "Open Questions"): KVM on the servers.com nodes; Kata with the cluster's storage class; whether `prime-agent --mode acp` exists; whether `oomol-lab/open-connector` is the OpenConnector Simon means and whether its licence fits; whether a policy engine is already installed on the cluster; whether an agent-operator repository already exists in Entire.

---

<!-- Provenance: Indicates initial structural drafting via EGM. -->

_Drafted with EGM_
