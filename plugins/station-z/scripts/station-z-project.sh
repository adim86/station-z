# Sourced by the hooks. station_z_project ROOT sets STATION_Z_PROJECT and
# STATION_Z_COMPANY for the repository at ROOT: from its .station-z.json, or
# else from ~/.station-z/linked-repositories (owner/name, tab, key, tab,
# company), which the Station Z Mac app keeps when someone links a folder.
# Returns 1 when the repository belongs to no Project.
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
    local remote repository
    remote=$(git -C "$1" remote get-url origin 2>/dev/null) || return 1
    # git@github.com:owner/name.git, https://github.com/owner/name(.git), ssh://git@github.com/owner/name.git
    repository=$(printf '%s' "$remote" | sed -nE 's#^(git@github\.com:|(https?|ssh|git)://([^@/]+@)?github\.com/)([^/]+/[^/]+)$#\4#p' | sed -E 's#(\.git)?/?$##')
    [ -n "$repository" ] || return 1
    local line
    line=$(awk -F '\t' -v want="$(printf '%s' "$repository" | tr '[:upper:]' '[:lower:]')" \
      'tolower($1) == want { found = $0 } END { if (found != "") print found }' "$linked")
    [ -n "$line" ] || return 1
    STATION_Z_PROJECT=$(printf '%s' "$line" | cut -f 2 | tr '[:lower:]' '[:upper:]')
    STATION_Z_COMPANY=$(printf '%s' "$line" | cut -f 3)
  fi
  [ -n "$STATION_Z_PROJECT" ]
}
