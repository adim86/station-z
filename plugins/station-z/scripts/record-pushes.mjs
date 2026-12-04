// The work behind record-pushes.sh. PreToolUse on a command that mentions git
// push snapshots the recorded remote's refs; PostToolUse (or the failure
// event) works out what was pushed and prints the note asking the agent to call
// record_commits. It stays silent where the repository's own pre-push hook
// records, and stops asking about a remote Station Z refused.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { topLevel } from "../lib/git.mjs"
import { repositoryLink } from "../lib/link.mjs"
import { pushNudge, remoteKey } from "../lib/nudge.mjs"
import { REFUSAL, hookRecords, mentionsPush, pushDirectory, snapshot } from "../lib/pushes.mjs"

// Letters, digits, dot, dash and underscore; an id of only dots would name a parent folder.
const safe = (text) => {
  const kept = String(text ?? "").replace(/[^A-Za-z0-9._-]/g, "")
  return /^\.*$/.test(kept) ? "" : kept
}

// A snapshot whose command never reached PostToolUse (interrupted, denied)
// is left behind: drop this session's that are older than STALE_MS.
export const STALE_MS = 10 * 60 * 1000

function dropStale(dir, now = Date.now()) {
  for (const name of readdirSync(dir)) {
    if (!/^push-.*\.json$/.test(name)) continue
    const path = join(dir, name)
    try {
      if (now - statSync(path).mtimeMs > STALE_MS) rmSync(path, { force: true })
    } catch {}
  }
}

function refusedText(input) {
  return input.hook_event_name === "PostToolUseFailure"
    ? String(input.error ?? "")
    : JSON.stringify(input.tool_response ?? "")
}

export function handle(input, env = process.env) {
  const session = safe(input.session_id)
  if (!session) return null
  const dir = join(env.TMPDIR || "/tmp", "station-z", session)
  const key = safe(input.tool_use_id) || "last"
  const toolName = String(input.tool_name ?? "")
  const toolInput = input.tool_input ?? {}

  if (toolName.endsWith("__record_commits")) {
    if (!REFUSAL.test(refusedText(input))) return null
    const remote = typeof toolInput.remote === "string" ? remoteKey(toolInput.remote) : ""
    if (remote === "") return null
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, "refused-remotes"), `${remote}\n`)
    return null
  }

  if (toolName !== "Bash" || !mentionsPush(String(toolInput.command ?? ""))) return null
  const file = join(dir, `push-${key}.json`)

  if (input.hook_event_name === "PreToolUse") {
    const cwd = input.cwd || env.CLAUDE_PROJECT_DIR || process.cwd()
    const root = topLevel(pushDirectory(String(toolInput.command ?? ""), cwd, env.HOME || homedir()))
    if (!root) return null
    const link = repositoryLink(root, env.STATION_Z_HOME || homedir())
    if (!link?.remoteName) return null
    // The CLI's pre-push hook acts only on a repository whose .station-z.json names a Project.
    if (link.source === "file" && hookRecords(root, env)) return null
    mkdirSync(dir, { recursive: true })
    dropStale(dir)
    writeFileSync(file, JSON.stringify({ ...snapshot(root, link.remoteName), link }))
    return null
  }

  if (input.hook_event_name !== "PostToolUse" && input.hook_event_name !== "PostToolUseFailure") return null
  let snap
  try {
    snap = JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return null
  }
  rmSync(file, { force: true })
  const response = input.tool_response ?? {}
  const output = input.hook_event_name === "PostToolUseFailure"
    ? String(input.error ?? "")
    : typeof response === "string" ? response : `${response.stdout ?? ""}\n${response.stderr ?? ""}`
  let refused = []
  try {
    refused = readFileSync(join(dir, "refused-remotes"), "utf8").split("\n").filter(Boolean)
  } catch {}
  const note = pushNudge(snap, snap.link, { output, command: toolInput.command, refused })
  if (!note) return null
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: note.text },
  })
}

function main() {
  try {
    const answer = handle(JSON.parse(readFileSync(0, "utf8")))
    if (answer) process.stdout.write(`${answer}\n`)
  } catch {}
  process.exit(0)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
