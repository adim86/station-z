// The note handed to an agent after a push no Station Z git hook records: the
// exact arguments for the record_commits tool, kept under Claude Code's cap of
// 10,000 characters on a hook's additionalContext.
import { defaultBranch, remoteRefs, remotes } from "./git.mjs"
import { normalizeRemote, withoutCredentials } from "./link.mjs"
import { findPushes, pushedCommits } from "./pushes.mjs"

export const MESSAGE_LIMIT = 1000
export const ARGUMENTS_LIMIT = 9000
export const NOTE_LIMIT = 10000

// How a remote is named in a list of refused remotes. A local path has no
// normalized form, so it falls back to itself rather than to "".
export function remoteKey(url) {
  return normalizeRemote(url) || withoutCredentials(url)
}

function cut(message) {
  if (message.length <= MESSAGE_LIMIT) return message
  const text = message.slice(0, MESSAGE_LIMIT)
  // Never end on half of an emoji.
  return /[\uD800-\uDBFF]$/.test(text) ? text.slice(0, -1) : text
}

function wire(commit, withFiles) {
  const sent = {
    sha: commit.sha,
    message: cut(commit.message),
    author_name: commit.author_name,
    author_email: commit.author_email,
  }
  if (commit.co_authors?.length > 0) sent.co_authors = commit.co_authors
  sent.committed_at = commit.committed_at
  sent.parents = commit.parents
  if (commit.patch_id) sent.patch_id = commit.patch_id
  sent.files = withFiles ? commit.files : []
  return sent
}

// Adds commits newest first, pushes in order, until the next would pass
// ARGUMENTS_LIMIT. The newest is always added, without its files if need be.
export function recordArguments({ project, company, remote, defaultBranch: branch, pushes }) {
  const sent = pushes.map((p) => ({
    branch: p.branch, before: p.before, after: p.after, forced: p.forced, pushed_at: p.pushed_at, commits: [],
  }))
  const build = () => {
    const args = { project }
    if (company) args.company = company
    args.remote = withoutCredentials(remote)
    args.default_branch = branch
    args.pushes = sent.filter((p) => p.commits.length > 0)
    return args
  }

  const total = pushes.reduce((sum, p) => sum + p.total, 0)
  // The note repeats the branch names and counts, so it is checked whole.
  const fits = (count) => {
    const args = build()
    return JSON.stringify(args).length <= ARGUMENTS_LIMIT
      && noteText({ args, kept: count, leftOut: total - count }).length < NOTE_LIMIT
  }

  let kept = 0
  full: for (let i = 0; i < pushes.length; i++) {
    for (const commit of [...pushes[i].commits].reverse()) {
      const target = sent[i].commits
      target.unshift(wire(commit, true))
      if (fits(kept + 1)) {
        kept += 1
        continue
      }
      target.shift()
      if (kept === 0) {
        target.unshift(wire(commit, false))
        kept += 1
      }
      break full
    }
  }
  return { args: build(), kept, leftOut: total - kept }
}

function list(names) {
  if (names.length < 2) return names.join("")
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}

export function noteText({ args, kept, leftOut }) {
  const n = kept + leftOut
  const left = leftOut === 0
    ? ""
    : leftOut === 1
      ? " The oldest commit isn't included, to keep this short."
      : ` The ${leftOut} oldest commits aren't included, to keep this short.`
  return `Station Z: you pushed ${n} ${n === 1 ? "commit" : "commits"} to ${list(args.pushes.map((p) => p.branch))}, `
    + "and no Station Z git hook records pushes in this repository. Call the Station Z record_commits tool now, "
    + `with the arguments on the last line exactly as they are. Skip this if Station Z isn't connected.${left}\n`
    + JSON.stringify(args)
}

// The note for what a command pushed, and the remote's key for the caller's
// refused list; null when there is nothing to say.
export function pushNudge(snap, link, { output, command, refused = [] } = {}) {
  const target = remotes(snap.root).find((r) => r.name === snap.remote)
  if (!target) return null
  const remote = remoteKey(target.url)
  if (remote !== "" && refused.includes(remote)) return null
  // The first push to an empty remote has no refs in the snapshot: read them now, as the CLI does.
  const branch = defaultBranch(snap.root, snap.remote, snap.refs)
    || defaultBranch(snap.root, snap.remote, remoteRefs(snap.root, snap.remote))
  if (!branch) return null
  const pushes = []
  for (const found of findPushes(snap, { output, command })) {
    const { commits, total } = pushedCommits(snap, found, branch)
    if (commits.length > 0) pushes.push({ ...found, commits, total })
  }
  if (pushes.length === 0) return null
  const result = recordArguments({
    project: link.project, company: link.company, remote: target.url, defaultBranch: branch, pushes,
  })
  // The newest commit is always added, so even it can be too big.
  const text = noteText(result)
  return text.length < NOTE_LIMIT ? { text, remote } : null
}
