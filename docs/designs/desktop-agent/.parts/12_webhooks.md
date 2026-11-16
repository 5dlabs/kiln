### Inbound webhooks, Cloudflare Tunnel and API-key auth: how the operator renders them

**What is wrong or risky first.** A bot is air-gapped by default. An inbound webhook is the one deliberate hole in that posture, and it is a hole with a specific shape: text written by an outside party becomes a prompt for an agent that holds a shell. Signature checks prove who sent the payload. They do not make the payload safe to act on. Four further weak points:

- **Three or four receivers implement one set of fields.** Hermes, OpenClaw, the T3 server and (later) the Prime shim each verify in their own order and return their own status codes. The operator can render the same `spec.webhooks` into all of them, but it cannot make them behave the same.
- **The secrets rule collides with native receivers.** "Secrets never mounted into Kata pods" and "the engine's native receiver verifies the HMAC" cannot both hold. See Decision 80.
- **The tunnel needs outbound access.** `cloudflared` dials out to Cloudflare. That is a standing exception to "egress only through the Envoy proxy". See Decision 81.
- **Source allowlists lie behind proxies.** Behind an ingress controller or the tunnel, the receiver sees the proxy's address. CIDR checks only work where the real client address is visible.

What limits the hole: it is off by default; only listed paths are routed; the NetworkPolicy opens one port from one source; every request passes four checks before any engine sees it; the run it triggers is still bound by the sandbox, the egress allowlist, `budgets` and `approvalPolicy` (except on Prime Agent, which has no approval system).

The Hermes and OpenClaw webhook details in this section come from the brief (section 8a). `research_engines.md` does not cover either engine's webhook surface, so every engine-specific webhook claim below is **unverified** against vendor documentation.

#### What the operator creates

When `spec.webhooks.enabled` is `false` (the default) the operator renders nothing and the default-deny ingress policy stands. When it is `true`, for each entry in `webhooks.routes[]`:

| Object                                                         | Content                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service `<agent>-webhooks`                                     | ClusterIP, one port, selecting the receiver. Separate from the `exposure` Service so the two paths never share a listener.                                                                                                                                                                               |
| One `Ingress` or one Gateway `HTTPRoute` per route             | Exact-path match on `routes[].path`, `POST` only unless the engine needs otherwise. No prefix matches, no catch-all. Which kind, class, host and certificate is Decision 82.                                                                                                                             |
| NetworkPolicy ingress rule (and CiliumNetworkPolicy on Cilium) | Allows the receiver port only, from the ingress controller's or Gateway's pods only (and from `cloudflared` when the tunnel is on). On Cilium an L7 HTTP rule limits it further to the listed paths and methods. Plain NetworkPolicy cannot match paths; there the route object is the only path filter. |
| Receiver configuration                                         | Rendered per engine (table below) into the engine's config, or into the operator-run receiver under Decision 80 Option A.                                                                                                                                                                                |
| Status                                                         | `status.endpoint` is not reused. Each route's public URL and last-delivery outcome go under a `Ready`-style reason on the `Agent` conditions; the exact status shape belongs to the agent-crd part.                                                                                                      |

The desktop app does not use any of this. Its path is `spec.exposure` plus the `spec.auth` API key, a separate Service, route and policy rule. How a T3 server honours that key is Decision 63 ("How the `spec.auth` API key is honoured by a bot's T3 server"), owned by the desktop part.

#### Verification order and where each check runs

The order is fixed: cheap checks that need no secret run first, and nothing reads the body before the caller is identified.

```text
request
  1. source allowlist        (routes[].sourceAllowlist)
  2. API key header          (ingress.cloudflareTunnel.apiKey, constant-time compare)
  3. provider HMAC signature (routes[].signature) + timestamp inside routes[].replayWindow
  4. body size, then rate    (routes[].rateLimit.maxBodyBytes, .requestsPerMinute)
  -> accepted: 202, event handed to routes[].target
```

A hard body-size ceiling also applies at the edge before step 1, because an HMAC cannot be computed without reading the body. Step 4 is the per-route limit.

