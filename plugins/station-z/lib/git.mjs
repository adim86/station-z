// Reads a repository the way recording a push needs: remotes, refs, ancestry
// and commits with line counts and patch ids. A port of the Go CLI's gitx
// package (cli/internal/gitx). It only reads: it never writes to a repository
// or its config, and makes no network call.
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"

const TIMEOUT_MS = 10_000
const MAX_BUFFER = 64 * 1024 * 1024
const NOT_FROM_HOOKS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]

// What git runs with. A hook inherits GIT_DIR and friends from the push that
// called it, which would aim our git at the wrong place, and nothing may wait
// on a prompt: no one is there to answer it.
export function gitEnv(base = process.env) {
  const env = { ...base }
  for (const name of NOT_FROM_HOOKS) delete env[name]
  env.GIT_TERMINAL_PROMPT = "0"
  env.GIT_NO_LAZY_FETCH = "1" // a partial clone must not fetch while we read
  env.LC_ALL = "C"
  return env
}

// git's stdout as written, or null when it fails, times out or says too much.
function run(dir, args, { input } = {}) {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      env: gitEnv(),
      input,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_BUFFER,
    })
  } catch {
    return null
  }
}

function lines(text) {
  return (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean)
}

export function topLevel(dir) {
  const out = run(dir, ["rev-parse", "--show-toplevel"])?.trim()
  return out || null
}

export function remotes(root) {
  return lines(run(root, ["remote"])).map((name) => ({
    name,
    url: run(root, ["remote", "get-url", name])?.trim() ?? "",
    pushUrl: run(root, ["remote", "get-url", "--push", name])?.trim() ?? "",
  }))
}

// Each branch of refs/remotes/<remote>/ with its sha, leaving out HEAD.
export function remoteRefs(root, remote) {
  const prefix = `refs/remotes/${remote}/`
  const refs = {}
  for (const line of lines(run(root, ["for-each-ref", "--format=%(objectname) %(refname)", prefix]))) {
    const space = line.indexOf(" ")
    if (space < 0) continue
    const branch = line.slice(space + 1).slice(prefix.length)
    if (branch !== "HEAD") refs[branch] = line.slice(0, space)
  }
  return refs
}

// The shas of every local branch and of HEAD (which may be detached), once each.
export function localTips(root) {
  const tips = lines(run(root, ["for-each-ref", "--format=%(objectname)", "refs/heads/"]))
  const head = run(root, ["rev-parse", "--verify", "--quiet", "HEAD"])?.trim()
  if (head) tips.push(head)
  return [...new Set(tips)]
}

// The remote's HEAD if it still has that branch, else the first of main,
// master or trunk in refs, else "". It never asks the network.
export function defaultBranch(root, remote, refs) {
  const prefix = `refs/remotes/${remote}/`
  const head = run(root, ["symbolic-ref", "--quiet", `${prefix}HEAD`])?.trim()
  if (head?.startsWith(prefix)) {
    const branch = head.slice(prefix.length)
    if (refs[branch]) return branch
  }
  return ["main", "master", "trunk"].find((name) => refs[name]) ?? ""
}

// Whether a is an ancestor of b. A commit this repository doesn't have is no.
export function isAncestor(root, a, b) {
  return run(root, ["merge-base", "--is-ancestor", a, b]) !== null
}

