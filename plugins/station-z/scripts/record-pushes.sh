#!/usr/bin/env bash
# Claude Code and Codex hook: before and after a shell command that mentions
# git push, and after the record_commits tool, hands the input to
# record-pushes.mjs, which asks the agent to record what was pushed where no
# Station Z git hook does. Silent and exit 0 on anything: no node, bad input,
# nothing to say.
input=$(cat)
printf '%s' "$input" | grep -Eq 'push|record_commits' || exit 0
command -v node >/dev/null 2>&1 || exit 0
printf '%s' "$input" | node "$(dirname "$0")/record-pushes.mjs" 2>/dev/null
exit 0
