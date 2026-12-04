// Run with: node --test plugins/station-z/lib/nudge.test.mjs
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { test } from "node:test"
import { fixture } from "./gittest.mjs"
import { ARGUMENTS_LIMIT, MESSAGE_LIMIT, NOTE_LIMIT, noteText, pushNudge, recordArguments, remoteKey } from "./nudge.mjs"
import { snapshot } from "./pushes.mjs"

// The fixtures pin the committer date, and git stamps reflog entries with it.
// Here reflog times must be real, since findPushes compares them with now.
delete process.env.GIT_COMMITTER_DATE

const commit = (n, extra = {}) => ({
  sha: String(n).padStart(40, "0"),
  message: `Commit ${n}`,
  author_name: "Ada Lovelace",
  author_email: "ada@example.com",
  co_authors: [],
  committed_at: "2026-01-01T12:00:00+00:00",
  parents: 1,
  files: [],
  ...extra,
})
const files = (count) => Array.from({ length: count }, (_, i) => ({ path: `src/some/long/path/file-${i}.rb`, status: "M", added: 3, removed: 1 }))
const push = (commits, extra = {}) => ({
  branch: "sz-12-x", before: null, after: "a".repeat(40), forced: false, pushed_at: "2026-01-01T12:00:00Z",
  commits, total: commits.length, ...extra,
})
const base = { project: "SZ", remote: "https://user:token@github.com/acme/app.git", defaultBranch: "main" }

test("the arguments are what record_commits takes", () => {
  const { args, kept, leftOut } = recordArguments({ ...base, pushes: [push([commit(1, { patch_id: "p1" }), commit(2)])] })
  assert.deepEqual(Object.keys(args), ["project", "remote", "default_branch", "pushes"])
  assert.equal(args.remote, "https://github.com/acme/app.git")
  assert.deepEqual(Object.keys(args.pushes[0]), ["branch", "before", "after", "forced", "pushed_at", "commits"])
  assert.equal(args.pushes[0].commits[0].patch_id, "p1")
  assert.ok(!("patch_id" in args.pushes[0].commits[1]))
  assert.ok(!("co_authors" in args.pushes[0].commits[1]))
  assert.equal(kept, 2)
  assert.equal(leftOut, 0)
  assert.deepEqual(JSON.parse(JSON.stringify(args)), args)
  const withCompany = recordArguments({ ...base, company: "acme", pushes: [push([commit(1)])] })
  assert.deepEqual(Object.keys(withCompany.args), ["project", "company", "remote", "default_branch", "pushes"])
})

test("a push of 60 commits keeps the newest that fit and counts the rest", () => {
  const all = Array.from({ length: 60 }, (_, i) => commit(i + 1, { files: files(10) }))
  const { args, kept, leftOut } = recordArguments({ ...base, pushes: [push(all)] })
  assert.equal(kept + leftOut, 60)
  assert.ok(kept > 0 && leftOut > 0)
  assert.ok(JSON.stringify(args).length <= ARGUMENTS_LIMIT)
  const sent = args.pushes[0].commits
  assert.equal(sent.length, kept)
  assert.deepEqual(sent.map((c) => c.sha), all.slice(60 - kept).map((c) => c.sha))
  const text = noteText({ args, kept, leftOut })
  assert.ok(text.length < 10000)
  assert.match(text, new RegExp(`The ${leftOut} oldest commits aren't included`))
})

test("a commit too big alone is sent without its files", () => {
  const { args, kept, leftOut } = recordArguments({ ...base, pushes: [push([commit(1, { files: files(400) })])] })
  assert.equal(kept, 1)
  assert.equal(leftOut, 0)
  assert.deepEqual(args.pushes[0].commits[0].files, [])
})

test("a long message is cut at 1,000 characters and keeps its co-authors", () => {
  const message = `${"x".repeat(1500)}\n\nCo-authored-by: Grace Hopper <grace@example.com>`
  const co = [{ name: "Grace Hopper", email: "grace@example.com" }]
  const { args } = recordArguments({ ...base, pushes: [push([commit(1, { message, co_authors: co })])] })
  assert.equal(args.pushes[0].commits[0].message.length, MESSAGE_LIMIT)
  assert.deepEqual(args.pushes[0].commits[0].co_authors, co)
})

test("odd messages stay valid JSON", () => {
  const message = 'say "hi"\nline two \u{1F680} nul\u0000 unit\x1f back\\slash'
  const result = recordArguments({ ...base, pushes: [push([commit(1, { message })])] })
  const text = noteText(result)
  const last = text.split("\n").at(-1)
  assert.equal(JSON.parse(last).pushes[0].commits[0].message, message)
  assert.equal(text.split("\n").length, 2)
})

