#!/bin/bash
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
cd /Users/edge/t3code/docs/designs/desktop-agent
SID=$(uuidgen | tr A-Z a-z); echo $SID > .egm_session_id
nohup claude -p --model claude-fable-5-2 --effort medium --session-id $SID --permission-mode acceptEdits \
 --allowedTools "Read Write Edit Glob Grep Task Agent WebSearch WebFetch Skill TodoWrite Bash(ls:*) Bash(cat:*) Bash(find:*) Bash(grep:*) Bash(git status:*) Bash(git log:*) Bash(wc:*) Bash(head:*)" \
 --output-format json "$(cat draft_prompt.txt)" > draft_run.json 2> draft_run.err < /dev/null &
echo started $SID pid $!
