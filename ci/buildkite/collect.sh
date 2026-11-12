#!/usr/bin/env bash
# Gathers what gate.sh judges: each step's outcome, which jobs the change needed, and the
# thread transfer measurements. Runs on the agent, after every other step has finished.
set -uo pipefail
work="$(mktemp -d)"
paths=.buildkite-changed-paths

for step in lint build test test-web test-server rust release-smoke mobile-native-lint; do
  # A step the build did not include (the macOS lint without a macOS queue) has no outcome.
  outcome="$(buildkite-agent step get outcome --step "$step" 2>/dev/null)" || outcome=""
  echo "$step ${outcome:-not-run}" >> "$work/outcomes"
done

# The default branch requires every job, as GitHub's push runs do. A trail's branch is
# compared with where it left the default branch. Without a complete path list, ci-changes
# answers that every job is needed.
default="${BUILDKITE_PIPELINE_DEFAULT_BRANCH:-main}"
if test "${BUILDKITE_BRANCH:-$default}" != "$default" &&
  git fetch --quiet --no-tags origin "$default" &&
  base="$(git merge-base FETCH_HEAD HEAD)" &&
  git diff --name-only --no-renames "$base" HEAD > "$work/paths"; then
  cp "$work/paths" "$paths"
fi
dagger call ci-changes > "$work/needed" || : > "$work/needed"

mkdir -p "$work/artifacts"
buildkite-agent artifact download "artifacts/transfer/thread-transfer-result.json" "$work/artifacts/" 2> /dev/null || true

echo "--- Jobs this change needed"
cat "$work/needed"
echo "+++ Results"
bash ci/buildkite/gate.sh "$work/outcomes" "$work/needed" "$work/artifacts/artifacts/transfer"
