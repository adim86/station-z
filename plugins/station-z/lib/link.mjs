// Finds the Station Z Project a repository belongs to: from its
// .station-z.json, or else from ~/.station-z/linked-repositories (kept by the
// Mac app), which names a repository by the remote it has on any git host.
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { gitEnv } from "./git.mjs"

// The same three forms as Code::Remote on the server (api/app/models/code/remote.rb).
const URL_FORM = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]+@)?([^/:@\s]+)(?::\d+)?\/(\S+)$/i
const SCP_FORM = /^(?:[^@/\s:]+@)?([^/:@\s]+):(?!\/\/)(\S+)$/
const BARE_FORM = /^([^/:@\s]+\.[^/:@\s]+)\/(\S+)$/
const URL_USERINFO = /^([a-z][a-z0-9+.-]*:\/\/)[^@/\s]+@/i

// A git remote, however it is written, as "host/path": the host lowercased,
// the path as written. "" when the text isn't a remote.
export function normalizeRemote(url) {
  const text = String(url ?? "").trim()
  const match = URL_FORM.exec(text) || SCP_FORM.exec(text) || BARE_FORM.exec(text)
  if (!match) return ""
  const path = match[2].replace(/^\//, "").replace(/\/+$/, "").replace(/\.git$/, "").replace(/\/+$/, "")
  return path ? `${match[1].toLowerCase()}/${path}` : ""
}

// A remote as written, less any user name and password in a URL (a CI job token).
export function withoutCredentials(url) {
  return String(url ?? "").replace(URL_USERINFO, "$1")
}

// "owner/name" from a GitHub remote over https or ssh, or null.
export function githubRepository(remote) {
  const match = String(remote ?? "")
    .trim()
    .match(/^(?:git@github\.com:|(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/)
  return match ? match[1] : null
}

// The Project the repository's .station-z.json names, or else the one a remote
// of it is linked to in ~/.station-z/linked-repositories, with the current
// branch, remoteName (the remote whose pushes count) and source ("file" or
// "linked"); null outside a linked repository.
export function repositoryLink(directory, home = process.env.STATION_Z_HOME || homedir()) {
  const root = git(directory, "rev-parse", "--show-toplevel")
  if (!root) return null
  const fromFile = fileLink(root)
  const named = fromFile ? { ...fromFile, source: "file" } : remoteLink(root, home)
  if (!named) return null
  // Empty on a detached HEAD, like a trunk branch: no Task to name.
  return { ...named, branch: git(root, "symbolic-ref", "--short", "-q", "HEAD") }
}

export function git(directory, ...args) {
  try {
    return execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
      env: gitEnv(),
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim()
  } catch {
    return ""
  }
}

function remoteNames(root) {
  return git(root, "remote").split("\n").map((name) => name.trim()).filter(Boolean)
}

function fileLink(root) {
  const file = join(root, ".station-z.json")
  if (!existsSync(file)) return null
  let config
  try {
    config = JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return null
  }
  const project = String(config?.project ?? "").trim().toUpperCase()
  if (!project) return null
  const names = remoteNames(root)
  const remoteName = names.includes("origin") ? "origin" : names.length === 1 ? names[0] : ""
  return { project, company: typeof config.company === "string" ? config.company.trim() : "", remoteName }
}

// Origin is tried first, then the other remotes in the order git lists them.
function remoteLink(root, home) {
  const file = join(home, ".station-z", "linked-repositories")
  if (!existsSync(file)) return null
  const lines = readFileSync(file, "utf8").split("\n").map((line) => line.split("\t"))
  const names = remoteNames(root)
  const ordered = [...names.filter((name) => name === "origin"), ...names.filter((name) => name !== "origin")]
  for (const remoteName of ordered) {
    const remote = normalizeRemote(git(root, "remote", "get-url", remoteName)).toLowerCase()
    if (!remote) continue
    let found = null
    for (const [name, key, company] of lines) {
      const field = (name ?? "").toLowerCase()
      if (field && key && (field === remote || `github.com/${field}` === remote)) {
        found = { project: key.trim().toUpperCase(), company: (company ?? "").trim(), remoteName, source: "linked" }
      }
    }
    if (found) return found
  }
  return null
}
