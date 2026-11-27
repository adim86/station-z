#!/usr/bin/env bash
# Tells the agent (Claude Code or Codex) which Station Z Project this repository belongs to, and which
# Task the current branch is linked to, so the board follows the work.
# Silent in repositories without a .station-z.json file.
set -u

root=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || exit 0
config="$root/.station-z.json"
[ -f "$config" ] || exit 0

field() {
  sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$config" | head -n 1
}

project=$(field project | tr '[:lower:]' '[:upper:]')
company=$(field company)
[ -n "$project" ] || exit 0

echo "Station Z: this repository belongs to Station Z Project $project${company:+ in the company \"$company\" (pass company \"$company\" to every Station Z tool)}."
echo "Keep its board in step with your work by following the station-z:track-work skill: call the Station Z start_work tool before you change code, and finish_work when the pull request is open. Do not call them for questions, reviews or planning that change no code."

branch=$(git -C "$root" rev-parse --abbrev-ref HEAD 2>/dev/null)
case "$branch" in ""|HEAD|main|master|develop|trunk) exit 0 ;; esac

# A branch such as sz-57-tidy-logger, or feature/sz-57-tidy-logger, names its Task.
leaf=$(printf '%s' "${branch##*/}" | tr '[:upper:]' '[:lower:]')
prefix=$(printf '%s' "$project" | tr '[:upper:]' '[:lower:]')
number=""
pattern="^${prefix}-([0-9]+)([-_.]|$)"
if [[ $leaf =~ $pattern ]]; then
  number=${BASH_REMATCH[1]}
fi
if [ -n "$number" ]; then
  echo "The current branch $branch is linked to Task $project-$number. When you start changing code, call start_work with task \"$project-$number\" and branch \"$branch\"."
else
  echo "The current branch is $branch. Pass it as branch to start_work, so Station Z links it to the Task."
fi
