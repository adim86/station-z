// Station Z for OpenCode (the V2 plugin API, OpenCode 2.x). Does in OpenCode
// what the plugin's hooks do in Claude Code and Codex: tells the agent which
// Station Z Project and Task the work belongs to, and to hand off when a pull
// request opens. It also connects the Station Z MCP server, naming the plugin
// release so the Mac app can tell the plugin is there, and registers the
// plugin's skills. Silent in repositories linked to no Project.
import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
export const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version
export const HEADER = "X-Station-Z-Plugin"
export const SERVER = "station-z"
const DEFAULT_ADDRESS = "https://api.stationz.app"
const TRUNK = new Set(["", "HEAD", "main", "master", "develop", "trunk"])
const PULL_REQUEST = /https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pull\/[0-9]+/
// How long a read of the repository's link and branch is reused, so the agent
// sees a branch switch soon without running git on every model request.
const LINK_TTL_MS = 5000

export default {
  id: "station-z",
  async setup(ctx) {
    const address = String(ctx.options?.server_url || DEFAULT_ADDRESS).trim().replace(/\/+$/, "")
    await ctx.mcp.transform((editor) => connect(editor, address))
    await ctx.skill.transform((editor) => {
      for (const skill of skills()) if (!editor.get(skill.id)) editor.add(skill)
    })

    const link = cached(() => repositoryLink(ctx.location.directory), LINK_TTL_MS)
    // Pull requests opened in a session and not yet handed off, by session.
    const unhanded = new Map()

    await ctx.session.hook("context", (event) => {
      try {
        const repository = link()
        if (!repository) return
        event.system.push({ type: "text", text: sessionNote(repository) })
        const url = unhanded.get(event.sessionID)
        if (url) event.system.push({ type: "text", text: handOffNote(url) })
      } catch {
        // Station Z bookkeeping never blocks the work.
      }
    })

    await ctx.tool.hook("execute.after", (event) => {
      try {
        if (!link()) return
        if (handedOff(event)) unhanded.delete(event.sessionID)
        const url = openedPullRequest(event)
        if (url) unhanded.set(event.sessionID, url)
      } catch {
        // As above.
      }
    })
  },
}

// Adds the Station Z server, or names the plugin release on a station-z
// server the person configured themselves, which takes the place of the
// plugin's (for example one at another address).
export function connect(editor, address) {
  const own = editor.get(SERVER)
  if (!own) {
    editor.set(SERVER, { type: "remote", url: `${address}/mcp`, headers: { [HEADER]: VERSION } })
  } else if (own.type === "remote") {
    editor.update(SERVER, (config) => {
      config.headers = { ...config.headers, [HEADER]: VERSION }
    })
  }
}

// The Project the repository's .station-z.json names, or else the one its
// GitHub remote is linked to in ~/.station-z/linked-repositories (kept by the
// Mac app), with the current branch; null outside a linked repository.
export function repositoryLink(directory, home = process.env.STATION_Z_HOME || homedir()) {
  const root = git(directory, "rev-parse", "--show-toplevel")
  if (!root) return null
  const named = fileLink(root) ?? remoteLink(root, home)
  if (!named) return null
  // Empty on a detached HEAD, like a trunk branch: no Task to name.
  return { ...named, branch: git(root, "symbolic-ref", "--short", "-q", "HEAD") }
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
  return { project, company: typeof config.company === "string" ? config.company.trim() : "" }
}