export function resolve(root, rev) {
  const out = run(root, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`])?.trim()
  return out || null
}

// A ref's updates, newest first: the commit it moved to, git's note of what
// moved it ("update by push", "fetch: fast-forward") and when, in unix seconds.
// Empty when the ref keeps no reflog.
export function reflog(root, ref) {
  const entries = []
  const out = run(root, ["log", "-g", "--no-color", "--no-show-signature", "--date=unix", "--format=%H%x1f%gs%x1f%gd", ref, "--"])
  for (const line of (out ?? "").split("\n")) {
    const fields = line.split("\x1f")
    if (fields.length !== 3) continue
    // The selector is "origin/main@{1764758400}" with --date=unix.
    const open = fields[2].lastIndexOf("@{")
    if (open < 0) continue
    const at = Number(fields[2].slice(open + 2).replace(/\}$/, ""))
    if (!Number.isInteger(at)) continue
    entries.push({ sha: fields[0], subject: fields[1], at })
  }
  return entries
}

// The shas a shallow clone stops at; [] when the clone is whole.
export function shallowCommits(root) {
  const path = run(root, ["rev-parse", "--git-path", "shallow"])?.trim()
  if (!path) return []
  const file = isAbsolute(path) ? path : join(root, path)
  if (!existsSync(file)) return []
  try {
    return lines(readFileSync(file, "utf8"))
  } catch {
    return []
  }
}

// The revision range both git calls share. Entries of exclude go after --not,
// so they may be rev-list options such as --remotes=origin.
function rangeArgs(limit, include, exclude) {
  const args = [`--max-count=${limit}`, ...include]
  if (exclude.length > 0) args.push("--not", ...exclude)
  return args
}

export function countCommits(root, include, exclude = []) {
  if (include.length === 0) return 0
  const args = ["rev-list", "--count", ...include]
  if (exclude.length > 0) args.push("--not", ...exclude)
  const count = Number(run(root, args)?.trim())
  return Number.isInteger(count) ? count : 0
}

// The newest limit commits of include that aren't in exclude, oldest first,
// from one git log and one git patch-id.
export function commits(root, include, exclude = [], limit = 100) {
  if (include.length === 0 || limit <= 0) return []
  const range = rangeArgs(limit, include, exclude)
  const out = run(root, [
    "log", "-z", "--no-color", "--no-show-signature", "--no-ext-diff", "--no-textconv",
    "--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%cI%x1f%B%x1f", "--raw", "--numstat", "-M", ...range,
  ])
  if (out === null) return []
  const found = parseLog(out).reverse()
  if (found.length === 0) return found
  const ids = patchIds(root, range)
  for (const commit of found) {
    if (ids[commit.sha]) commit.patch_id = ids[commit.sha]
  }
  return found
}

// Where a commit's record begins: \x1e, its sha, \x1f. A message may hold \x1e
// itself, so the sha is what tells one record from the next.
const RECORD_START = /\x1e(?:[0-9a-f]{64}|[0-9a-f]{40})\x1f/g
const CO_AUTHOR = /^\s*co-authored-by:\s*(.*?)\s*<([^<>]*)>\s*$/gim

// git log's records, newest first. Whatever comes before the first is no
// commit's: a signature check that a setting such as log.showSignature made
// git print.
function parseLog(out) {
  const starts = [...out.matchAll(RECORD_START)].map((match) => match.index)
  const parsed = []
  starts.forEach((start, i) => {
    const record = parseRecord(out.slice(start + 1, i + 1 < starts.length ? starts[i + 1] : out.length))
    if (record) parsed.push(record)
  })
  return parsed
}

function parseRecord(record) {
  const parts = []
  let from = 0
  for (let i = 0; i < 5; i++) {
    const cut = record.indexOf("\x1f", from)
    if (cut < 0) return null
    parts.push(record.slice(from, cut))
    from = cut + 1
  }
  const rest = record.slice(from)
  // The message ends at the last \x1f: it may hold one, the files after it don't.
  const cut = rest.lastIndexOf("\x1f")
  if (cut < 0) return null
  const message = rest.slice(0, cut).replace(/\n+$/, "")
  return {
    sha: parts[0],
    message,
    author_name: parts[2],
    author_email: parts[3],
    co_authors: [...message.matchAll(CO_AUTHOR)].map((match) => ({ name: match[1], email: match[2] })),
    committed_at: parts[4],
    parents: parts[1].split(/\s+/).filter(Boolean).length,
    files: parseFiles(rest.slice(cut + 1)),
  }
}

// The \0-separated --raw and --numstat entries. Raw entries are ":modes shas
// STATUS" then one path (two for a rename or copy). Numstat entries are
// "added\tremoved\tpath", or "added\tremoved\t" then the old and new paths as
// their own entries for a rename.
function parseFiles(text) {
  const fields = text.split("\0")
  const files = []
  const index = new Map()
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i].replace(/^\n+/, "")
    if (field.startsWith(":")) {
      const meta = field.split(/\s+/).filter(Boolean)
      if (meta.length < 5) continue
      const status = meta[4]
      i++
      let path = fields[i] ?? ""
      if (status[0] === "R" || status[0] === "C") {
        i++
        path = fields[i] ?? ""
      }
      index.set(path, files.length)
      files.push({ path, status: statusName(status) })
    } else if (field.split("\t").length > 2) {
      const [added, removed, ...pathParts] = field.split("\t")
      let path = pathParts.join("\t")
      if (path === "") {
        path = fields[i + 2] ?? ""
        i += 2
      }
      const file = files[index.get(path)]
      if (file && /^\d+$/.test(added) && /^\d+$/.test(removed)) {
        file.added = Number(added)
        file.removed = Number(removed)
      }
    }
  }
  return files
}

function statusName(status) {
  switch (status[0]) {
    case "D": return "removed"
    case "R": return "renamed"
    case "M":
    case "T": return "modified"
    default: return "added" // A, C
  }
}

// Each non-merge commit of the range with its stable patch id. None when the
// diff is too big to hold.
function patchIds(root, range) {
  const diff = run(root, ["log", "-p", "--no-color", "--no-show-signature", "--no-ext-diff", "--no-textconv", "--format=commit %H", ...range])
  if (diff === null) return {}
  const out = run(root, ["patch-id", "--stable"], { input: diff })
  const ids = {}
  for (const line of lines(out)) {
    const space = line.indexOf(" ")
    if (space > 0) ids[line.slice(space + 1)] = line.slice(0, space)
  }
  return ids
}
