--------------------------------------------------------------------------------

## Open Decision Points for Simon

Nothing below has been decided by this draft. Each item names the options as written in the body, where the full block (mechanism, trade-offs, failure conditions) is found by searching for "Decision N:". No option is ranked. The "drafting baseline" named in each block is only the option the file list was written against.

The list is numbered 1 to 49. The label in bold is the decision's ID as used in the body. IDs 1 to 22 match the list numbers; later IDs have gaps because section writers numbered new decisions from reserved ranges.

**How the desktop reaches a bot**

1.  **Decision 1: How the desktop app reaches a bot.** (A) the bot runs the headless T3 server and the desktop adds it as a remote environment; (B) an operator-side ACP gateway that the desktop's local T3 server dials; (C) `kubectl exec` into the pod as the ACP command.
2.  **Decision 2: Which part of a bot runs where.** (A) the whole bot in the Kata-isolated StatefulSet pod, with `kata` the only provider built first; (B) harness in the pod, tool execution in a remote E2B or OpenSandbox sandbox; (C) the whole bot inside the provider sandbox with the StatefulSet as a thin proxy.
3.  **Decision 3: Workload object.** (A) a StatefulSet rendered directly; (B) a kubernetes-sigs/agent-sandbox `Sandbox`; (C) chosen per provider.
4.  **Decision 4: Who may turn off the own-kernel rule (gVisor).** (A) the cluster-scoped `PlatformProfile` only; (B) a per-namespace override; (C) a per-`Agent` field with an audit condition.
5.  **Decision 5: `storage.storageClassName` omitted.** (A) reject at admission; (B) use the cluster default StorageClass; (C) use a default named in the `PlatformProfile`.
6.  **Decision 6: Enforcement scope for the smoke test.** (A) every decided group enforced first; (B) a named subset enforced, the rest reported and restricted to defaults; (C) a named subset enforced, the rest accepted silently.
7.  **Decision 7: Adapter code for Hermes, OpenClaw and Prime Agent.** Per engine: (A) a generic ACP entry; (B) a small ACP flavor package; (C) a native non-ACP adapter.
8.  **Decision 8: Egress proxy and TLS interception.** (A) a shared Envoy with host allowlisting and no interception; (B) a shared Envoy with TLS interception, body DLP and credential injection; (C) Cilium only for the smoke test, proxy later.
9.  **Decision 9: Rules that keep voice from approving.** (A) voice never resolves an approval; (B) a two-step spoken challenge shown on screen; (C) voice may decline but never approve. Each option carries its own rule for the three indirect paths.
10. **Decision 10: Admission mechanism.** (A) webhooks with cert-manager; (B) CEL rules plus ValidatingAdmissionPolicy, no webhook; (C) a hybrid.
11. **Decision 11: Operator repository, API group and kind names.** (A) a new standalone repository in Entire; (B) a directory inside the T3 fork; (C) an existing agent-operator repository if one exists. Sub-questions: the API group (`agents.kaseonedge.dev` or a Hedgehog-owned domain) and the kind name (`Agent` or the survey's `Bot` / `Architecture`).
12. **Decision 12: Where budgets are enforced.** (A) at the egress proxy or an LLM gateway; (B) in the harness; (C) both.
13. **Decision 13: Where `approvalPolicy` is enforced.** (A) engine-native hooks through the harness; (B) choke points outside the engine (proxy and MCP gateway); (C) both layers.
14. **Decision 14: Who verifies image signatures and provenance.** (A) the operator itself; (B) a cluster policy engine the operator configures; (C) both.
15. **Decision 15: Network path from the Mac Mini to a bot.** (A) Gateway or Ingress with TLS; (B) Tailscale; (C) `kubectl port-forward` for the smoke test only.
16. **Decision 16: Engine for the smoke test.** (A) Claude Code; (B) Hermes; (C) both, in sequence.
17. **Decision 17: What "ultra code" maps to.** (A) `--effort ultracode`, which also raises effort to `xhigh`; (B) the `"ultracode": true` setting with effort left at medium; (C) the `ultracode` keyword per task, which has no effect on agent-launched runs.
18. **Decision 18: First two speech vendors.** (A) ElevenLabs plus a local pair; (B) ElevenLabs plus OpenAI; (C) ElevenLabs plus another cloud vendor.
19. **Decision 19: MCP gateway in the smoke test.** (A) ToolHive plus OpenConnector; (B) ToolHive with one MCP server; (C) no gateway, schema only.
20. **Decision 20: Typed fields versus a pod template override.** (A) typed fields only; (B) an unrestricted `podTemplateOverrides`; (C) a restricted override that the operator re-asserts.
21. **Decision 21: Confirm the reconstructed "Alternatives Considered" reasons.** The brief has no "Alternatives Weighed" section; alternatives A to R were rebuilt from the brief and survey. Confirm or correct each reason.
22. **Decision 22: How the model credential reaches the engine.** (A) a placeholder key swapped at the proxy; (B) a short-lived per-bot key, mounted; (C) a mounted Secret as a documented exception.

**`Agent` CRD shape**

23. **Decision 30: What `lifecycle.maxRuntime` bounds.** (A) one turn; (B) one pod session; (C) two fields.
24. **Decision 31: What "required" means for groups with no safe constant default.** (A) present after defaulting, user writes only what has no safe constant; (B) user writes every group; (C) defaults from a per-namespace or platform object.
25. **Decision 35: How `AwaitingApproval`, `BudgetExceeded` and usage reach the status.** (A) the operator polls the harness; (B) a reporter in the pod pushes; (C) an enforcement point outside the guest reports.
26. **Decision 36: How `scaling.vertical` changes a running bot.** (A) in-place resize; (B) a generated VPA object; (C) restart on change only.
27. **Decision 37: Default for `deletionPolicy.volume`.** (A) `Retain`; (B) `Snapshot`; (C) `Delete`.
28. **Decision 40: A capability a running bot depends on stops being effective.** (A) report only; (B) suspend the bot.
29. **Decision 95: Which namespaces may hold Secrets an `Agent` references.** (A) the operator namespace only; (B) the `Agent`'s own namespace; (C) both, by kind of secret.
30. **Decision 96: What "fallback chain: Fable, then Cursor" means.** (A) model-level only; (B) engine-level fallback; (C) both, as two fields.

**Desktop, voice and UI**

31. **Decision 60: Where the cluster bots view gets its data.** (A) the desktop reads the Kubernetes API; (B) a read-only operator status API; (C) derived from already-added environments.
32. **Decision 61: The Realtime voice path that bypasses `VoiceSpeechProvider`.** (A) keep as a vendor-specific extra; (B) bring under the interface; (C) disable when another vendor is selected.
33. **Decision 62: Where the voice session runs when the thread lives on a bot.** (A) on the Mac, with the client relaying; (B) on the bot; (C) a Mac voice thread drives the bot through a peer link.
34. **Decision 63: How the `spec.auth` API key is honoured by a bot's T3 server.** (A) an authenticating proxy in front; (B) a fork change so the server accepts a pre-shared key; (C) a reversed flow where the operator mints the T3 token.
35. **Decision 90: How affectUI enters the fork.** (A) replace the T3 chat and timeline components; (B) wrap and restyle; (C) new surfaces only.
36. **Decision 91: Where Pro-licensed affectUI source lives.** (A) committed in the fork; (B) a private package or registry; (C) MIT components only for now.
37. **Decision 92: Which backend API the connector screens talk to.** (A) ToolHive objects through the Kubernetes API; (B) the OpenConnector HTTP API; (C) MCP tool calls through the gateway.
38. **Decision 93: affectUI captures for Magnific.** (A) capture first, then generate mockups; (B) generate from the T3 stand-ins now and regenerate later; (C) skip Magnific mockups and review real screens.
39. **Decision 94: Voice Orb motion under the fork's no-continuous-repaint rule.** (A) a state-driven orb; (B) a level-driven orb with sign-off; (C) no orb.

**Images, webhooks, Kind and housekeeping**

40. **Decision 70: Bot images.** (A) one image per engine on a shared base; (B) one image with every engine; (C) a base image with the engine installed onto the PVC at first start.
41. **Decision 71: How the T3 server is packaged in the bot image.** (A) the npm package layout; (B) the single executable.
42. **Decision 80: Which component verifies webhook secrets.** (A) an operator-run receiver outside the bot pod; (B) the engine's native receiver; (C) split.
43. **Decision 81: Where `cloudflared` runs and how its outbound connection is allowed.** (A) a separate Deployment with direct egress; (B) a sidecar in the bot pod; (C) a separate Deployment with egress through the Envoy proxy.
44. **Decision 82: Where a webhook route gets its class, hostname and certificate.** (A) reuse the `exposure` fields; (B) defaults on the `PlatformProfile`; (C) new fields under `webhooks`.
45. **Decision 83: A webhook arrives for a suspended bot.** (A) reject; (B) wake and rely on the sender's retry; (C) buffer and wake.
46. **Decision 85: A platform that cannot enforce default-deny NetworkPolicy.** (A) refuse; (B) warn, when the profile opts in; (C) refuse except in a development namespace.
47. **Decision 86: An `Agent` on a platform without KVM (typical Kind).** (A) tie the KVM check to the runtime class; (B) add a provider value; (C) Kind needs KVM.
48. **Decision 97: API key for webhook calls through the tunnel.** (A) one key per webhook; (B) one key per tunnel; (C) per webhook with a signed-path alternative.
49. **Decision 98: Where this design and its research notes live.** (A) here, uncommitted; (B) in the operator repository; (C) committed in the fork as an exception.

**Facts to confirm before deciding** (from "Open Questions"): KVM on the servers.com nodes; Kata with the cluster's storage class; whether `prime-agent --mode acp` exists; whether `oomol-lab/open-connector` is the OpenConnector Simon means and whether its licence fits; whether a policy engine is already installed on the cluster; whether an agent-operator repository already exists in Entire.

---

***

<!-- Provenance: Indicates initial structural drafting via EGM. -->

_Drafted with EGM_
