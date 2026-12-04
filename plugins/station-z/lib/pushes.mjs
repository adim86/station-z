// What one shell command pushed, read from git rather than from the command's
// text. snapshot() before the command, findPushes() after it. Reads only local
// git state: no network call, nothing written. The CLI's version is
// cli/internal/recording/push.go.
import {
  commits, countCommits, isAncestor, localTips, reflog, remoteRefs, remotes, resolve, shallowCommits,
} from "./git.mjs"
import { accessSync, constants, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, isAbsolute, join, resolve as resolvePath } from "node:path"
import { git as gitText, normalizeRemote, withoutCredentials } from "./link.mjs"

const PUSH = /\bgit\b(?:\s+-[Cc]\s+\S+|\s+--?[A-Za-z][\w-]*(?:=\S+)?)*\s+push\b/
const DRY_RUN = /\bpush\b[^;&|\n]*\s(?:--dry-run\b|-[A-Za-z]*n[A-Za-z]*\b)/
const SUMMARY = /^ ([ +*]) (\[new branch\]|([0-9a-f]{4,40})\.\.\.?([0-9a-f]{4,40}))\s+(\S+) -> (\S+)/
// About 35 commits fit in a note, so reading more only costs git time. The
// total still comes from countCommits.
const COMMIT_LIMIT = 50
const SUMMARY_LIMIT = 20