test("the note says what was pushed, in under 10,000 characters", () => {
  const result = recordArguments({ ...base, pushes: [push([commit(1), commit(2)])] })
  const text = noteText(result)
  assert.equal(
    text.split("\n")[0],
    "Station Z: you pushed 2 commits to sz-12-x, and no Station Z git hook records pushes in this repository. Call the Station Z record_commits tool now, with the arguments on the last line exactly as they are. Skip this if Station Z isn't connected.",
  )
  assert.equal(text.split("\n")[1], JSON.stringify(result.args))
  assert.ok(text.length < 10000)
  const one = noteText(recordArguments({ ...base, pushes: [push([commit(1)])] }))
  assert.match(one, /you pushed 1 commit to /)
})

test("the note names several branches and counts what was left out", () => {
  const pushes = [push([commit(1)], { branch: "a" }), push([commit(2)], { branch: "b" }), push([commit(3)], { branch: "c", total: 3 })]
  const text = noteText(recordArguments({ ...base, pushes }))
  assert.match(text, /you pushed 5 commits to a, b and c,/)
  assert.match(text, /connected\. The 2 oldest commits aren't included, to keep this short\.\n/)
  const two = noteText(recordArguments({ ...base, pushes: pushes.slice(0, 2) }))
  assert.match(two, /to a and b,/)
  const first = noteText(recordArguments({ ...base, pushes: [push([commit(1)], { total: 2 })] }))
  assert.match(first, /The oldest commit isn't included, to keep this short\./)
})

test("no note for a refused remote, a push with no commits, or an unknown default branch", () => {
  const f = fixture()
  const snap = snapshot(f.dir, "origin")
  f.git("checkout", "-q", "-b", "sz-12-x")
  f.commit("one", { "1.txt": "1\n" })
  const done = f.run("push", "-u", "origin", "sz-12-x")
  const link = { project: "SZ" }
  const note = pushNudge(snap, link, { output: done.stderr })
  assert.ok(note)
  assert.equal(note.remote, remoteKey(f.remote))
  assert.notEqual(note.remote, "")
  assert.match(note.text, /you pushed 1 commit to sz-12-x/)
  assert.equal(JSON.parse(note.text.split("\n").at(-1)).project, "SZ")

  assert.equal(pushNudge(snap, link, { output: done.stderr, refused: [note.remote] }), null)
  assert.ok(pushNudge(snap, link, { output: done.stderr, refused: ["", "other/remote"] }))

  // A push of a branch with nothing the default branch lacks.
  const quiet = snapshot(f.dir, "origin")
  f.git("checkout", "-q", "-b", "same", "main")
  const none = f.run("push", "-u", "origin", "same")
  assert.equal(pushNudge(quiet, link, { output: none.stderr }), null)

  // No main, master or trunk among the remote's branches.
  const lost = fixture()
  const before = snapshot(lost.dir, "origin")
  lost.git("checkout", "-q", "-b", "sz-9")
  lost.commit("two", { "2.txt": "2\n" })
  const pushed = lost.run("push", "-u", "origin", "sz-9")
  lost.git("update-ref", "-d", "refs/remotes/origin/main")
  lost.git("update-ref", "-d", "refs/remotes/origin/HEAD")
  assert.equal(pushNudge({ ...before, refs: {} }, link, { output: pushed.stderr }), null)
})

test("many long branch names still fit under 10,000", () => {
  const pushes = Array.from({ length: 20 }, (_, i) =>
    push(Array.from({ length: 30 }, (_, j) => commit(i * 100 + j + 1, { files: files(3) })), { branch: `${i}-${"b".repeat(200)}` }))
  const result = recordArguments({ ...base, pushes })
  const text = noteText(result)
  assert.ok(result.kept > 0 && result.leftOut > 0)
  assert.ok(text.length < NOTE_LIMIT)
})

test("a commit too big even without its files gets no note", () => {
  const f = fixture()
  const snap = snapshot(f.dir, "origin")
  f.git("checkout", "-q", "-b", "sz-13")
  const name = process.env.GIT_AUTHOR_NAME
  process.env.GIT_AUTHOR_NAME = "N".repeat(11000)
  try {
    f.commit("huge", { "h.txt": "h\n" })
  } finally {
    process.env.GIT_AUTHOR_NAME = name
  }
  const done = f.run("push", "-u", "origin", "sz-13")
  assert.equal(pushNudge(snap, { project: "SZ" }, { output: done.stderr }), null)
})

test("the first push to an empty remote is noted, with the default branch read now", () => {
  const f = fixture()
  const empty = mkdtempSync(join(tmpdir(), "station-z-empty-"))
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", empty])
  f.git("remote", "add", "fresh", empty)
  const snap = snapshot(f.dir, "fresh")
  assert.deepEqual(snap.refs, {})
  const done = f.run("push", "fresh", "main")
  const note = pushNudge(snap, { project: "SZ" }, { output: done.stderr })
  assert.ok(note)
  const args = JSON.parse(note.text.split("\n").at(-1))
  assert.equal(args.default_branch, "main")
  assert.equal(args.pushes[0].branch, "main")
})
