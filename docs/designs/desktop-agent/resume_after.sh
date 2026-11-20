#!/bin/bash
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
cd /Users/edge/t3code/docs/designs/desktop-agent
SID=$(cat .egm_session_id)
while pgrep -f "session-id $SID" >/dev/null; do sleep 10; done
echo "first run done $(date)" > resume_status.txt
claude -p --model claude-fable-5-2 --effort medium --resume $SID --permission-mode acceptEdits \
 --allowedTools "Read Write Edit Glob Grep Task Agent WebSearch WebFetch Skill TodoWrite Bash(ls:*) Bash(cat:*) Bash(find:*) Bash(grep:*) Bash(git status:*) Bash(git log:*) Bash(wc:*) Bash(head:*)" \
 --output-format json "$(cat resume_prompt.txt)" > resume_run.json 2> resume_run.err < /dev/null
echo "resume done $(date) exit $?" >> resume_status.txt
