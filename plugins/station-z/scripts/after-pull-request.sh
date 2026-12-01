#!/usr/bin/env bash
# After a pull request is opened (with gh or a GitHub MCP tool) in a Station Z
# repository, reminds the agent to hand off the work with the pull request link.
set -u

input=$(cat)

# Claude Code sets CLAUDE_PROJECT_DIR; Codex runs hooks in the session folder.
root=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || exit 0
. "$(dirname "$0")/station-z-project.sh"
station_z_project "$root" || exit 0

# For Bash, only `gh pr create` counts; other tools reach here only when their
# name ends in create_pull_request.
if printf '%s' "$input" | grep -Eq '"tool_name"[[:space:]]*:[[:space:]]*"Bash"'; then
  printf '%s' "$input" | grep -q 'gh pr create' || exit 0
fi

url=$(printf '%s' "$input" | grep -oE 'https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/pull/[0-9]+' | head -n 1)
[ -n "$url" ] || exit 0

cat <<JSON
{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"Station Z: pull request $url is open. Call the Station Z finish_work tool now for this work's Task, with pull_request_url \"$url\", the branch, a one or two sentence summary of what changed and anything left open. Skip this if you already handed it off."}}
JSON
