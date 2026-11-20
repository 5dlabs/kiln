# EXCISE ONLY — do not rewrite the draft, do not invent new design, do not invent new options

Edit these three untracked files in the current directory:

- design_draft.md
- concepts_brief.md
- open_decisions_extract.md

You may use parallel subagents and work section by section. Edit in place. Do not create a new draft. Do not restructure, restyle, or rewrite passages that do not need excision. Do not commit, push, or touch git. Do not touch ~/.t3/userdata. Do not print secrets. Do not invent replacement architecture, replacement option letters, or replacement vendor defaults.

Where removing something leaves a hole (an option, a paragraph, a table cell, a field, a decision whose options depended on a removed item), leave a short marker and move on. Use this form:

[REMOVED 2026-11-13: depended on T3 / unconfirmed X — needs a new decision]

Do not invent a replacement to fill the hole.

When you finish, write a short report to excise_report_20261113.md covering: (a) what changed, by section; (b) line counts before and after for the three files; (c) decisions now unanswerable or needing new options, with number, why, and whether deleted / marked as needing new options / still stands with fewer options; (d) anything kept because you were unsure (label "kept, needs confirmation"); (e) confirmation that Decision 71 was removed entirely.

---

## Simon's two required changes

### (1) Remove every reference to T3 Code as part of the product

The desktop app is a separate, brand-new app with nothing to do with T3. The bot harness is not T3 either. T3 is only the coding tool used to build it.

Strip all of these, everywhere they appear (prose, tables, CRD fields, decisions, smoke test, build plan, overview, goals, non-goals, alternatives, footnotes):

- `t3 serve` in pods, and T3 server as harness or PID 1
- the T3 fork as the desktop app
- T3 scope names (orchestration:read / orchestration:operate) and T3 login or session bridging
- the T3 managed policy file and the /etc/t3code ConfigMap
- T3 health and descriptor endpoints in probes
- T3 version pins (rollout.versions.harness as a T3 version)
- T3CODE_OTLP_* variables and T3 SQLite
- polling the T3 server for status or usage
- the T3 scheduled-task webhook route
- T3 provider drivers (ProviderAdapterV2Event, providerInstances, the registry-entry rule) and T3 MCP injection as the reason OpenClaw fails
- T3's ElevenLabs VoiceSpeechProvider, T3's Realtime path, and T3's no-continuous-repaint rule for the orb
- T3's Settings > Environments view
- Decision 71 (packaging the T3 server) — remove the decision entirely
- the "extend the T3 fork, do not build a new shell" framing in the overview, goals, non-goals and smoke test

The only allowed T3 mentions are:

- that the code is written with T3 Code / Claude Code as the coding tool
- the existing guardrail about not touching ~/.t3/userdata

Remove "existing T3 component" mapping tables, such as affectUI replacing T3 components. affectUI stays as the decided UI kit for the new app. Do not recast affectUI as a T3 restyle problem.

After the edit, remaining T3 / t3code / t3 serve mentions must only be coding-tool or ~/.t3 guardrail mentions (plus the REMOVED markers if they name what was excised).

### (2) Remove every invented or unconfirmed item

Remove these wherever they appear as product/architecture facts, defaults, options, or assumed infrastructure:

- the PlatformProfile resource/kind. KEEP the DECIDED concept that each platform has a capability profile that disables options it can't support, but do NOT define it as a separate cluster-scoped CRD kind. Mark how that capability profile is represented (object? field? config?) as undecided, with a REMOVED marker if a passage assumed the CRD.
- the API group `agents.kaseonedge.dev`. Replace every occurrence with a placeholder like `<api-group TBD>`.
- Tailscale
- cert-manager
- the Gateway API (Gateway/Ingress as an assumed exposure path, Gateway API resources, etc.)
- VPA (Vertical Pod Autoscaler)
- Kyverno
- ElevenLabs as the default or first voice vendor (strip default/first-vendor status; if a decision still needs a voice-vendor choice, leave options only if they were not solely "because the T3 fork already has ElevenLabs"; otherwise mark as needing a new decision)
- Kata as the only provider built first (Kata may remain as one runtimeClass option among others; do not leave "only Kata is built first" as a plan or baseline)
- anything else not discussed with Simon

Use concepts_brief.md as the list of what WAS discussed and decided, minus its T3-desktop framing.

Things in the brief, and things that were discussed, STAY. This includes: Envoy with DLP, ToolHive plus OpenConnector, 1Password Connect, Cilium, Argo, Zot as internal only, E2B, OpenSandbox, Daytona, gVisor or Kata as runtimeClass options, ProviderProfile, StatefulSet with a PVC, affectUI, webhooks, Cloudflare Tunnel, API-key auth, air-gapped by default, and Kind.

Where you are unsure whether something was discussed: do not delete it. List it in the report as "kept, needs confirmation".

---

## Also update the two companion files the same way

concepts_brief.md: remove its T3-fork-as-desktop framing and state the new rule clearly: the desktop app is a brand-new app unrelated to T3; the bot harness is not T3; T3 is only the coding tool used to build it (plus the ~/.t3 guardrail).

open_decisions_extract.md: apply the same excisions. Remove Decision 71 entirely. For any remaining decision whose options depended on removed items, mark it as needing new options rather than inventing replacements.

---

## Decisions likely affected — verify each against the actual text; do not assume

Candidates to check: 1, 4, 5, 7, 12, 13, 15, 17, 35, 60, 61, 62, 63, 71, 80, 82, 85, 86, 90, 94, 18, 10, 36, 14.

For each, in the report: number, why affected (or not), and whether it was deleted, marked as needing new options, or still stands with fewer options.

Known likely issues (verify, don't invent):

- 1 (how desktop reaches a bot) — options assume T3 server in the bot or ACP vs kubectl exec
- 4 / 5 / 85 — may assume PlatformProfile
- 7 — T3 provider drivers / ACP flavor package / OpenClaw MCP injection
- 12 / 13 / 35 — budgets, approvals, status polled from or enforced via T3 / harness
- 15 — may include Tailscale or Gateway API as options
- 17 — may be T3-specific ("ultra code")
- 60 — cluster bots view in T3 Environments
- 61 / 62 / 18 / 94 — T3 Realtime path, T3 speech, ElevenLabs default, T3 orb rendering rule
- 63 — T3 login / pre-shared key / T3 token
- 71 — delete entirely (packaging the T3 server)
- 80 — T3 scheduled-task webhook route
- 82 — may assume cert-manager / exposure / PlatformProfile
- 86 — Kata / KVM / Kind
- 90 — affectUI vs T3 components
- 10 / 14 / 36 — may assume cert-manager, Kyverno, or VPA

---

## Constraints recap

EXCISE ONLY. No whole-draft rewrite. No new design. No new options. Leave REMOVED markers in holes. Keep discussed items. When unsure, keep and report. Update all three files. Write excise_report_20261113.md when done.
