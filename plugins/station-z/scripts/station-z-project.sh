# Sourced by the hooks. station_z_project ROOT sets STATION_Z_PROJECT and
# STATION_Z_COMPANY for the repository at ROOT: from its .station-z.json, or
# else from ~/.station-z/linked-repositories (host/path or GitHub owner/name,
# tab, key, tab, company), which the Station Z Mac app keeps when someone links
# a folder. A line matches when it names any remote of the repository, on any
# git host; origin is tried first. Returns 1 when the repository belongs to no
# Project.

# station_z_normalize_remote URL prints "host/path" for a git remote however it
# is written (https://, ssh://, git@host:path, or already reduced), the same way
# Code::Remote does on the server: host lowercased, path as written. Prints
# nothing when the text is not a remote.
station_z_normalize_remote() {
  local text parts
  text=$(printf '%s' "$1" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')
  case "$text" in
    *[[:space:]]*) return 0 ;;
  esac
  parts=$(printf '%s\n' "$text" | sed -nE 's#^[A-Za-z][A-Za-z0-9+.-]*://([^@/[:space:]]+@)?([^/:@[:space:]]+)(:[0-9]+)?/(.+)$#\2\t\4#p')
  if [ -z "$parts" ]; then
    parts=$(printf '%s\n' "$text" | sed -nE 's#^([^@/:[:space:]]+@)?([^/:@[:space:]]+):(.+)$#\2\t\3#p' | awk -F '\t' 'substr($2, 1, 2) != "//"')
  fi
  if [ -z "$parts" ]; then
    parts=$(printf '%s\n' "$text" | sed -nE 's#^([^/:@[:space:]]+\.[^/:@[:space:]]+)/(.+)$#\1\t\2#p')
  fi
  [ -n "$parts" ] || return 0
  local host path
  host=$(printf '%s' "$parts" | cut -f 1 | tr '[:upper:]' '[:lower:]')
  path=$(printf '%s' "$parts" | cut -f 2- | sed -E 's#^/##; s#/+$##; s#\.git$##; s#/+$##')
  [ -n "$path" ] || return 0
  printf '%s/%s\n' "$host" "$path"
}

station_z_project() {
  STATION_Z_PROJECT=""
  STATION_Z_COMPANY=""
  local config="$1/.station-z.json"
  if [ -f "$config" ]; then
    STATION_Z_PROJECT=$(sed -n 's/.*"project"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$config" | head -n 1 | tr '[:lower:]' '[:upper:]')
    STATION_Z_COMPANY=$(sed -n 's/.*"company"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$config" | head -n 1)
  else
    local linked="${STATION_Z_HOME:-$HOME}/.station-z/linked-repositories"
    [ -f "$linked" ] || return 1
    local names name remote line
    names=$(git -C "$1" remote 2>/dev/null) || return 1
    # origin first, then the other remotes in the order git lists them.
    for name in $(printf '%s\n' "$names" | grep -x origin; printf '%s\n' "$names" | grep -vx origin); do
      remote=$(station_z_normalize_remote "$(git -C "$1" remote get-url "$name" 2>/dev/null)" | tr '[:upper:]' '[:lower:]')
      [ -n "$remote" ] || continue
      line=$(awk -F '\t' -v want="$remote" \
        'tolower($1) == want || "github.com/" tolower($1) == want { found = $0 } END { if (found != "") print found }' "$linked")
      [ -n "$line" ] || continue
      STATION_Z_PROJECT=$(printf '%s' "$line" | cut -f 2 | tr '[:lower:]' '[:upper:]')
      STATION_Z_COMPANY=$(printf '%s' "$line" | cut -f 3)
      break
    done
  fi
  [ -n "$STATION_Z_PROJECT" ]
}
