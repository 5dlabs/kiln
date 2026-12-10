# Ankra CI (Dagger on `entire-agents-ci`)

Pull request and `main` checks run through `.ankra/pipeline.yaml` (pipeline `kilne-ci`): it checks out the
repo on the Ankra `entire-agents-ci` cluster and runs `dagger call lint`, `dagger call build` and
`dagger call test`. The Dagger functions live in `.dagger/modules/t3code-ci/main.dang`.

## GitHub-native Actions that no longer run on PRs

The `pull_request` / `push` triggers were replaced with `workflow_dispatch` (original triggers are kept as
comments at the top of each file) in:

| Workflow | Was | Now |
| --- | --- | --- |
| `ci.yml` | `pull_request`, `push: main` | `workflow_dispatch` |
| `agent-context-budget.yml` | `pull_request` | `workflow_dispatch` |
| `mobile-fingerprint-check.yml` | `pull_request` | `workflow_dispatch` |

Consequences:

- `thread-transfer-report.yml` fires on `workflow_run` of `CI`, so it stops firing with it.
- `AgentContextBudget.test.ts` still runs inside `dagger call test`; the `agent-context-increase` label override
  and the advisory mobile fingerprint label (`mobile-fingerprint-label.yml`) are not replicated by Dagger.

Not changed: release, deploy, publish and scheduled workflows; label-gated preview builds
(`web-preview`, `relay-preview`, `mobile-eas-preview*`, `desktop-macos-preview*`); and PR housekeeping
(`pr-size`, `pr-vouch`, `pr-limits`). These still run on GitHub Actions when their triggers fire.

## Prerequisites (manual, not done by this change)

- The Ankra GitHub App must be authorized on the `5dlabs` org/repo so Ankra receives PR events and reports checks.
- Repo/org Actions settings (including the account billing state) are untouched.

## kilne.ai deploy

Pushes to `main` (and manual runs on `main`) run the `deploy-marketing` stage, which calls `dagger call deploy-marketing` against the in-cluster Dagger engine (`tcp://dagger-engine.ci-dagger.svc.cluster.local:1234`) to run `wrangler deploy` on `apps/marketing/coming-soon` against the `kilne-marketing` Cloudflare Worker.

Prerequisites:

- Org secret variable `CLOUDFLARE_API_TOKEN` (Cloudflare API token with **Edit Cloudflare Workers** permissions).
- The Dagger engine Service IP (`fd42:96::b588/128`) allowlisted in `ci_egress_allowed_cidrs`.
- Approval of the protected `secrets` section once `.ankra/pipeline.yaml` is on `main`.
- The stage installs the exact Dagger CLI version (`1.0.0-beta.21`) matching the in-cluster `dagger-engine` deployment.

## Revert

Restore the commented `on:` block at the top of each workflow listed above.
