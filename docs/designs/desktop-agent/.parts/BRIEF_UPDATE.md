# Brief update (applies to every section writer; overrides WRITER_BRIEF.md where they differ)

`concepts_brief.md` was UPDATED by the decision owner at 14:37 while writers were running. Re-read its sections 3, 6a, 7a, 8 and 8a. The items below are DECIDED: not optional, not open questions. Do not write decision blocks that reopen them.

## 1. UI kit correction: "Effect UI" means affectUI

- affectUI (https://www.affectui.com/) is a React kit of 215 single-file .tsx components, screens, blocks, illustrations and motion effects for AI and agent products, installed with the shadcn CLI or affectUI's MCP server. 74 items are MIT, the rest Pro. Simon has a Pro licence. It is NOT T3 Code's own UI and NOT the iOS effectui.com kit.
- The desktop app UI and all connector screens are built from affectUI components: Approval Card and Approval Gates, Permission Request, Agent Tree, Agent Crew, Agent Inbox, Run Controls, Tool Call Card, Model Picker, Chat Composer, Integration Picker and Integration Settings, Voice Orb, App Shell, and the Agent and Settings screens.
- The 10 Magnific reference images are T3 Code screenshots used as a STAND-IN. affectUI captures for Magnific are pending Simon's go-ahead; nobody captures or uploads anything until then.
- Never write "Effect UI" as the name of the kit. Write "affectUI". (The Magnific project and library product are still literally named "Effect UI references" / "Effect-UI"; quote those names only when referring to those assets.)
- A separate writer owns the affectUI mapping and connector screens in `.parts/31_affectui_connectors.md`. Other parts reference it.

## 2. Connector UI (decided)

Never use a connector provider's own UI: no OpenConnector or Nango prebuilt connect, auth or catalog widgets. Catalog, connect and auth flow, account list, status and permissions are built from affectUI components and talk to the provider headlessly through its API, SDK or MCP.

## 3. `spec.auth`: scoped API key ONLY (decided)

- `apiKey` mode only: `secretRef` to a key synced from 1Password by the 1Password operator; allowed scopes per bot and per action; expiry and rotation; bearer token over TLS. The desktop app authenticates to headless agents this way.
- NO OAuth, OIDC, device-code or browser login in the CRD. OAuth/OIDC appears only under Roadmap / deferred.
- Remove `exposure.auth.oidc` and every OIDC option from decision blocks (this changes Decision 15: its options are now about the network path only).
- `auth` is a new top-level `Agent.spec` key.

## 4. Network posture: air-gapped by default (decided)

No inbound and no outbound access unless explicitly allowed. Default-deny NetworkPolicy and Cilium policy in BOTH directions. Egress only through the explicit allowlist and the Envoy proxy. `exposure` is off by default and opt-in.

## 5. `spec.webhooks` (decided)

Opt-in inbound webhook receiver, `enabled: false` by default. When enabled the operator creates a dedicated Ingress or Gateway route per webhook. Each webhook has: name; path; source allowlist (CIDRs, optionally provider IP ranges); signature verification (HMAC `secretRef` synced from 1Password, header name, algorithm); optional replay window and timestamp check; rate limit; max body size; target (agent event queue or handler). Desktop API-key access (`spec.auth` + `exposure`) is a separate exposure path. `webhooks` is a new top-level `Agent.spec` key.

## 6. `spec.ingress.cloudflareTunnel` (decided)

Opt-in, `enabled: false` by default. Fields: `tunnelId`; credentials `secretRef` (1Password-synced, never inline); hostname / public routes mapped to webhook paths; optional cloudflared sidecar or Deployment image, replicas and resources. The operator runs cloudflared and routes ONLY the enabled webhook paths. Auth for webhook calls through the tunnel is API key only (header key from a 1Password-backed `secretRef`, scoped per webhook, rotatable). No Cloudflare Access / OIDC for now (roadmap). Per-webhook HMAC stays as separate payload integrity. A tunnel opens no inbound ports. `ingress` is a new top-level `Agent.spec` key.

## 7. Kind is a supported local/dev cluster type (decided, brief 7a)

Kind gets its own `PlatformProfile`. Limits the profile must encode: default CNI kindnet does not enforce NetworkPolicy (recommend Cilium or Calico; without it the air-gapped default cannot be enforced and the operator refuses or warns); LoadBalancer and Ingress need cloud-provider-kind, MetalLB or an ingress controller; no GPU by default; local-path storage only; gVisor/Kata limited. Deployment docs get an optional "run the smoke test locally on Kind" path. The PRIMARY smoke-test target stays servers.com.

## 8. Prime Agent webhook gap (brief 8a): FUTURE IMPLEMENTATION, out of smoke-test scope

A separate writer owns the full subsection in `.parts/12_webhooks.md`. Other parts reference it.

## 9. Deferred / roadmap additions

Cloudflare Access / OIDC for tunnel routes; OAuth, OIDC, device-code and browser-login auth for bots.

## New decision number ranges

webhooks writer 80-84, kind writer 85-89, affectUI/connectors writer 90-94.
