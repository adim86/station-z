#!/usr/bin/env bash
# When the person writes again after an agent started design with start_work
# and an app in a Station Z repository, without handing the design off,
# reminds the agent once to call finish_work when the design is ready. Runs as
# the next prompt arrives rather than when the agent stops, so it never
# interrupts a turn that ended to wait for the person. Sketches never started
# that way are left alone. Reads the markers after-design-tool.sh leaves in
# ${TMPDIR:-/tmp}/station-z/<session_id>/.
set -u

input=$(cat)

root=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || exit 0
. "$(dirname "$0")/station-z-project.sh"
station_z_project "$root" || exit 0

session=$(printf '%s' "$input" | sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9._-]*\)".*/\1/p' | head -n 1)
[ -n "$session" ] || exit 0
dir="${TMPDIR:-/tmp}/station-z/$session"
[ -e "$dir/design-started" ] || exit 0
[ -e "$dir/design-handed-off" ] && exit 0
[ -e "$dir/design-reminded" ] && exit 0

# The app as start_work named it, kept to what is safe inside JSON.
app=$(tr -cd 'A-Za-z0-9 ._-' < "$dir/design-started" | cut -c1-60)
[ -n "$app" ] || app="the app"

: > "$dir/design-reminded" || exit 0
cat <<JSON
{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"Station Z: when the design is ready for a person, call finish_work with app \"$app\", a summary and a link to the design."}}
JSON
