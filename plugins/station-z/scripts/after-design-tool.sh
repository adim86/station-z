#!/usr/bin/env bash
# After an agent first writes in a design app (Paper, Figma, Claude Design) in a
# Station Z repository, reminds it to record the design on a card, unless
# start_work already did. Also notes, silently, when start_work took design in
# an app (design-started, holding the app's name) and when finish_work handed
# it off (design-handed-off), so design-reminder.sh reminds only about design
# that was started and not yet handed off. Markers live in
# ${TMPDIR:-/tmp}/station-z/<session_id>/.
set -u

input=$(cat)

root=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || exit 0
. "$(dirname "$0")/station-z-project.sh"
station_z_project "$root" || exit 0

session=$(printf '%s' "$input" | sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9._-]*\)".*/\1/p' | head -n 1)
[ -n "$session" ] || exit 0
tool=$(printf '%s' "$input" | sed -n 's/.*"tool_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
dir="${TMPDIR:-/tmp}/station-z/$session"

# The first "app" value in the payload: tool_input comes before tool_response.
app_named=$(printf '%s' "$input" | grep -Eo '"app"[[:space:]]*:[[:space:]]*"[^"]*"' | head -n 1 | sed 's/.*:[[:space:]]*"\(.*\)"$/\1/')

# The marker slug for an app name: "Claude Design" and "claude_design" are one.
slug_for() {
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9')" in
    paper) echo paper ;;
    figma) echo figma ;;
    claudedesign) echo claude-design ;;
  esac
}

case "$tool" in
  mcp__*station-z*__start_work)
    [ -n "$app_named" ] || exit 0
    # Only a start Station Z took: it then says when to hand the design off. A
    # switched-off app, or a refused start, leaves nothing to hand off.
    printf '%s' "$input" | grep -q "When the design is ready for a person" || exit 0
    mkdir -p "$dir" || exit 0
    # A new start is a new stretch of design, with its own hand-off and reminder.
    rm -f "$dir/design-handed-off" "$dir/design-reminded"
    printf '%s' "$app_named" > "$dir/design-started"
    # Already on a card: no need to be asked to record design in this app.
    slug=$(slug_for "$app_named")
    [ -n "$slug" ] && : > "$dir/design-$slug"
    exit 0
    ;;
  mcp__*station-z*__finish_work)
    printf '%s' "$input" | grep -Eq '"app"[[:space:]]*:' || exit 0
    # Only a hand-off Station Z took, not one it refused.
    printf '%s' "$input" | grep -q "to look at the design" || exit 0
    mkdir -p "$dir" && : > "$dir/design-handed-off"
    exit 0
    ;;
  # Figma's tools that write code, not a design. Skipped here rather than in the
  # hook's matcher, because Codex's regex engine has no look-ahead.
  *__create_design_system_rules|*__add_code_connect_map)
    exit 0
    ;;
esac

lower=$(printf '%s' "$tool" | tr '[:upper:]' '[:lower:]')
case "$lower" in
  *paper*) app="Paper"; slug="paper" ;;
  *figma*) app="Figma"; slug="figma" ;;
  *claude-design*|*claude_design*|*claudedesign*) app="Claude Design"; slug="claude-design" ;;
  *) exit 0 ;;
esac

[ -e "$dir/design-$slug" ] && exit 0
mkdir -p "$dir" && : > "$dir/design-$slug" || exit 0

cat <<JSON
{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"Station Z: you're designing in $app. If this design is for a card, call start_work with that card and app \"$app\". If none fits, ask the person whether to track it. Skip this if you already did."}}
JSON
