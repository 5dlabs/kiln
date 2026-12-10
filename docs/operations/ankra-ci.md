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

## Revert

Restore the commented `on:` block at the top of each workflow listed above.
