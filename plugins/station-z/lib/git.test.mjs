// Run with: node --test plugins/station-z/lib/git.test.mjs
import assert from "node:assert/strict"
import { test } from "node:test"
import { fixture } from "./gittest.mjs"
import {
  commits, countCommits, defaultBranch, gitEnv, isAncestor, localTips, reflog, remoteRefs, remotes, resolve,
  shallowCommits, topLevel,
} from "./git.mjs"

test("a commit carries its author, files and line counts", () => {
  const f = fixture()
  f.commit("Two lines", { "a.txt": "one\ntwo\n" })
  f.commit("Three lines", { "a.txt": "one\nthree\nfour\n" })
  const [commit] = commits(f.dir, ["HEAD"], [], 1)
  assert.equal(commit.message, "Three lines")
  assert.equal(commit.author_name, "Ada Lovelace")
  assert.equal(commit.author_email, "ada@example.com")
  assert.equal(commit.committed_at, "2026-01-01T12:00:00Z")
  assert.equal(commit.parents, 1)
  assert.deepEqual(commit.files, [{ path: "a.txt", status: "modified", added: 2, removed: 1 }])
  assert.match(commit.patch_id, /^[0-9a-f]{40}/)
})

test("a rename is reported once, under its new path, as renamed", () => {
  const f = fixture()
  f.git("mv", "README.md", "docs.md")
  f.commit("Rename")
  const [commit] = commits(f.dir, ["HEAD"], [], 1)
  assert.deepEqual(commit.files, [{ path: "docs.md", status: "renamed", added: 0, removed: 0 }])
})

test("a binary file has no line counts", () => {
  const f = fixture()
  f.commit("Binary", { "logo.bin": "a\x00b\x00c" })
  const [commit] = commits(f.dir, ["HEAD"], [], 1)
  assert.deepEqual(commit.files, [{ path: "logo.bin", status: "added" }])
})

test("Co-Authored-By lines become co-authors", () => {
  const f = fixture()
  f.commit("Pair up\n\nBody text.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>", { "p.txt": "p\n" })
  const [commit] = commits(f.dir, ["HEAD"], [], 1)
  assert.deepEqual(commit.co_authors, [{ name: "Claude Opus 5.5", email: "noreply@anthropic.com" }])
  const [plain] = commits(f.dir, ["origin/main"], [], 1)
  assert.deepEqual(plain.co_authors, [])
})

test("commits come oldest first and stop at the limit", () => {
  const f = fixture()
  const shas = ["1", "2", "3", "4", "5"].map((n) => f.commit(`c${n}`, { [`${n}.txt`]: `${n}\n` }))
  const found = commits(f.dir, ["HEAD"], [], 3)
  assert.deepEqual(found.map((c) => c.sha), shas.slice(2))
  assert.equal(countCommits(f.dir, ["HEAD"], ["origin/main"]), 5)
})

test("excluded history is left out, also by a rev-list option", () => {
  const f = fixture()
  f.git("checkout", "-q", "-b", "sz-12")
  const one = f.commit("one", { "1.txt": "1\n" })
  const two = f.commit("two", { "2.txt": "2\n" })
  assert.deepEqual(commits(f.dir, ["sz-12"], ["origin/main"], 10).map((c) => c.sha), [one, two])
  assert.deepEqual(commits(f.dir, ["sz-12"], ["--remotes=origin"], 10).map((c) => c.sha), [one, two])
})

test("a merge commit has two parents and no patch id", () => {
  const f = fixture()
  f.git("checkout", "-q", "-b", "feature")
  f.commit("on feature", { "f.txt": "f\n" })
  f.git("checkout", "-q", "main")
  f.commit("on main", { "m.txt": "m\n" })
  f.git("merge", "-q", "--no-ff", "-m", "Merge feature", "feature")
  const found = commits(f.dir, ["main"], ["origin/main"], 10)
  const merge = found.at(-1)
  assert.equal(merge.parents, 2)
  assert.equal(merge.patch_id, undefined)
  assert.ok(found[0].patch_id)
})

test("a cherry-picked commit has its original's patch id", () => {
  const f = fixture()
  f.git("checkout", "-q", "-b", "feature")
  const original = f.commit("feature work", { "f.txt": "f\n" })
  f.git("checkout", "-q", "main")
  f.commit("meanwhile", { "m.txt": "m\n" })
  f.git("cherry-pick", original)
  const [a] = commits(f.dir, ["feature"], ["origin/main"], 10)
  const b = commits(f.dir, ["main"], ["origin/main"], 10)
  const picked = b.at(-1)
  assert.notEqual(a.sha, picked.sha)
  assert.ok(a.patch_id)
  assert.equal(a.patch_id, picked.patch_id)
})

