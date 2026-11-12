#!/usr/bin/env bash
# The GitHub `lint` job (.github/workflows/ci.yml), step for step.
set -euo pipefail

files="$(git ls-files .github/pr-assets)"
if test -n "$files"; then
  printf 'PR evidence must be uploaded to the review, not committed:\n%s\n' "$files" >&2
  exit 1
fi

vp run --filter @t3tools/desktop ensure:electron
vp run knip:check
vp run --filter @t3tools/source-control-github generate --check
vp run --filter t3 generate --check
vp check
