// Station Z for OpenCode (the V2 plugin API, OpenCode 2.x). Does in OpenCode
// what the plugin's hooks do in Claude Code and Codex: tells the agent which
// Station Z Project and Task the work belongs to, and to hand off when a pull
// request opens. It also connects the Station Z MCP server, naming the plugin
// release so the Mac app can tell the plugin is there, and registers the
// plugin's skills. Silent in repositories linked to no Project.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { topLevel } from "../lib/git.mjs"
import { githubRepository, repositoryLink } from "../lib/link.mjs"
import { pushNudge, remoteKey } from "../lib/nudge.mjs"
import { REFUSAL, hookRecords, mentionsPush, pushDirectory, snapshot } from "../lib/pushes.mjs"

export { githubRepository, repositoryLink }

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
// Snapshots of pushes still running: how long one is kept, and how many.
export const PUSH_TTL_MS = 10 * 60 * 1000
export const PUSH_KEPT = 20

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
    // Apps designed in during a session, noted to the agent once each, and the
    // sessions that already handed design off.
    const designing = new Map()
    const designHanded = new Set()
    // Shell calls that mention a push, snapshotted before they ran, by call;
    // the note about each session's pushes, shown once; and the remotes Station
    // Z refused to record for, by session.
    const pushing = new Map()
    const pushNotes = new Map()
    const refused = new Map()

    await ctx.session.hook("context", (event) => {
      try {
        const repository = link()
        if (!repository) return
        event.system.push({ type: "text", text: sessionNote(repository) })
        const url = unhanded.get(event.sessionID)
        if (url) event.system.push({ type: "text", text: handOffNote(url) })
        const pushed = pushNotes.get(event.sessionID)
        if (pushed && !pushed.shown) {
          for (const text of pushed.texts) event.system.push({ type: "text", text })
          pushed.shown = true
        }
        const apps = designing.get(event.sessionID)
        if (apps) {
          for (const [app, noted] of apps) {
            if (noted) continue
            event.system.push({ type: "text", text: designNote(app) })
            apps.set(app, true)
          }
        }
      } catch {
        // Station Z bookkeeping never blocks the work.
      }
    })

    // The V2 event names the call by id (callID in older plugin types); without
    // either, the session stands in.
    const callKey = (event) => String(event.id ?? event.callID ?? event.sessionID)

    await ctx.tool.hook("execute.before", (event) => {
      try {
        const command = String(event.input?.command ?? "")
        if (!isShell(event.tool) || !mentionsPush(command)) return
        // The push may run in another folder: a leading cd, or git -C.
        const root = topLevel(pushDirectory(command, ctx.location.directory))
        const repository = root && repositoryLink(root)
        // The CLI's pre-push hook acts only where .station-z.json names a Project.
        if (!repository?.remoteName || !root || (repository.source === "file" && hookRecords(root))) return
        // A call that never finishes leaves its entry behind: drop the old and keep few.
        const now = Date.now()
        for (const [key, entry] of pushing) if (now - entry.at > PUSH_TTL_MS) pushing.delete(key)
        while (pushing.size >= PUSH_KEPT) pushing.delete(pushing.keys().next().value)
        pushing.set(callKey(event), { ...snapshot(root, repository.remoteName), link: repository, at: now })
      } catch {
        // As below.
      }
    })

    await ctx.tool.hook("execute.after", (event) => {
      try {
        const kept = pushing.get(callKey(event))
        if (kept && isShell(event.tool)) {
          pushing.delete(callKey(event))
          const note = pushNudge(kept, kept.link, {
            output: textOf(event.result ?? event.error),
            command: event.input?.command,
            refused: [...(refused.get(event.sessionID) ?? [])],
          })
          if (note) {
            // A push before the agent saw the last note adds to it rather than replacing it.
            const waiting = pushNotes.get(event.sessionID)
            const texts = waiting && !waiting.shown ? [...waiting.texts, note.text] : [note.text]
            pushNotes.set(event.sessionID, { texts, shown: false })
          }
        }
        if (/record_commits$/.test(String(event.tool))) {
          // A refusal arrives as an error, or as a completed result flagged isError.
          if (REFUSAL.test(textOf(event.error)) || (event.status === "completed" && REFUSAL.test(textOf(event.result)))) {
            const remote = typeof event.input?.remote === "string" ? remoteKey(event.input.remote) : ""
            if (remote !== "") refused.set(event.sessionID, (refused.get(event.sessionID) ?? new Set()).add(remote))
            pushNotes.delete(event.sessionID)
          } else if (event.status === "completed") {
            pushNotes.delete(event.sessionID)
          }
        }
      } catch {
        // Station Z bookkeeping never blocks the work.
      }
      try {
        if (!link()) return
        if (handedOff(event)) unhanded.delete(event.sessionID)
        const url = openedPullRequest(event)
        if (url) unhanded.set(event.sessionID, url)
        if (designHandedOff(event)) designHanded.add(event.sessionID)
        // Design started on a card needs no note asking to record it.
        const started = designStarted(event)
        if (started) {
          const apps = designing.get(event.sessionID) ?? new Map()
          apps.set(started, true)
          designing.set(event.sessionID, apps)
        }
        const app = designApp(event)
        if (app && !designHanded.has(event.sessionID)) {
          const apps = designing.get(event.sessionID) ?? new Map()
          if (!apps.has(app)) apps.set(app, false)
          designing.set(event.sessionID, apps)
        }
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

// The same note the session start hook gives Claude Code and Codex.
export function sessionNote({ project, company, branch }) {
  const lines = [
    `Station Z: this repository belongs to Station Z Project ${project}` +
      (company ? ` in the company "${company}" (pass company "${company}" to every Station Z tool)` : "") +
      ".",
    "Keep its board in step with your work by following the station-z-track-work skill: call the Station Z " +
      "start_work tool before you change code or design in any app, and finish_work when the pull request is open or " +
      "the design is ready. Do not call them for questions, reviews or planning that change nothing.",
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

// A write in a design app, named server_tool: the app starts a part of the
// server's name ("paper", "plugin_paper-desktop_paper") and the tool's own
// name starts with a verb that changes the design. Figma's rules and
// code-connect tools, which change no design, don't count.
const DESIGN_TOOL =
  /^(?:[a-z0-9_-]*[-_])?(paper|figma|claude[-_]?design)(?:[-_][a-z0-9-]*)?_(?!create_design_system_rules$|add_code_connect_map$)(?:create|update|write|set|duplicate|delete|move|rename|generate|edit|insert|replace)[a-z0-9_]*$/

// The design app a finished tool call wrote in, "Paper", "Figma" or "Claude
// Design" by the tool's name, or null. Reads (screenshots, exports) don't count.
export function designApp(event) {
  const tool = String(event?.tool ?? "").toLowerCase()
  const match = DESIGN_TOOL.exec(tool)
  if (!match) return null
  return { paper: "Paper", figma: "Figma" }[match[1]] ?? "Claude Design"
}

// What the agent is told the first time it designs in an app.
export function designNote(app) {
  return (
    `Station Z: you're designing in ${app}. If this design is for a card, call start_work with that card and app ` +
    `"${app}". If none fits, ask the person whether to track it. Skip this if you already did.`
  )
}

// The app a finished start_work call started design in, named as designApp
// names it, or null: none for start_work without an app, or for an app
// switched off for the Project, which is answered rather than started.
export function designStarted(event) {
  if (event?.status !== "completed" || !/start_work$/.test(String(event.tool))) return null
  const named = String(event.input?.app ?? "").trim()
  if (!named || /isn't tracked for/.test(JSON.stringify(event.result ?? ""))) return null
  const key = named.toLowerCase().replace(/[^a-z0-9]/g, "")
  return { paper: "Paper", figma: "Figma", claudedesign: "Claude Design" }[key] ?? named
}

// Whether a finished tool call handed design off: finish_work with an app.
export function designHandedOff(event) {
  if (event?.status !== "completed" || !/finish_work/.test(String(event.tool))) return false
  return /"app"\s*:/.test(JSON.stringify(event.input ?? {}))
}

const isShell = (tool) => tool === "shell" || tool === "bash"

// Every string inside a tool's result or error, joined with newlines.
export function textOf(value, depth = 0) {
  if (typeof value === "string") return value
  if (value instanceof Error) return value.message
  if (value === null || typeof value !== "object" || depth > 6) return ""
  return Object.values(value).map((item) => textOf(item, depth + 1)).filter(Boolean).join("\n")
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
