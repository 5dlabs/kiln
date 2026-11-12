#!/usr/bin/env bash
# Tests for gate.sh. Run: bash ci/buildkite/gate.test.sh
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failures=0

all_passed="lint passed
build passed
test passed
test-web passed
test-server passed
rust passed
release-smoke passed
mobile-native-lint passed"

# expect <pass|fail> <name> <outcomes> <needed> <with-measurements: yes|no>
expect() {
  local want="$1" name="$2"
  mkdir -p "$tmp/artifacts"
  rm -f "$tmp/artifacts/thread-transfer-result.json"
  test "$5" = yes && echo '{}' > "$tmp/artifacts/thread-transfer-result.json"
  printf '%s\n' "$3" > "$tmp/outcomes"
  printf '%s\n' "$4" > "$tmp/needed"
  if bash "$here/gate.sh" "$tmp/outcomes" "$tmp/needed" "$tmp/artifacts" > "$tmp/log" 2>&1; then
    got=pass
  else
    got=fail
  fi
  if test "$got" = "$want"; then
    echo "ok   $name"
  else
    echo "FAIL $name: wanted $want, got $got"
    sed 's/^/     /' "$tmp/log"
    failures=1
  fi
}

replace() { printf '%s\n' "$all_passed" | sed "s/^$1 .*/$1 $2/"; }

expect pass "every job passed" "$all_passed" "" yes
expect fail "a hard failure" "$(replace test hard_failed)" "" yes
expect fail "a soft failure is not a pass" "$(replace rust soft_failed)" "" yes
expect fail "an errored job" "$(replace build errored)" "" yes
expect fail "a cancelled job reports neutral" "$(replace test-web neutral)" "" yes
expect fail "a missing result" "$(printf '%s\n' "$all_passed" | grep -v '^rust ')" "" yes
expect fail "an unrun job the change needs" "$(replace mobile-native-lint not-run)" "mobile_native=true" yes
expect fail "an unrun job when detection said nothing" "$(replace mobile-native-lint not-run)" "" yes
expect pass "an unrun job the change cannot affect" "$(replace mobile-native-lint not-run)" "mobile_native=false" yes
expect fail "build excused by only one of its gates" "$(replace build not-run)" "build=false
typecheck=true
desktop_launch=false" yes
expect pass "build excused by all of its gates" "$(replace build not-run)" "build=false
typecheck=false
desktop_launch=false" yes
expect fail "lint is never excused" "$(replace lint not-run)" "lint=false" yes
expect fail "server tests passed without measurements" "$all_passed" "" no
expect pass "server tests not needed, so no measurements" "$(replace test-server not-run)" "test_server=false" no

exit "$failures"
