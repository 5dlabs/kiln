#!/bin/bash
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
DIR=/Users/edge/t3code/docs/designs/desktop-agent
cd "$DIR"
PID=$(cat .egm_hermes.pid)
while kill -0 "$PID" 2>/dev/null; do sleep 10; done
echo "first run done $(date)" > resume_status.txt
hermes --resume latest --in "$DIR" -z "$(cat resume_prompt.txt)" --reasoning medium --usage-file resume_usage.json \
  > resume_run.out 2> resume_run.err < /dev/null
echo "resume done $(date) exit $?" >> resume_status.txt