test("a message holding the record separator still parses", () => {
  const f = fixture()
  const message = "Ship it\x1e and \x1f this"
  f.git("commit", "-q", "--allow-empty", "-m", message)
  const [commit] = commits(f.dir, ["HEAD"], [], 1)
  assert.equal(commit.message, message)
  assert.equal(commit.author_name, "Ada Lovelace")
})

test("reflog lists pushes newest first, as update by push", () => {
  const f = fixture()
  // Reflog entries are stamped with the committer date, so give them real time.
  const fixed = process.env.GIT_COMMITTER_DATE
  delete process.env.GIT_COMMITTER_DATE
  try {
    const since = Math.floor(Date.now() / 1000) - 1
    const mine = f.commit("Mine", { "mine.txt": "mine\n" })
    f.git("push", "-q", "origin", "main")
    const theirs = f.pushElsewhere("main", "Theirs")
    f.git("fetch", "-q", "origin")
    const entries = reflog(f.dir, "refs/remotes/origin/main")
    assert.equal(entries.length, 2)
    assert.equal(entries[0].sha, theirs)
    assert.match(entries[0].subject, /^fetch/)
    assert.equal(entries[1].sha, mine)
    assert.equal(entries[1].subject, "update by push")
    assert.ok(entries[1].at >= since)
  } finally {
    process.env.GIT_COMMITTER_DATE = fixed
  }
})

test("a ref without a reflog lists nothing", () => {
  const f = fixture()
  assert.deepEqual(reflog(f.dir, "refs/remotes/origin/nope"), [])
})

test("the default branch comes from the remote's HEAD, else main or master", () => {
  const f = fixture()
  const refs = () => remoteRefs(f.dir, "origin")
  assert.deepEqual(Object.keys(refs()).sort(), ["main", "other"])
  assert.equal(defaultBranch(f.dir, "origin", refs()), "main")
  f.git("remote", "set-head", "origin", "other")
  assert.equal(defaultBranch(f.dir, "origin", refs()), "other")
  // A HEAD left pointing at a branch the remote no longer has.
  f.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone")
  assert.equal(defaultBranch(f.dir, "origin", refs()), "main")
  assert.equal(defaultBranch(f.dir, "origin", { master: "a".repeat(40) }), "master")
  assert.equal(defaultBranch(f.dir, "origin", { trunk: "a".repeat(40) }), "trunk")
  assert.equal(defaultBranch(f.dir, "origin", {}), "")
})

test("remotes, tips, ancestry and resolving read the repository", () => {
  const f = fixture()
  f.git("remote", "set-url", "--push", "origin", "git@example.com:o/r.git")
  assert.deepEqual(remotes(f.dir), [{ name: "origin", url: f.remote, pushUrl: "git@example.com:o/r.git" }])
  const first = f.git("rev-parse", "HEAD~1")
  const head = f.git("rev-parse", "HEAD")
  f.git("checkout", "-q", "--detach", "origin/other")
  const tips = localTips(f.dir)
  assert.deepEqual([...tips].sort(), [head, f.git("rev-parse", "HEAD")].sort())
  assert.equal(isAncestor(f.dir, first, head), true)
  assert.equal(isAncestor(f.dir, head, first), false)
  assert.equal(isAncestor(f.dir, "a".repeat(40), head), false)
  assert.equal(resolve(f.dir, "main"), head)
  assert.equal(resolve(f.dir, "nope"), null)
  assert.equal(topLevel(f.dir), topLevel(f.dir + "/."))
})

test("a shallow clone names the commits it stops at", () => {
  const full = fixture()
  assert.deepEqual(shallowCommits(full.dir), [])
  const shallow = fixture({ clone: "shallow" })
  assert.deepEqual(shallowCommits(shallow.dir), [shallow.git("rev-parse", "HEAD")])
  const single = fixture({ clone: "single-branch" })
  assert.deepEqual(Object.keys(remoteRefs(single.dir, "origin")), ["main"])
})

test("git run by the plugin ignores a hook's GIT_DIR and never prompts", () => {
  const f = fixture()
  const want = topLevel(f.dir)
  assert.ok(want)
  const before = process.env.GIT_DIR
  process.env.GIT_DIR = "/nowhere"
  try {
    assert.equal(topLevel(f.dir), want)
    assert.equal(commits(f.dir, ["HEAD"], [], 1).length, 1)
  } finally {
    if (before === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = before
  }
  const env = gitEnv({ GIT_DIR: "x", GIT_WORK_TREE: "x", GIT_INDEX_FILE: "x", GIT_PREFIX: "x", KEEP: "1", LC_ALL: "de" })
  assert.deepEqual(env, { KEEP: "1", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", LC_ALL: "C" })
})
