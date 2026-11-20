# EXCISE ONLY — shared rules for every chunk editor

You are editing ONE chunk file of a large design document. Other editors are editing the other chunks at the same time. The lead reassembles the chunks. Edit ONLY the chunk file named in your task, in place, with the Edit tool (Read it fully first). Do not create other files. Do not touch git. Do not run cluster commands. Never read anything under `/Users/edge/.t3`. Do not print secrets.

This is an excision pass. It is NOT a rewrite.

- Do not rewrite, restyle, restructure or shorten passages that do not need excision.
- Do not invent new design, new options, replacement option letters, replacement vendors, replacement defaults or replacement architecture.
- Do not re-letter options. If Option B is removed, Options A and C keep their letters.
- Where removing something leaves a hole (an option, a paragraph, a table cell, a table row, a field, a YAML block, a file-list entry, a decision whose options depended on a removed item), put a short marker in the hole and move on. Marker form, exactly:

  `[REMOVED 2026-11-13: depended on T3 / unconfirmed X — needs a new decision]`

  Adapt only the middle part to name what was excised, for example `[REMOVED 2026-11-13: depended on T3 (T3 server as bot harness) — needs a new decision]` or `[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — needs a new decision]`. Inside a table, put the marker in the cell (keep the table valid). For a removed paragraph or block, one marker line replaces it. One marker per hole; do not repeat a marker on consecutive lines.

- Keep markdown valid (tables keep their column count, code fences stay balanced, headings stay).
- If a whole subsection is only about a removed item, keep its heading and replace its body with one marker.
- When you are unsure whether something was discussed with Simon: DO NOT delete it. Leave it and list it in your report as "kept, needs confirmation".

## Change (1): remove every reference to T3 Code as part of the product

New rule from Simon: the desktop app is a separate, brand-new app with nothing to do with T3. The bot harness is not T3 either. T3 is only the coding tool used to build it.

Strip all of these wherever they appear (prose, tables, CRD fields, decisions, smoke test, build plan, overview, goals, non-goals, alternatives, file lists, footnotes):

- `t3 serve` in pods; the T3 server as bot harness or PID 1; the T3 server inside the bot image
- the T3 fork as the desktop app; "extend the T3 fork, do not build a new shell" framing; "T3 fork dev build" as the desktop app
- T3 scope names (`orchestration:read`, `orchestration:operate`, and the other T3 scopes) and T3 login, pairing, `t3 auth session issue`, session or token bridging
- the T3 managed policy file and the `/etc/t3code` ConfigMap
- T3 health and descriptor endpoints in probes (`/.well-known/t3/environment`)
- T3 version pins (`rollout.versions.harness` as a T3 version)
- `T3CODE_*` variables (`T3CODE_HOME`, `T3CODE_OTLP_*` …), T3 SQLite (`statev2.sqlite`), T3 home on the PVC
- polling the T3 server for status or usage (`internal/t3client` and similar)
- the T3 scheduled-task webhook route (`/api/hooks/...`)
- T3 provider drivers (`ProviderAdapterV2`, `ProviderAdapterV2Event`, `providerInstances`, `makeAcpAdapterV2`, ACP flavor packages in the fork, the "registry entry first" rule, the Kiro checklist) and T3's per-session MCP injection as the reason OpenClaw's ACP bridge fails
- T3's ElevenLabs `VoiceSpeechProvider`, T3's Realtime voice path, T3 dictation / voice conversation internals, and T3's no-continuous-repaint rule (for the Voice Orb or anything else)
- T3's Settings > Environments view, T3 "remote environment" model, T3 runtime modes (`full-access`, `approval-required`) as product behaviour
- T3 rules and docs as constraints on the product (`AGENTS.md` of the fork, `docs/internals/*`, `components/ui`, React Compiler rule, `vp run …` checks, replay fixtures, `test-t3-app`)
- every file path inside the T3 fork (`apps/server/…`, `apps/web/…`, `apps/desktop/…`, `apps/mobile/…`, `packages/…`) presented as product code to create or modify
- "existing T3 component" mapping tables (for example affectUI component replacing or wrapping a T3 component). Remove the T3 column or the mapping; do not recast affectUI as a T3 restyle problem.
- Decision 71 (packaging the T3 server): remove the decision ENTIRELY, including its block, its drafting baseline, and every reference to "Decision 71" anywhere. No marker is needed where a sentence merely cross-referenced it; delete the cross-reference.

The ONLY allowed T3 mentions after the edit:

- that the code is written with T3 Code / Claude Code as the coding tool;
- the existing guardrail about not touching `~/.t3/userdata` (and not reading `/Users/edge/.t3/userdata/secrets`);
- a REMOVED marker that names what was excised.

