#!/usr/bin/env bash
# The GitHub `Check` job: one required result for the build. It passes only when every job
# passed, or was not run because the change could not affect it.
#
#   gate.sh <outcomes> <needed> <artifacts-dir>
#
# <outcomes>: one `<step-key> <outcome>` per line, as `buildkite-agent step get outcome` reports
#   it (passed, soft_failed, hard_failed, errored, neutral), or `not-run` for a step the build
#   did not include.
# <needed>: the `key=true|false` lines of .github/scripts/ci-changes.cjs. A key that is missing
#   counts as needed, so a failed detection runs and requires everything.
set -euo pipefail
outcomes="${1:?outcomes file}"
needed="${2:?ci-changes output file}"
artifacts="${3:?artifacts directory}"

# Which ci-changes gates each step stands for; all of them must be false to excuse the step.
gates_for() {
  case "$1" in
    build) echo "build typecheck desktop_launch" ;;
    test-web) echo "test_web" ;;
    test-server) echo "test_server" ;;
    release-smoke) echo "release_smoke" ;;
    mobile-native-lint) echo "mobile_native" ;;
    lint) echo "" ;; # Never skipped.
    *) echo "$1" ;;
  esac
}

is_needed() {
  local gate
  for gate in $(gates_for "$1"); do
    grep -qx "${gate}=false" "$needed" || return 0
  done
  # A step with no gates is always needed.
  test -z "$(gates_for "$1")"
}

failed=0
seen=""
while read -r step outcome; do
  test -n "$step" || continue
  seen="$seen $step"
  if test "$outcome" = passed; then
    echo "ok       $step"
  elif test "$outcome" = not-run && ! is_needed "$step"; then
    echo "skipped  $step (the change cannot affect it)"
  else
    echo "FAILED   $step: $outcome"
    failed=1
  fi
done < "$outcomes"

for step in lint build test test-web test-server rust release-smoke mobile-native-lint; do
  case " $seen " in
    *" $step "*) ;;
    *)
      echo "FAILED   $step: no result was collected"
      failed=1
      ;;
  esac
done

# The thread transfer report is read after CI, so a run whose server tests passed must have
# produced the measurements.
if grep -qx "test-server passed" "$outcomes" && ! test -s "$artifacts/thread-transfer-result.json"; then
  echo "FAILED   test-server passed without thread transfer measurements"
  failed=1
fi

exit "$failed"
