#!/usr/bin/env bash
# Exercises release-only workflow validation scripts without running a real release.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

node scripts/release-smoke.ts