What STAYS: affectUI as the decided UI kit for the new desktop app; the screens the desktop app needs; voice as a front-end layer that never auto-approves; a pluggable speech provider as a concept (the brief asks for a VoiceSpeechProvider abstraction: keep the abstraction as a requirement of the NEW app, strip everything about T3's existing implementation); engines Claude Code, Hermes, OpenClaw, Prime Agent (ACP), Cursor fallback; engine facts that are about the engines themselves (Hermes ACP and HTTP API, OpenClaw Gateway WebSocket, Prime modes, ACP protocol facts, Claude Code headless facts, "ultracode" facts) — those are not T3.

"Harness": where the text says the harness IS the T3 server, strip that identification and leave a marker `[REMOVED 2026-11-13: depended on T3 (T3 server as bot harness) — what the bot harness is needs a new decision]`. The neutral word "harness" may stay where it does not depend on T3.

## Change (2): remove every invented or unconfirmed item

Remove these wherever they appear as product or architecture facts, defaults, options, baselines or assumed infrastructure:

- **The `PlatformProfile` resource / kind.** KEEP the decided concept: each platform has a capability profile, and options a platform cannot support are disabled (rejected). Do NOT define it as a separate cluster-scoped CRD kind. How the capability profile is represented (object, field, config) is UNDECIDED. Mechanical handling:
  - In running prose, replace `PlatformProfile` (the kind name) with "platform capability profile" (lower case, no backticks). At the first place in your chunk where the text assumed the CRD, add `[REMOVED 2026-11-13: unconfirmed PlatformProfile CRD kind — how the capability profile is represented needs a new decision]`.
  - Remove definitions of it as a CRD: spec/status field tables of the kind, YAML sketches with `kind: PlatformProfile`, its controller, its types files, its samples, `platformProfileRef` as an `Agent` field, "cluster-scoped" statements. Replace each with one marker.
  - Keep capability CONTENT that is from the brief (for example "FQDN egress without Cilium is disabled", the Kind limits list).
- **The API group `agents.kaseonedge.dev`.** Replace every occurrence with `<api-group TBD>` (including in file names such as `agents.kaseonedge.dev_agents.yaml` → `<api-group TBD>_agents.yaml`).
- **Tailscale**: remove.
- **cert-manager**: remove.
- **The Gateway API**: remove Gateway API resources and assumptions (`HTTPRoute`, `Gateway`, `GatewayClass`, `parentRefs`, Gateway API detection, "Gateway API available"), and remove Gateway or Ingress as an ASSUMED exposure path in baselines and plans. Note: the brief itself uses the words "Service, Gateway or Ingress, TLS" for `exposure` and "a dedicated Ingress or Gateway route per webhook". Keep those brief-level phrases where the text is restating the decided field; strip the Gateway API specifics around them. Report this under "kept, needs confirmation".
- **VPA (Vertical Pod Autoscaler)**: remove.
- **Kyverno**: remove (other policy engines named beside it: keep and report as "kept, needs confirmation").
- **ElevenLabs as the default or first voice vendor**: strip. If a voice-vendor choice remains, keep options only if they do not rest on "the T3 fork already has ElevenLabs"; otherwise mark as needing a new decision.
- **Kata as the only provider built first**: Kata may remain as one runtimeClass option among others (gVisor or Kata are decided runtimeClass options; E2B, OpenSandbox, Daytona are discussed). Remove "only Kata is built first" / "`kata` is the only provider implemented for the smoke test" as a plan or baseline.
- **Anything else not discussed with Simon**: only if you are certain it was invented AND it is stated as a fact, default or assumed infrastructure. If unsure, keep and report.

Things in the brief and things that were discussed STAY: Envoy egress proxy with DLP, ToolHive plus OpenConnector, 1Password Connect and the 1Password operator (Bitwarden as alternative), Cilium, Argo CD, Zot as internal only, Buildkite, E2B, OpenSandbox, Daytona, gVisor or Kata as runtimeClass options, `ProviderProfile`, StatefulSet with a PVC, storageClassName, affectUI, Magnific references, webhooks, Cloudflare Tunnel, API-key auth, air-gapped by default, Kind, the 6a field groups, the Prime Agent webhook gap, engines, Claude Code / Fable / "ultra code" / Cursor fallback as the coding tools.

## Decisions

Decision blocks look like `#### Decision N: <title> (OPEN)` followed by a "Why this is open" line, an options table and a "Drafting baseline" line. For each decision block in your chunk, check the ACTUAL text against the rules above. Do not assume.

- If an option depends on a removed item, replace that option's cells with the marker (keep the column and its letter; put `[REMOVED 2026-11-13: … — needs a new decision]` in its header cell after "Option X:" and `—` in the cells below, or the marker in the Mechanism cell).
- If the "Drafting baseline" names a removed option or a removed item, replace the baseline sentence with `Drafting baseline: [REMOVED 2026-11-13: baseline depended on … — needs a new decision]`.
- If every option depended on removed items, keep the heading and replace the body with one marker that says the decision needs new options.
- If the decision's whole premise is a removed item, keep the heading, append "— needs a new decision" is NOT wanted; instead replace the body with one marker.
- Do not delete a decision heading (except Decision 71, which is deleted entirely).
- Never write new options.

## Your report (final message to the lead; nothing else)

1. Chunk file edited.
2. What changed, as a short list by subsection heading.
3. For EVERY decision block in your chunk: `Decision N — affected? why — status`, where status is exactly one of: `deleted` / `marked as needing new options` / `still stands with fewer options` / `still stands unchanged`.
4. "Kept, needs confirmation": items you left in because you were unsure they were discussed (name each, one line).
5. Count of remaining lines in your chunk that mention T3 / t3code / `t3 ` and what kind each is (coding tool, ~/.t3 guardrail, or REMOVED marker). Use Grep on your chunk file to check before you report.
