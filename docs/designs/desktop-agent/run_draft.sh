#!/bin/bash
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
DIR=/Users/edge/t3code/docs/designs/desktop-agent
cd "$DIR"
# One-shot Hermes Agent. Model/provider come from ~/.hermes/config.yaml
# (do not override). Approvals are auto-bypassed in -z mode.
# Resume uses --resume latest --in DIR rather than a pre-assigned session id.
nohup hermes -z "$(cat draft_prompt.txt)" --in "$DIR" --reasoning medium --usage-file draft_usage.json \
  > draft_run.out 2> draft_run.err < /dev/null &
echo $! > .egm_hermes.pid
echo started pid $!