// A leading "cd DIR &&" (or ";"), and the -C options of the git push itself.
const LEADING_CD = /^\s*cd\s+("[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)/
const PUSH_OPTIONS = /\bgit\b((?:\s+-[Cc]\s+\S+|\s+--?[A-Za-z][\w-]*(?:=\S+)?)*)\s+push\b/

function unquote(text) {
  return /^(["']).*\1$/.test(text) ? text.slice(1, -1) : text
}

// The folder a command's git push runs in: cwd, moved by a leading cd and by
// git -C, as the shell and git would move it. "cd -" and the like are left to cwd.
export function pushDirectory(command, cwd, home = homedir()) {
  let dir = cwd
  const cd = LEADING_CD.exec(command)
  if (cd) {
    const target = unquote(cd[1])
    if (target === "~" || target.startsWith("~/")) dir = join(home, target.slice(1))
    else if (target !== "-") dir = resolvePath(dir, target)
  }
  const options = PUSH_OPTIONS.exec(command)?.[1] ?? ""
  for (const match of options.matchAll(/\s-C\s+(\S+)/g)) dir = resolvePath(dir, unquote(match[1]))
  return dir
}

// False positives cost a few git reads and record nothing.
export function mentionsPush(command) {
  return PUSH.test(command)
}

export function dryRun(command) {
  return DRY_RUN.test(command)
}

export function snapshot(root, remote, at = Date.now()) {
  return { root, remote, at, refs: remoteRefs(root, remote) }
}

const has = (object, key) => Object.hasOwn(object, key)

function isoSeconds(ms) {
  return new Date(ms).toISOString().replace(/\.\d+Z$/, "Z")
}

function push(snap, branch, before, after, pushedAtMs) {
  const forced = before !== null && !isAncestor(snap.root, before, after)
  return { branch, before, after, forced, pushed_at: isoSeconds(pushedAtMs) }
}

export function findPushes(snap, { output = "", command = "" } = {}) {
  const { root } = snap
  output = String(output ?? "")
  const found = []
  const now = Date.now()
  const current = remoteRefs(root, snap.remote)
  const floor = Math.floor(snap.at / 1000) - 2
  const summary = dryRun(command) ? [] : summaryLines(root, snap.remote, output)
  const named = new Set(summary.map((line) => line.branch))
  let tips

  // Steps 1 and 2: remote-tracking refs that moved.
  for (const [branch, sha] of Object.entries(current)) {
    const was = has(snap.refs, branch) ? snap.refs[branch] : null
    if (sha === was) continue
    const log = reflog(root, `refs/remotes/${snap.remote}/${branch}`)
    if (log.length > 0) {
      // Entries from the one where the ref stood at the snapshot on are older
      // than the command, however close their times.
      const since = log.findIndex((entry) => entry.sha === was)
      const pushes = (since < 0 ? log : log.slice(0, since))
        .filter((entry) => entry.subject === "update by push" && entry.at >= floor)
      if (pushes.length === 0) continue
      const oldest = log.indexOf(pushes[pushes.length - 1])
      const before = log[oldest + 1]?.sha ?? was
      found.push(push(snap, branch, before, pushes[0].sha, pushes[0].at * 1000))
    } else {
      // No reflog says what moved the ref, so a pull would look like a push:
      // trust it only with no output to contradict it, or a summary naming it.
      if (output.trim() !== "" && !named.has(branch)) continue
      tips ??= localTips(root)
      if (!tips.includes(sha)) continue
      found.push(push(snap, branch, was, sha, now))
    }
  }

  // Step 3: git's summary, for branches it keeps no remote-tracking ref for.
  // Two lines for one branch make one push. Lines for branches already found
  // are dropped before any git call, and a --all or --mirror push resolves at
  // most SUMMARY_LIMIT lines, so the hook stays inside its time.
  const known = new Set(found.map((p) => p.branch))
  const added = new Map()
  for (const line of resolved(root, summary.filter((line) => !known.has(line.branch)).slice(0, SUMMARY_LIMIT))) {
    const before = added.get(line.branch)
    if (before) {
      before.after = line.after
      before.forced ||= line.forced
    } else {
      const entry = { branch: line.branch, before: line.before, after: line.after, forced: line.forced, pushed_at: isoSeconds(now) }
      added.set(line.branch, entry)
      found.push(entry)
    }
  }
  return found
}

// The branch lines git printed under a To line naming the remote, not yet
// resolved to commits. Every ref line is indented, so any other line (From,
// remote:, hints) ends the section.
function summaryLines(root, remote, output) {
  const target = remotes(root).find((r) => r.name === remote)
  if (!target) return []
  const lines = []
  let ours = false
  for (const line of output.split("\n")) {
    if (line.startsWith("To ")) {
      ours = toMatches(line.slice(3).trim(), target)
      continue
    }
    if (!line.startsWith(" ")) {
      ours = false
      continue
    }
    if (!ours) continue
    const match = SUMMARY.exec(line)
    if (!match) continue
    const [, flag, , oldSha, newSha, source, destination] = match
    if (destination.startsWith("refs/") && !destination.startsWith("refs/heads/")) continue
    lines.push({ branch: destination.replace(/^refs\/heads\//, ""), flag, oldSha, newSha, source })
  }
  return lines
}

function resolved(root, lines) {
  const out = []
  for (const { branch, flag, oldSha, newSha, source } of lines) {
    // git prints a tag update without refs/.
    if (resolve(root, `refs/tags/${branch}`) && !resolve(root, `refs/heads/${branch}`)) continue
    // A "[new branch]" line carries no sha, so its source name is read as it is
    // now: a checkout or commit later in the same command can move it, and
    // this would then name commits that were never pushed.
    const after = resolve(root, newSha ?? source)
    if (!after) continue
    out.push({ branch, before: oldSha ? resolve(root, oldSha) : null, after, forced: flag === "+" })
  }
  return out
}

// A To line names the remote when both normalize to the same non-empty remote,
// or when it is the configured URL as git prints it (credentials stripped).
function toMatches(to, target) {
  const wanted = [target.url, target.pushUrl].filter(Boolean)
  const normalized = normalizeRemote(to)
  if (normalized !== "" && wanted.some((url) => normalizeRemote(url) === normalized)) return true
  return wanted.some((url) => withoutCredentials(url) === to)
}

// The commits a push sent, oldest first, and how many there were in all.
export function pushedCommits(snap, push, defaultBranch) {
  const { root, refs } = snap
  const everything = Object.values(refs)
  let exclude
  if (!defaultBranch || !has(refs, defaultBranch)) {
    exclude = everything
  } else if (push.branch === defaultBranch) {
    exclude = push.before ? [push.before] : everything
  } else {
    exclude = [refs[defaultBranch]]
    if (push.before && !push.forced) exclude.push(push.before)
  }
  exclude = [...new Set([...exclude, ...shallowCommits(root)])]
  return {
    commits: commits(root, [push.after], exclude, COMMIT_LIMIT),
    total: countCommits(root, [push.after], exclude),
  }
}

// What a refusal from the record_commits tool says, in the words the server
// uses when it won't record pushes for a remote.
export const REFUSAL = /records no pushes|records pushes from|No Project you can see records pushes/

const BLOCK_START = "# >>> Station Z: records what you push"
const BLOCK_END = "# <<< Station Z"

function executable(path) {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

// Whether the pre-push hook git runs is lefthook's, which then runs lefthook-local.yml.
function lefthookRuns(hook) {
  try {
    return readFileSync(hook, "utf8").includes("lefthook")
  } catch {
    return false
  }
}

// The lines between the block's start and end markers, or null.
function block(path) {
  let text
  try {
    text = readFileSync(path, "utf8")
  } catch {
    return null
  }
  const lines = text.split("\n")
  const start = lines.findIndex((line) => line.startsWith(BLOCK_START))
  if (start < 0) return null
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.startsWith(BLOCK_END))
  return end < 0 ? rest : rest.slice(0, end)
}

// True when this repository's own pre-push hook carries Station Z's block and
// a stationz can run, so the hook records pushes and the plugin stays quiet.
export function hookRecords(root, env = process.env) {
  const hooksPath = gitText(root, "config", "--type=path", "--get", "core.hooksPath")
  const common = gitText(root, "rev-parse", "--path-format=absolute", "--git-common-dir")
  const hooks = hooksPath ? (isAbsolute(hooksPath) ? hooksPath : join(root, hooksPath)) : join(common, "hooks")
  const hook = join(hooks, "pre-push")
  // .husky/pre-push and lefthook-local.yml are committed, so a clone has them
  // whether or not git runs them: count each only where it does, as the CLI
  // decides (cli/internal/recording/install.go hookPlace).
  const places = [hook]
  const husky = resolvePath(hooks)
  if (husky === resolvePath(root, ".husky") || husky === resolvePath(root, ".husky", "_")) places.push(join(root, ".husky", "pre-push"))
  if (lefthookRuns(hook)) places.push(join(root, "lefthook-local.yml"))
  const blocks = places.map(block).filter((lines) => lines !== null)
  if (blocks.length === 0) return false

  const onPath = (env.PATH ?? "").split(delimiter).filter(Boolean)
    .some((dir) => executable(join(dir, "stationz")) || executable(join(dir, "stationz.exe")))
  if (onPath) return true
  return blocks.some((lines) => lines.some((line) => {
    for (const match of line.matchAll(/\[ -x "((?:[^"\\]|\\.)*)" \]/g)) {
      if (executable(match[1].replace(/\\(.)/g, "$1"))) return true
    }
    // lefthook-local.yml: run: '"<path>" hook pre-push ...', a single quote doubled.
    const yaml = /run: '"((?:[^"\\]|\\.)*)" hook pre-push/.exec(line)
    return yaml !== null && executable(yaml[1].replace(/''/g, "'").replace(/\\(.)/g, "$1"))
  }))
}
