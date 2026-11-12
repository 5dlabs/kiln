#!/usr/bin/env bash
# The GitHub `test` job: workflow script tests, then every package but mobile and web.
set -euo pipefail

vp run --filter @t3tools/desktop ensure:electron
python3 -B .github/scripts/stage-preview-bundle.test.py
node --test .github/scripts/check-nightly-release.test.cjs \
  .github/scripts/vercel-deployment-output.test.cjs \
  .github/scripts/mobile-preview-comment.test.cjs \
  .github/scripts/test-delta.test.cjs

# The trace writer can crash on surrogate pairs in test output.
vp run --parallel --concurrency-limit 4 \
  --filter '!t3' --filter '!@t3tools/monorepo' --filter '!@t3tools/web' test 2>&1 | python3 -u -c '
import sys
for line in sys.stdin:
    sys.stdout.write(line.encode("ascii", "backslashreplace").decode("ascii"))
'
