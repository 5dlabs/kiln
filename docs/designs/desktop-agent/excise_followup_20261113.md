# EXCISE/INSERT ONLY — second short pass, same session

The first excision pass should already have finished (or be nearly finished). Do not rewrite the draft. Do not start over. Do not invent CRD fields, tunnel details, or an API design. Do not run /egm-review. Do not submit anything for refinement or execution. Do not commit or push. Do not touch ~/.t3/userdata. Do not print secrets.

Apply only these two Simon decisions from the voice call at 2026-11-13, and update the report.

## (1) DECIDED: desktop-to-bot transport is Cloudflare Tunnel

Remove the old Decision 15 entirely (network path from the Mac Mini to a bot: Gateway/Ingress with TLS, Tailscale, or port-forward). Those options are obsolete.

Replace it with a short DECIDED entry:

Desktop-to-bot transport: Cloudflare Tunnel (Simon, 2026-11-13).

Update references to Decision 15 (for example in spec.auth and exposure, and in open_decisions_extract.md / concepts_brief.md if present) so they point at this decided Cloudflare Tunnel transport instead of the old A/B/C options.

Do not invent tunnel details beyond what is already decided under spec.ingress.cloudflareTunnel (opt-in, tunnelId, credentials secretRef, API-key auth). If a passage still talks about Gateway/Ingress, Tailscale, or port-forward as the Mini-to-bot path, excise or retarget it to this decision. Kind smoke-test port-forward may remain only if it is clearly a local-dev test aid, not the product transport; if unsure, keep it and list "kept, needs confirmation".

## (2) DECIDED: bot-to-desktop API, if one is needed, will be designed in gRPC

Add a short DECIDED entry: the bot-to-desktop API, if one is needed, will be designed in gRPC (Simon, 2026-11-13).

Do not design the API. Do not add methods, proto files, auth schemes, or message layouts. Just record the decision.

If Decision 1, Decision 63, or other passages assumed a T3 server, an ACP gateway, or another bot-to-desktop protocol, do not invent replacements. Leave or add a short marker and note that any such API, if needed, will be gRPC. Point those passages at this decided entry.

## Report

Update excise_report_20261113.md (create it if missing) to include:

- where the two DECIDED entries were added (file and section/heading)
- which other decisions or passages they affect, especially Decision 1 and Decision 63
- confirmation that old Decision 15 was removed, not left as an open A/B/C choice

Keep the rest of the report from the first pass (what changed, line counts, unanswerable decisions, kept-unsure items, Decision 71 removal, session id). Refresh line counts if these inserts change them.

Edit design_draft.md, concepts_brief.md, and open_decisions_extract.md as needed for the two decisions. EXCISE/INSERT ONLY.
