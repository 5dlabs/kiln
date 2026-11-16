## Technical Plan (Architecture)

The plan has five parts, in this order:

1.  **Operator architecture**: what runs in the cluster, what the operator creates for one `Agent`, how egress, secrets, the MCP gateway, budgets and approvals are enforced.
    This part also covers inbound webhooks, the Cloudflare Tunnel, and the Prime Agent webhook gap (future implementation).
2.  **The `Agent` CRD**: the previously decided fields, the twenty-one decided field groups from section 6a of the brief, the common-pattern additions, and the status contract.
3.  **`ProviderProfile`, `PlatformProfile` and API conventions**: the two supporting resources, the capability checks, versioning and admission, and Kind as a supported local and dev cluster type.
4.  **Desktop shell**: engines, the connection from the desktop app to a bot, the cluster bots view, voice, the affectUI component mapping, the connector screens and the UI mockups.
5.  **Smoke test**: pass criteria, pre-flight checks, images, internal distribution and deployment.

**How open decisions are handled in this draft.** This draft was produced in one non-interactive pass, so no architecture choice was put to Simon. Where a choice has more than one defensible answer, the text contains a block titled "Decision N: … (OPEN)" with up to three options, each with its mechanism, its trade-offs and the conditions under which it fails. No option is ranked or recommended.

A file-by-file implementation plan cannot be written against three architectures at once. Each decision block therefore names a **drafting baseline**: the one option the file list is written against. A drafting baseline is not a decision and not a recommendation. Each block states what changes in the file list if Simon chooses a different option. The complete list of decisions is in "Open Decision Points for Simon" at the end.
