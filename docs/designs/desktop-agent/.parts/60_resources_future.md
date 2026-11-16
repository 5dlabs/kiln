***

### Additional Resources

- `./concepts_brief.md`: the brainstorm output this draft is built on (decisions of 13 Nov 2026).
- `./agent_operator_survey_page.tsx.txt`: the sandbox provider, isolation, egress and secrets survey. AWS rows are out of scope.
- `./effect_ui_references_manifest.md`: Magnific reference asset IDs for the mockups. The Magnific project is named "Effect UI references"; the images are T3 Code screenshots standing in for affectUI.
- affectUI: https://www.affectui.com/ (the UI kit the desktop app's new screens are built from).
- T3 Code fork documents that constrain the desktop work: `../../../AGENTS.md`, `../../internals/overview.md`, `../../internals/adding-a-provider.md`, `../../internals/providers.md`, `../../internals/remote.md`, `../../internals/environment-auth.md`, `../../internals/voice-conversation.md`, `../../internals/voice-input.md`, `../../internals/web-ui.md`, `../../user/providers-acp.md`.
- Upstream projects named in the plan: Kata Containers, kubernetes-sigs/agent-sandbox, Cilium, Envoy, ToolHive, OpenConnector (`oomol-lab/open-connector`), 1Password Connect and the 1Password Kubernetes Operator, Bitwarden Secrets Manager operator, E2B, OpenSandbox, Agent Client Protocol, Hermes agent, OpenClaw, Prime Agent, Claude Code, Cursor agent CLI.
- Systems compared for the CRD parameter set: kagent, Coder, Kubeflow Notebooks, Daytona, E2B, OpenHands, LangGraph Platform, Argo (Workflows, Rollouts, CD), agent-sandbox, and common operator conventions (prometheus-operator, CloudNativePG, Strimzi and others).

Research for this draft was done on 13 Nov 2026 from public documentation. Version numbers and field names taken from that research are marked "unverified" in the text where a primary source could not be read.

### Future Improvements

- **Prime Agent webhook shim**: specified in full under "Prime Agent webhook gap (FUTURE IMPLEMENTATION, out of smoke-test scope)". Prime Agent has no HTTP server, so inbound webhooks need a receiver beside the pod.
- **OAuth, OIDC, device-code and browser-login authentication for bots**: deferred. Authentication is a scoped API key only.
- **Cloudflare Access or OIDC on tunnel routes**: deferred. Tunnel webhook routes use an API key header only.
- **affectUI captures for Magnific**: the ten reference images are T3 Code screenshots used as a stand-in until Simon approves capturing affectUI components (Decision 93).
- **Ephemeral task-based bots**: `workload.mode: ephemeral`, decided as a later toggle.
- **More sandbox providers**: OpenSandbox Fast Sandbox, Daytona VM class, Prime sandboxes, Edera, behind the same provider interface.
- **Self-hosted Claude managed agents**: an engine type once a stable API exists (V2).
- **Cursor Agent as an in-cluster engine**: in-pod CLI or the Cloud Agents API, under research.
- **Multi-cluster**: `clusterRef` is reserved in the schema; a hub-and-spoke controller is not designed here.
- **Operator high availability**: more than one replica with leader election, and a replicated egress proxy.
- **`v1beta1` and a conversion webhook**: once field names have survived the smoke test and one round of use.
- **Warm pools and faster resume**: pre-started pods or VM snapshots for bots that are suspended often.
- **A remote transport for ACP**: the protocol defines only stdio today; an HTTP or WebSocket transport is an active upstream proposal and would change the trade-offs in Decision 1.
- **Bitwarden Secrets Manager as a tested backend**: the Secret-reference convention already allows it; it has not been exercised.