// "owner/name" from a GitHub remote over https or ssh, or null.
export function githubRepository(remote) {
  const match = String(remote ?? "")
    .trim()
    .match(/^(?:git@github\.com:|(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/)
  return match ? match[1] : null
}

function remoteLink(root, home) {
  const file = join(home, ".station-z", "linked-repositories")
  if (!existsSync(file)) return null
  const repository = githubRepository(git(root, "remote", "get-url", "origin"))
  if (!repository) return null
  let found = null
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const [name, key, company] = line.split("\t")
    if (name && key && name.toLowerCase() === repository.toLowerCase()) {
      found = { project: key.trim().toUpperCase(), company: (company ?? "").trim() }
    }
  }
  return found
}

// The same note the session start hook gives Claude Code and Codex.
export function sessionNote({ project, company, branch }) {
  const lines = [
    `Station Z: this repository belongs to Station Z Project ${project}` +
      (company ? ` in the company "${company}" (pass company "${company}" to every Station Z tool)` : "") +
      ".",
    "Keep its board in step with your work by following the station-z-track-work skill: call the Station Z " +
      "start_work tool before you change code, and finish_work when the pull request is open. Do not call them for " +
      "questions, reviews or planning that change no code.",
  ]
  if (TRUNK.has(branch)) return lines.join("\n")

  // A branch such as sz-57-tidy-logger, or feature/sz-57-tidy-logger, names its Task.
  const leaf = branch.split("/").pop().toLowerCase()
  const prefix = project.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const number = leaf.match(new RegExp(`^${prefix}-([0-9]+)([-_.]|$)`))?.[1]
  lines.push(
    number
      ? `The current branch ${branch} is linked to Task ${project}-${number}. When you start changing code, call ` +
          `start_work with task "${project}-${number}" and branch "${branch}".`
      : `The current branch is ${branch}. Pass it as branch to start_work, so Station Z links it to the Task.`,
  )
  return lines.join("\n")
}

// The same reminder Claude Code and Codex get after a pull request opens.
export function handOffNote(url) {
  return (
    `Station Z: pull request ${url} is open. Call the Station Z finish_work tool now for this work's Task, with ` +
    `pull_request_url "${url}", the branch, a one or two sentence summary of what changed and anything left open. ` +
    "Skip this if you already handed it off."
  )
}

// The pull request a finished tool call opened: `gh pr create` in the shell,
// or a GitHub tool whose name ends in create_pull_request, called directly or
// from code mode. Null for anything else.
export function openedPullRequest(event) {
  if (event?.status !== "completed") return null
  const input = JSON.stringify(event.input ?? {})
  const shell = event.tool === "shell" || event.tool === "bash"
  const opened = shell ? /\bgh\s+pr\s+create\b/.test(input) : /create_pull_request/.test(`${event.tool} ${input}`)
  if (!opened) return null
  return JSON.stringify(event.result ?? "").match(PULL_REQUEST)?.[0] ?? null
}

// Whether a finished tool call handed the work off with finish_work.
export function handedOff(event) {
  if (event?.status !== "completed") return false
  return /finish_work$/.test(event.tool) || (event.tool === "execute" && /\bfinish_work\b/.test(JSON.stringify(event.input ?? {})))
}

// The plugin's skills, as OpenCode skills named station-z-<name>.
export function skills() {
  const folder = join(ROOT, "skills")
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(folder, entry.name, "SKILL.md")))
    .map((entry) => {
      const path = join(folder, entry.name, "SKILL.md")
      const { fields, body } = frontmatter(readFileSync(path, "utf8"))
      const id = `station-z-${entry.name}`
      return { id, name: id, description: fields.description ?? "", path, content: adapt(body) }
    })
}

// Claude Code names a plugin's skills station-z:<name> and fills in
// $ARGUMENTS; OpenCode skills are named station-z-<name> and take no arguments.
export function adapt(body) {
  return body
    .replace(/station-z:(?=[a-z])/g, "station-z-")
    .replaceAll("$ARGUMENTS", "what the person asked for")
}

function frontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return { fields: {}, body: text }
  const fields = {}
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([\w-]+):\s*(.*)$/)
    if (field) fields[field[1]] = field[2].replace(/^"(.*)"$/, "$1")
  }
  return { fields, body: text.slice(match[0].length) }
}

function git(directory, ...args) {
  try {
    return execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim()
  } catch {
    return ""
  }
}

function cached(read, ttl) {
  let value
  let readAt = -Infinity
  return () => {
    if (Date.now() - readAt > ttl) {
      value = read()
      readAt = Date.now()
    }
    return value
  }
}