| Check                  | Gateway / ingress controller                                                                                                                                                                                                            | Receiver outside the guest (Decision 80 A)                                           | Engine or in-pod receiver                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| Path and method        | Yes, always                                                                                                                                                                                                                             | Yes                                                                                  | Yes                                                      |
| Source allowlist       | Yes when the controller sees the client address (ingress-nginx `whitelist-source-range`; Gateway API has no standard filter, so implementation-specific policy). Not possible through the tunnel, where Cloudflare's edge is the source | Yes, from `X-Forwarded-For` or `CF-Connecting-IP`, trusted only from the known proxy | Unverified per engine                                    |
| API key header         | Only with implementation-specific policy (unverified per controller)                                                                                                                                                                    | Yes                                                                                  | OpenClaw only, as `hooks.token`                          |
| HMAC and replay window | No                                                                                                                                                                                                                                      | Yes                                                                                  | Hermes, T3 server: HMAC yes, timestamp window unverified |
| Body size              | Yes (hard ceiling)                                                                                                                                                                                                                      | Yes                                                                                  | T3 server: 1 MiB fixed                                   |
| Rate limit             | Controller-specific                                                                                                                                                                                                                     | Yes                                                                                  | T3 server: 60 per minute fixed                           |

`providerRanges` (for example GitHub's published hook ranges) are resolved by the operator into CIDRs on a timer; the refresh needs an egress allowance for the operator, not the bot.

#### Decision 80: Which component verifies webhook secrets (OPEN)

Why this is open: the HMAC secret and the API key must be readable by whatever verifies them, and the brief says secrets are never mounted into Kata pods. Native engine receivers run inside the guest.

|            | Option A: Operator-run receiver outside the bot pod                                                                                                                                                                                                                                                | Option B: Engine's native receiver verifies                                                                                                                                                                             | Option C: Split                                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | A receiver Deployment (per bot or per namespace) outside the guest holds both Secrets, runs all four checks, then forwards a pre-verified event to the engine over the pod network, authenticated by a per-bot token or mTLS.                                                                      | The operator renders the routes into the engine's own config. The HMAC secret (and OpenClaw's hook token) is delivered into the guest by the path Decision 22 chooses.                                                  | Allowlist and API key are checked outside the guest (gateway policy or a thin receiver). The HMAC secret goes into the guest and the engine verifies the payload. |
| Trade-offs | No webhook secret in the guest. One verification implementation for every engine, so behaviour is uniform. Costs a new component and image. Engine-native features (Hermes pinned schemes, filters, transforms) are bypassed or duplicated. The forward hop needs its own credential in the guest. | No new component. Uses what each engine ships. Verification order and errors differ per engine. Breaks the secrets rule for every webhook-enabled bot. No uniform API-key check: only OpenClaw has a second credential. | Auth key stays out of the guest. Payload integrity is checked next to the consumer. Two places to debug. Still puts one secret in the guest.                      |
| Fails when | The receiver is down: every bot behind it loses webhooks. The forward credential leaks from the guest: an in-cluster caller can inject events (limited by NetworkPolicy to the receiver's pods).                                                                                                   | The guest is compromised: the attacker reads the HMAC secret and can forge provider events from anywhere the route is reachable.                                                                                        | Same forgery risk as B for the HMAC secret, limited by the outer API key and allowlist.                                                                           |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A adds a receiver image and renderer (the Prime shim design below, moved out of the pod and made engine-neutral) and reduces `internal/webhooks/*.go` to forward-target config. Option C adds gateway auth policy rendering per supported controller, or the thin receiver from A without HMAC.

#### `spec.ingress.cloudflareTunnel`

When `ingress.cloudflareTunnel.enabled` is `true` the operator runs `cloudflared` and renders its ingress rules from `routes[]`: one rule per `hostname` plus the path of the named webhook, pointing at the `<agent>-webhooks` Service, and a final rule that returns 404. A route that names a webhook that is missing or disabled is rejected at admission. Nothing else is reachable through the tunnel: not the `exposure` Service, not the T3 server's RPC port.

- **Credentials.** `credentialsRef` points at a Secret synced by the 1Password operator (`OnePasswordItem`). It is mounted into the `cloudflared` pod only. Never inline, never in the bot.
- **Auth.** API key only: the header named in `apiKey.header` (default `X-API-Key`) compared against `apiKey.secretRef`. The brief says the key is scoped per webhook; the decided field in `20_agent_crd_decided.md` is one key per tunnel. This mismatch is reported to the lead. No Cloudflare Access and no OIDC; both are on the deferred roadmap. `cloudflared` cannot check a header itself, so the check runs in the receiver chosen by Decision 80.
- **HMAC stays.** Per-webhook signatures remain as payload integrity, separate from the API key. A provider that cannot send a custom header (GitHub cannot) cannot pass the API-key check; for those routes the tunnel is unusable unless the key is carried another way. This is a gap in the decided shape, not something this part resolves.
- **No inbound ports.** The tunnel is an outbound connection, so no LoadBalancer, NodePort or public Ingress is needed. The NetworkPolicy ingress rule allows only the `cloudflared` pods to reach the receiver port.

**The egress exception, stated plainly.** `cloudflared` must reach Cloudflare's edge (port 7844 over TCP and UDP to the `argotunnel.com` regions; hostnames and ports unverified against the notes). The rule is added to the `cloudflared` pod's policy, never the bot's. The bot's egress still goes only through the Envoy proxy. But the namespace now contains a pod with a direct outbound path that bypasses the proxy and its DLP, and that pod can reach the bot's receiver port.

#### Decision 81: Where `cloudflared` runs and how its outbound connection is allowed (OPEN)

Why this is open: the brief allows "sidecar or Deployment", and each placement changes which pod holds the tunnel credential and which pod gets the egress exception.

|            | Option A: Separate Deployment, direct egress                                                                                                                                                            | Option B: Sidecar in the bot pod                                                                                                                                                  | Option C: Separate Deployment, egress through the Envoy proxy                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism  | One `cloudflared` Deployment per Agent, not under the Kata RuntimeClass. Its own CiliumNetworkPolicy allows `toFQDNs` for the tunnel edge plus DNS; plain NetworkPolicy falls back to Cloudflare CIDRs. | `cloudflared` is a container in the bot pod and reaches the receiver on localhost.                                                                                                | As A, but the pod's only egress is the Envoy proxy, which allowlists the edge hostnames.                                                                                   |
| Trade-offs | Tunnel credential stays out of the guest. The exception is on a pod that runs no agent code. Matches the decided `deployment.*` fields. One more workload per bot.                                      | No extra workload. The tunnel credential is a Secret in the guest. The egress exception lands on the bot pod itself, so the bot's own network namespace has a non-proxy path out. | No policy exception at all. Depends on `cloudflared` working through an HTTP CONNECT proxy, which is unverified; QUIC cannot be proxied this way, so HTTP/2 over TCP only. |
| Fails when | The CNI has no FQDN rules and Cloudflare changes its ranges: the tunnel drops until the CIDR list is refreshed.                                                                                         | The guest is compromised: the attacker holds the tunnel credential and an unproxied egress path.                                                                                  | `cloudflared` does not support the proxy: the tunnel never connects.                                                                                                       |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option B moves rendering from a Deployment into the pod template and needs an exemption from the secrets rule. Option C removes the egress policy from `cloudflared.go` and adds edge hosts to the proxy allowlist renderer.

#### Decision 82: Where a webhook route gets its class, hostname and certificate (OPEN)

Why this is open: the decided `webhooks.routes[]` fields have no Gateway `parentRefs`, ingress class, hostname or TLS reference, yet the operator must render a working route.

|            | Option A: Reuse `exposure.gateway` / `exposure.ingress` / `exposure.tls`                                                  | Option B: Defaults on the `PlatformProfile`                                                                   | Option C: New fields under `webhooks`                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Mechanism  | Webhook routes attach to the same Gateway or ingress class and host as the desktop path, on different paths.              | The platform admin names one webhook Gateway or ingress class and a hostname pattern for the cluster.         | `webhooks.gateway`, `webhooks.ingress`, `webhooks.tls`, mirroring `exposure`.        |
| Trade-offs | No new fields. Forces `exposure` on for a bot that only wants webhooks, and puts public webhooks on the desktop hostname. | Bot authors configure nothing. Keeps public entry points under platform control. Adds fields to another kind. | Full separation of the two paths. Duplicates a field group; changes a decided shape. |
| Fails when | A bot wants webhooks but no desktop exposure.                                                                             | Two teams need different public hostnames.                                                                    | Authors set `webhooks` and `exposure` routes inconsistently.                         |

Drafting baseline: Option B. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Option A removes the profile lookup from `webhooks.go`. Option C adds API fields and admission rules.

With the tunnel on and no Gateway or Ingress wanted, no route object is needed at all; `cloudflared` targets the Service directly.

#### Decision 83: A webhook arrives for a suspended bot (OPEN)

Why this is open: `lifecycle` idle suspend scales the bot to zero, so the in-pod receiver is gone exactly when an event might be the reason to wake.

|            | Option A: Reject                                                           | Option B: Wake and rely on provider retry                                                                                            | Option C: Buffer and wake                                                               |
| ---------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Mechanism  | The route returns 503 while `Suspended` is true.                           | A component outside the pod sees the request, resumes the bot, returns 503 with `Retry-After`.                                       | An outside receiver verifies, stores the event, resumes the bot, delivers when `Ready`. |
| Trade-offs | Nothing new. Webhooks and idle suspend are mutually exclusive in practice. | No event storage. Depends on each provider's retry policy. Unverified requests can wake a bot unless verification also runs outside. | No lost events. Needs Decision 80 Option A and durable storage that holds payloads.     |
| Fails when | The event mattered.                                                        | The provider does not retry, or retries after the bot idles out again.                                                               | The buffer fills, or the bot never becomes ready.                                       |

Drafting baseline: Option A. This is NOT a decision. It is only the option the file list in "Detailed Implementation Plan" is written against so that the plan is concrete. Cost of switching: Options B and C both need the outside receiver from Decision 80 Option A; C also needs a store and a retention rule under `dataRetention`.

#### Per-engine rendering

Customers write the same `spec.webhooks` and `spec.ingress.cloudflareTunnel` fields for every engine. The operator renders them differently.

| Engine      | Native receiver                                                                                                                                                                               | Rendered into                                                                                  | Notes                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hermes      | Webhook adapter on port 8644, `/webhooks/<route>`, per-route HMAC, pinned signature schemes (generic, github, gitlab, linear), event and payload filters, script transforms, prompt templates | `platforms.webhook` in `config.yaml`, or `WEBHOOK_ENABLED` / `WEBHOOK_PORT` / `WEBHOOK_SECRET` | All unverified (brief only). `signature.header` and `.algorithm` must map onto a pinned scheme; a combination with no scheme is rejected at admission. `routes[].path` is rewritten to `/webhooks/<name>`. |
| OpenClaw    | Gateway `/hooks`: `/hooks/wake`, `/hooks/agent`, `hooks.mappings`; off by default; dedicated bearer token `hooks.token`; `allowedAgentIds`; `Idempotency-Key`                                 | `hooks.enabled`, `hooks.path`, `hooks.token`, `hooks.mappings` in `openclaw.json`              | All unverified (brief only). Auth is a bearer token, not HMAC, so `routes[].signature` has no native target and needs Decision 80 Option A or C. Config can be read-only (`OPENCLAW_CONFIG_READONLY=1`).   |
| Prime Agent | None                                                                                                                                                                                          | Shim config                                                                                    | Future work; next subsection. Until built, admission rejects `webhooks.enabled: true` with engine `prime`.                                                                                                 |
| Claude Code | No native webhook receiver is known (headless CLI and SDK only)                                                                                                                               | T3 server scheduled-task webhooks, under the Decision 1 drafting baseline                      | See below.                                                                                                                                                                                                 |

**What the T3 server has today** (read from `apps/server/src/scheduledTasks/`). A scheduled task with `schedule.type: "webhook"` gets a URL `/api/hooks/<taskId>/<token>` (`ScheduledTaskService.ts`, `webhookRoute.ts`). It accepts GET, POST, PUT and PATCH and answers 202 with a `deliveryId`. It supports:

- a random path token, rotatable (`rotateWebhookToken`), compared in constant time;
- optional HMAC-SHA256 over the raw body with a configurable header, hex or base64 encoding and a prefix such as `sha256=` (`webhookVerification.ts`); the secret is write-only and stored in the server's database;
- a fixed 1 MiB body cap and a fixed 60 requests per minute limit per hook;
- payload filters (`webhookFilter.ts`), a prompt template that wraps copied webhook data in random delimiter tags (`webhookTemplate.ts`), replay-key dedupe kept for 7 days and a coalesce window (default 120 s) (`webhookDedupe.ts`), a maximum delivery age, a delivery log, and a policy switch that blocks webhook tasks.

It does not have: a source allowlist, an API-key header check, a signed-timestamp replay window, configurable size or rate limits, or signature algorithms other than HMAC-SHA256. The path contains a server-generated token, so `routes[].path` cannot be used as-is; the route must rewrite to the task URL, and the operator must create the task through the T3 API after the pod is ready. How the operator authenticates for that call is unverified and depends on Decision 63. The HMAC secret lands in the T3 database on the bot's volume, which is inside the guest.

### Prime Agent webhook gap (FUTURE IMPLEMENTATION, out of smoke-test scope)

**Nothing in this subsection is built for the smoke test.** It records the gap and the brief's design so the CRD shape does not have to change later.

**1. The gap.** Prime Agent (commit `ad16133`) has no HTTP server. It offers a local Unix socket (daemon mode) and, per the brief, ACP over stdio (`prime-agent --mode acp`). `research_engines.md` could not confirm `--mode acp` from any primary source: the README and launch post do not mention ACP, and the one third-party walkthrough that lists it uses a different binary name and cites paths that return 404. The confirmed modes are `-p`, `--mode json` and `--mode rpc` (third-party). The shim's forward path must be confirmed against `prime-agent --help` before any work starts; if ACP is absent, the forward path becomes `--mode rpc` or the daemon socket.

**2. Comparison.**

| Engine   | Native inbound webhooks                                                                                                                                                                                                                                                                      |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hermes   | Native webhook adapter, port 8644, `/webhooks/<route>`, per-route HMAC, pinned signature schemes (generic / github / gitlab / linear), event and payload filters, script transforms, prompt templates. Config: `platforms.webhook` or `WEBHOOK_ENABLED` / `WEBHOOK_PORT` / `WEBHOOK_SECRET`. |
| OpenClaw | Gateway `/hooks` (`/hooks/wake`, `/hooks/agent`, `hooks.mappings`), off by default, dedicated bearer token (`hooks.token`), `allowedAgentIds`, `Idempotency-Key`. Config: `hooks.enabled`, `hooks.path`.                                                                                     |
| Prime    | None. Needs the shim.                                                                                                                                                                                                                                                                        |

**3. The brief's shim design.** The brief calls this the recommended design. It is recorded here as the brief's design, not as a choice made by this part.

- A small receiver container alongside the Prime pod, injected by the operator only when `spec.webhooks.enabled` is `true` AND the engine is `prime`.
- Its config is generated from `spec.webhooks`.
- Per-webhook route matching: path, method, optional event-type header and filters.
- Verification order: source allowlist → API key header → provider HMAC signature with timestamp replay window → body-size and rate limits.
- A payload-to-prompt template per route.
- Idempotency-key dedupe.
- Forward to Prime by opening or reusing an ACP session (`session/new` or `session/prompt`) over stdio or the local socket.
- Returns 202 with a `runId`; optional wait-for-completion mode.
- Status, metrics and audit logging.
- A dead-letter path on failure.

```text
provider / caller
   |  HTTPS
   v
Gateway, Ingress or cloudflared        path + method match, hard body ceiling
   |  (NetworkPolicy: receiver port only)
   v
+------------------------- Prime bot pod (Kata guest) -------------------------+
|  webhook shim                                                                |
|   1 source allowlist      -> 403                                             |
|   2 API key header        -> 401                                             |
|   3 HMAC + timestamp      -> 401 / 410                                       |
|   4 body size, rate limit -> 413 / 429                                       |
|   5 idempotency key seen? -> 200, original runId                             |
|   6 render prompt from template                                              |
|   7 forward ---- ACP session/new or session/prompt ----> prime-agent         |
|        |          (stdio or local Unix socket)            daemon + kernel    |
|        +--> 202 {runId}   (or hold open in wait mode)                        |
|        +--> on failure: dead-letter record, metric, audit line               |
+------------------------------------------------------------------------------+
```

Weak points of this design:

- A sidecar in the same pod shares the guest. The HMAC secret and API key are therefore in the guest, which is Decision 80 Option B by construction. Moving the shim outside the pod (Option A) loses stdio and the Unix socket, so it would need a network forward path that Prime does not have.
- A stdio ACP session has one owner. The shim and the T3 harness cannot both hold it. Either the shim forwards through the T3 server (and then the T3 webhook route above already does most of this), or Prime's daemon socket must accept a second client, which is unverified.
- Prime has no approval system. A webhook-triggered run is ungated except by the sandbox and the egress policy. `approvalPolicy` has nothing to attach to.
- The dead-letter record and idempotency store hold payloads on the bot's volume; `dataRetention` must cover them.

**4. CRD mapping.** The same `spec.webhooks` and `spec.ingress.cloudflareTunnel` fields apply to all three engines. The operator renders them into Hermes routes, OpenClaw `hooks.*`, or shim config, so customers configure webhooks identically regardless of engine. No Prime-specific field is added.

**5. Open questions.**

- Session reuse versus a new session per event. Reuse keeps context but lets one payload influence later runs; a new session isolates events but loses memory.
- Concurrency limits per webhook and per bot, and how they interact with `budgets` (subagent count).
- Ordering: whether events on one route are delivered in arrival order when runs overlap.
- Back-pressure: queue depth, and whether a full queue answers 429 or 503.
- Replay storage: where idempotency keys and seen timestamps live, for how long, and whether they survive a pod restart.
- Suspended bots: wake on webhook or reject (Decision 83). A sidecar cannot answer when the pod is scaled to zero.
- Wait-for-completion mode: maximum hold time against gateway and tunnel timeouts.
- What `target: handler` means for an engine with no handler concept.

**Nothing in this subsection is built for the smoke test.** The smoke test does not enable `spec.webhooks` for any engine unless Decision 6 says otherwise.
