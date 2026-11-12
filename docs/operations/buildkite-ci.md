# Buildkite CI

A fork hosted on Entire has no GitHub Actions. `.buildkite/pipeline.yml` runs the jobs of
`.github/workflows/ci.yml` on Buildkite instead, triggered by Entire's Buildkite plugin. The
GitHub workflows stay in the tree unchanged, so changes pulled from upstream keep applying.

## How it runs

- Each job is a Dagger function in `.dagger/modules/t3code-ci/main.dang`, which runs the script
  of the same name in `ci/buildkite/steps/`. An agent needs the Dagger CLI and an engine, not
  Node, Rust or Docker.
- Linux jobs target the `kubernetes` queue. Change `x-linux` in the pipeline for another queue.
- The last step, `check`, runs `ci/buildkite/gate.sh`. It passes only if every job passed, or
  did not run and `.github/scripts/ci-changes.cjs` says the change cannot affect it. A build
  with a failed, cancelled, errored or missing job cannot pass it. `bash
  ci/buildkite/gate.test.sh` tests those rules.
- Entire reports a Buildkite build as one check named `organization/pipeline`, without steps.
  Require that name under the repository's **Settings → Gates**. The build fails when any step
  fails, so the check does too.
- No step takes a secret, publishes, releases or deploys.

## Set up

1. Install Entire's Buildkite plugin on the Entire project and confirm the connection under
   Buildkite's **Settings → Repository Providers**.
2. Create the pipeline from the Entire connection (pick the repository; do not type its URL),
   with the step `buildkite-agent pipeline upload`.
3. In the pipeline's **Settings → Entire**, enable **Build branches**.
4. In the pipeline's settings, turn on cancelling of running builds on the same branch, so a
   newer push supersedes an older build of a trail.
5. For the macOS lint, set `T3CODE_MACOS_QUEUE` on the pipeline to the queue of a macOS agent
   with Homebrew and Vite+.

## What differs from GitHub

- **Every job runs on every build.** GitHub skips jobs a pull request cannot affect; here change
  detection only decides whether an unrun job is acceptable. This is slower and never skips
  coverage.
- **The macOS lint needs a macOS agent.** Without `T3CODE_MACOS_QUEUE` it does not run, and
  `check` fails any build whose change touches native mobile sources.
- **The task cache is not used.** Upstream's `T3_TASK_CACHE_READ_TOKEN` belongs to upstream.
  Server tests run uncached, as they do for a fork's pull request.
- **Artifacts from a failed job are lost.** A Dagger function returns its artifacts only when it
  succeeds, so the desktop launch check's screenshots are kept for passing runs only.
- **The thread transfer report is a build annotation and artifact**, not a pull request comment.

## Workflow inventory

| Workflow                                                                                                       | Here                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`                                                                                                       | Ported: lint, build, test, test web (2 shards), test server (8 shards), rust, release smoke, `check`. macOS lint needs a macOS agent. |
| `agent-context-budget.yml`                                                                                     | Not ported. Compares context size with `main` and comments on the pull request.                                                       |
| `mobile-fingerprint-check.yml`, `mobile-fingerprint-label.yml`                                                 | Not ported. Labels a GitHub pull request when the native fingerprint changes.                                                         |
| `windows-tests.yml`                                                                                            | Not ported. Manual upstream too; needs a Windows agent.                                                                               |
| `thread-transfer-report.yml`                                                                                   | Replaced by the annotation and artifact on the server test shard.                                                                     |
| `mobile-dev-client.yml`, `mobile-showcase-screenshots.yml`                                                     | Not ported. Need macOS agents and upstream's native client cache.                                                                     |
| `desktop-macos-preview.yml`, `desktop-macos-preview-publish.yml`                                               | Not ported. Sign and notarize with upstream's Apple credentials.                                                                      |
| `mobile-eas-preview.yml`, `mobile-eas-preview-fork.yml`, `mobile-eas-production.yml`, `mobile-android-apk.yml` | Not ported. Publish to upstream's Expo and Google Play accounts.                                                                      |
| `web-preview.yml`, `relay-preview.yml`, `relay-preview-cleanup.yml`, `deploy-relay.yml`                        | Not ported. Deploy to upstream's Vercel, Cloudflare and PlanetScale. A fork needs its own destinations.                               |
| `release.yml`, `release-desktop.yml`, `publish-aur.yml`                                                        | Not ported. Sign and publish upstream's releases.                                                                                     |
| `issue-labels.yml`, `pr-limits.yml`, `pr-size.yml`, `pr-vouch.yml`, `stale-needs-more-info.yml`                | Not ported. GitHub issue and pull request governance, with no Entire equivalent.                                                      |

Nothing listed as not ported runs anywhere for the fork. Porting a publishing or deployment
workflow needs its own destination and credentials first; upstream's must not be reused.
