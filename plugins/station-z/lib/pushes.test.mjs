// Run with: node --test plugins/station-z/lib/pushes.test.mjs
import assert from "node:assert/strict"
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fixture } from "./gittest.mjs"
import { defaultBranch } from "./git.mjs"
import { dryRun, findPushes, hookRecords, mentionsPush, pushDirectory, pushedCommits, snapshot } from "./pushes.mjs"

// The fixtures pin the committer date, and git stamps reflog entries with it.
// Here reflog times must be real, since findPushes compares them with now.
delete process.env.GIT_COMMITTER_DATE

const main = (f, snap) => defaultBranch(f.dir, "origin", snap.refs)

test("mentionsPush sees a git push through options, and dryRun a dry run", () => {
  assert.ok(mentionsPush("git push origin main"))
  assert.ok(mentionsPush("cd x && git -C repo push -u origin b"))
  assert.ok(mentionsPush("git --no-pager push"))
  assert.ok(!mentionsPush("git pull"))
  assert.ok(!mentionsPush("echo pushing"))
  assert.ok(dryRun("git push --dry-run origin main"))
  assert.ok(dryRun("git push -n origin main"))
  assert.ok(!dryRun("git push origin main"))
  assert.ok(!dryRun("git push origin main && ls -n"))
})

test("pushDirectory follows a leading cd and git -C, as the shell and git do", () => {
  assert.equal(pushDirectory("git push origin main", "/w"), "/w")
  assert.equal(pushDirectory("cd app && git push", "/w"), "/w/app")
  assert.equal(pushDirectory("cd /srv/app; git push", "/w"), "/srv/app")
  assert.equal(pushDirectory('cd "my app" && git push', "/w"), "/w/my app")
  assert.equal(pushDirectory("cd ~/code && git push", "/w", "/home/ada"), "/home/ada/code")
  assert.equal(pushDirectory("git -C ../app push -u origin b", "/w/x"), "/w/app")
  assert.equal(pushDirectory("cd app && git -C sub push", "/w"), "/w/app/sub")
  assert.equal(pushDirectory("cd - && git push", "/w"), "/w")
  // A cd after the push doesn't move it.
  assert.equal(pushDirectory("git push && cd /", "/w"), "/w")
})

test("a push of a new Task branch is found with its own commits", () => {
  const f = fixture()
  const snap = snapshot(f.dir, "origin")
  f.git("checkout", "-q", "-b", "sz-12-x")
  const one = f.commit("one", { "1.txt": "1\n" })
  const two = f.commit("two", { "2.txt": "2\n" })
  const done = f.run("push", "-u", "origin", "sz-12-x")
  const found = findPushes(snap, { output: done.stderr })
  assert.equal(found.length, 1)
  assert.equal(found[0].branch, "sz-12-x")
  assert.equal(found[0].before, null)
  assert.equal(found[0].after, two)
  assert.equal(found[0].forced, false)
  assert.match(found[0].pushed_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  const sent = pushedCommits(snap, found[0], main(f, snap))
  assert.deepEqual(sent.commits.map((c) => c.sha), [one, two])
  assert.equal(sent.total, 2)
})

test("a second push sends only what's new", () => {
  const f = fixture()
  f.git("checkout", "-q", "-b", "sz-12-x")
  f.commit("one", { "1.txt": "1\n" })
  f.run("push", "-u", "origin", "sz-12-x")
  const snap = snapshot(f.dir, "origin")
  const first = snap.refs["sz-12-x"]
  const two = f.commit("two", { "2.txt": "2\n" })
  const done = f.run("push", "origin", "sz-12-x")
  const [push] = findPushes(snap, { output: done.stderr })
  assert.equal(push.before, first)
  assert.equal(push.after, two)
  assert.deepEqual(pushedCommits(snap, push, main(f, snap)).commits.map((c) => c.sha), [two])
})

test("a push the previous command made, a moment earlier, isn't counted again", () => {
  const f = fixture()
  // A fetch leaves an older reflog entry behind the two pushes.
  f.pushElsewhere("main", "elsewhere")
  f.git("pull", "-q", "--ff-only", "origin", "main")
  f.commit("first", { "a.txt": "a\n" })
  f.run("push", "origin", "main")
  const snap = snapshot(f.dir, "origin")
  const first = snap.refs.main
  const second = f.commit("second", { "b.txt": "b\n" })
  const done = f.run("push", "origin", "main")
  const [push] = findPushes(snap, { output: done.stderr })
  assert.equal(push.before, first)
  assert.equal(push.after, second)
  assert.deepEqual(pushedCommits(snap, push, main(f, snap)).commits.map((c) => c.sha), [second])
})

test("a forced push is reported forced, with all the branch's own commits", () => {
  const f = fixture()
  f.git("checkout", "-q", "-b", "sz-12-x")
  f.commit("one", { "1.txt": "1\n" })
  f.run("push", "-u", "origin", "sz-12-x")
  const snap = snapshot(f.dir, "origin")
  f.git("reset", "-q", "--hard", "origin/main")
  const redo = f.commit("redo", { "r.txt": "r\n" })
  const done = f.run("push", "--force", "origin", "sz-12-x")
  const [push] = findPushes(snap, { output: done.stderr })
  assert.equal(push.forced, true)
  assert.equal(push.after, redo)
  assert.equal(push.before, snap.refs["sz-12-x"])
  assert.deepEqual(pushedCommits(snap, push, main(f, snap)).commits.map((c) => c.sha), [redo])
})

test("a push to main sends only the new commits", () => {
  const f = fixture()
  const snap = snapshot(f.dir, "origin")
  const one = f.commit("one", { "1.txt": "1\n" })
  const done = f.run("push", "origin", "main")
  const [push] = findPushes(snap, { output: done.stderr })
  assert.equal(push.branch, "main")
  assert.equal(push.before, snap.refs.main)
  assert.deepEqual(pushedCommits(snap, push, "main").commits.map((c) => c.sha), [one])
})

test("two pushes in one command make one push from the first before to the last after", () => {
  const f = fixture()
  const snap = snapshot(f.dir, "origin")
  f.commit("one", { "1.txt": "1\n" })
  f.run("push", "origin", "main")
  const two = f.commit("two", { "2.txt": "2\n" })
  f.run("push", "origin", "main")
  const found = findPushes(snap)
  assert.equal(found.length, 1)
  assert.equal(found[0].before, snap.refs.main)
  assert.equal(found[0].after, two)
})

test("a refused push, a dry run and an up-to-date push find nothing", () => {
  const f = fixture()
  f.pushElsewhere("main", "elsewhere")
  f.commit("mine", { "m.txt": "m\n" })
  let snap = snapshot(f.dir, "origin")
  const refused = f.run("push", "origin", "main")
  assert.notEqual(refused.status, 0)
  assert.deepEqual(findPushes(snap, { output: refused.stderr }), [])

  f.git("fetch", "-q", "origin")
  f.git("reset", "-q", "--hard", "origin/main")
  f.commit("next", { "n.txt": "n\n" })
  snap = snapshot(f.dir, "origin")
  const dry = f.run("push", "--dry-run", "origin", "main")
  assert.deepEqual(findPushes(snap, { output: dry.stderr, command: "git push --dry-run origin main" }), [])

  f.run("push", "origin", "main")
  snap = snapshot(f.dir, "origin")
  const again = f.run("push", "origin", "main")
  assert.deepEqual(findPushes(snap, { output: again.stderr }), [])
})

test("a fetch in the same command isn't a push", () => {
  const f = fixture()
  const snap = snapshot(f.dir, "origin")
  f.pushElsewhere("sz-9-z", "far away")
  f.git("fetch", "-q", "origin")
  assert.deepEqual(findPushes(snap), [])
})

test("a new branch pushed from a single-branch clone is read from git's summary", () => {
  const f = fixture({ clone: "single-branch" })
  const snap = snapshot(f.dir, "origin")
  f.git("checkout", "-q", "-b", "sz-12-x")
  const tip = f.commit("one", { "1.txt": "1\n" })
  const done = f.run("push", "-u", "origin", "sz-12-x")
  assert.equal(done.status, 0)
  assert.deepEqual(findPushes(snap), [])
  const [push] = findPushes(snap, { output: done.stderr })
  assert.equal(push.branch, "sz-12-x")
  assert.equal(push.before, null)
  assert.equal(push.after, tip)
  assert.equal(push.forced, false)
})

test("a summary line under another remote's To line is ignored", () => {
  const f = fixture({ clone: "single-branch" })
  const snap = snapshot(f.dir, "origin")
  const output = "To https://example.com/other/repo.git\n * [new branch]      sz-1 -> sz-1\n"
  assert.deepEqual(findPushes(snap, { output }), [])
})

test("a shallow clone never reports its boundary commit", () => {
  const f = fixture({ clone: "shallow" })
  const snap = snapshot(f.dir, "origin")
  f.git("fetch", "-q", "--depth", "1", "origin", "other")
  f.git("checkout", "-q", "-b", "sz-13-y", "FETCH_HEAD")
  const tip = f.commit("mine", { "mine.txt": "m\n" })
  const done = f.run("push", "-u", "origin", "sz-13-y")
  assert.equal(done.status, 0)
  const [push] = findPushes(snap, { output: done.stderr })
  assert.equal(push.after, tip)
  const sent = pushedCommits(snap, push, main(f, snap))
  assert.deepEqual(sent.commits.map((c) => c.sha), [tip])
  assert.equal(sent.total, 1)
})

test("a push followed by a fetch in one command reports only the push", () => {
  const f = fixture()
  // A teammate's branch we already track, so the fetch prints an update line
  // ("abc..def name -> origin/name") whose new sha resolves locally.
  f.pushElsewhere("sz-121-teammate-work", "first")
  f.git("fetch", "-q", "origin")
  const snap = snapshot(f.dir, "origin")
  f.commit("one", { "1.txt": "1\n" })
  const pushed = f.run("push", "origin", "main")
  f.pushElsewhere("sz-121-teammate-work", "second")
  const fetched = f.run("fetch", "origin")
  const found = findPushes(snap, { output: pushed.stderr + fetched.stderr })
  assert.deepEqual(found.map((p) => p.branch), ["main"])
})

test("two summary lines for one branch make one push", () => {
  const f = fixture({ clone: "single-branch" })
  const snap = snapshot(f.dir, "origin")
  f.git("checkout", "-q", "-b", "sz-12-x")
  f.commit("one", { "1.txt": "1\n" })
  const first = f.run("push", "-u", "origin", "sz-12-x")
  const firstTip = f.git("rev-parse", "HEAD")
  const two = f.commit("two", { "2.txt": "2\n" })
  const second = f.run("push", "origin", "sz-12-x")
  const found = findPushes(snap, { output: first.stderr + second.stderr })
  assert.equal(found.length, 1)
  assert.equal(found[0].before, null)
  assert.equal(found[0].after, two)
  assert.notEqual(found[0].after, firstTip)
})

test("a summary line whose old sha is unknown keeps before null", () => {
  const f = fixture({ clone: "single-branch" })
  const snap = snapshot(f.dir, "origin")
  const head = f.git("rev-parse", "HEAD")
  const output = `To ${f.remote}\n   deadbee..${head.slice(0, 7)}  main -> sz-5\n`
  const [push] = findPushes(snap, { output })
  assert.equal(push.before, null)
  assert.equal(push.after, head)
})

test("a forced summary line is forced, and a forced tag update is no branch", () => {
  const f = fixture({ clone: "single-branch" })
  const snap = snapshot(f.dir, "origin")
  const head = f.git("rev-parse", "HEAD")
  const prev = f.git("rev-parse", "HEAD~1")
  const forced = `To ${f.remote}\n + ${prev.slice(0, 7)}...${head.slice(0, 7)} main -> sz-5 (forced update)\n`
  assert.equal(findPushes(snap, { output: forced })[0].forced, true)

  f.git("tag", "v1", prev)
  f.run("push", "origin", "v1")
  f.git("tag", "-f", "v1", head)
  const done = f.run("push", "-f", "origin", "v1")
  assert.match(done.stderr, /\+ .* v1 -> v1/)
  assert.deepEqual(findPushes(snap, { output: done.stderr }), [])
})

test("a ref with no reflog counts as pushed only without contradicting output", () => {
  const f = fixture()
  f.git("config", "core.logAllRefUpdates", "false")
  let snap = snapshot(f.dir, "origin")
  f.commit("one", { "1.txt": "1\n" })
  const pushed = f.run("push", "origin", "main")
  assert.deepEqual(findPushes(snap, { output: pushed.stderr }).map((p) => p.branch), ["main"])
  assert.deepEqual(findPushes(snap).map((p) => p.branch), ["main"])

  // A pull moves origin/main to a commit that is also a local tip.
  snap = snapshot(f.dir, "origin")
  f.pushElsewhere("main", "theirs")
  const pulled = f.run("pull", "-q", "--ff-only", "origin", "main")
  assert.deepEqual(findPushes(snap, { output: pulled.stderr + "From somewhere\n * branch main -> FETCH_HEAD\n" }), [])
})

test("a To line naming the same remote another way still matches", () => {
  const f = fixture({ clone: "single-branch" })
  f.git("remote", "set-url", "origin", "https://user:secret@github.com/acme/app.git")
  const snap = snapshot(f.dir, "origin")
  const head = f.git("rev-parse", "HEAD")
  for (const to of ["https://github.com/acme/app.git", "git@github.com:acme/app.git"]) {
    const output = `To ${to}\n * [new branch]      main -> sz-7\n`
    assert.deepEqual(findPushes(snap, { output }).map((p) => [p.branch, p.after]), [["sz-7", head]])
  }
  assert.deepEqual(findPushes(snap, { output: "To https://github.com/acme/other.git\n * [new branch]      main -> sz-7\n" }), [])
})

test("null output doesn't throw", () => {
  const f = fixture()
  assert.deepEqual(findPushes(snapshot(f.dir, "origin"), { output: null }), [])
})

const BLOCK = "# >>> Station Z: records what you push (stationz setup --remove takes this out)\n"
  + 'if [ -x "/nowhere/stationz" ]; then "/nowhere/stationz" hook pre-push "$@"; fi\n# <<< Station Z\n'

function binWith(name) {
  const bin = mkdtempSync(join(tmpdir(), "station-z-bin-"))
  if (name) {
    writeFileSync(join(bin, name), "#!/bin/sh\n")
    chmodSync(join(bin, name), 0o755)
  }
  return bin
}

test("a repository the stationz hook records is left to it", () => {
  const withStationz = { PATH: binWith("stationz") }
  const without = { PATH: binWith() }

  const f = fixture()
  assert.equal(hookRecords(f.dir, withStationz), false)
  const hook = join(f.dir, ".git", "hooks", "pre-push")
  writeFileSync(hook, `#!/bin/sh\n${BLOCK}`)
  chmodSync(hook, 0o755)
  assert.equal(hookRecords(f.dir, withStationz), true)
  assert.equal(hookRecords(f.dir, without), false)

  // A committed husky hook counts only where husky is installed.
  const h = fixture()
  mkdirSync(join(h.dir, ".husky", "_"), { recursive: true })
  writeFileSync(join(h.dir, ".husky", "pre-push"), BLOCK)
  assert.equal(hookRecords(h.dir, withStationz), false)
  h.git("config", "core.hooksPath", ".husky/_")
  assert.equal(hookRecords(h.dir, without), false)
  assert.equal(hookRecords(h.dir, withStationz), true)

  // The path inside the block counts when it is executable.
  const real = join(binWith("stationz"), "stationz")
  writeFileSync(join(h.dir, ".husky", "pre-push"), BLOCK.replace("/nowhere/stationz", real).replace("/nowhere/stationz", real))
  assert.equal(hookRecords(h.dir, without), true)

  // lefthook-local.yml counts only where lefthook's shim is the pre-push hook.
  const l = fixture()
  assert.equal(hookRecords(l.dir, withStationz), false)
  writeFileSync(join(l.dir, "lefthook-local.yml"), BLOCK)
  assert.equal(hookRecords(l.dir, withStationz), false)
  installLefthook(l.dir)
  assert.equal(hookRecords(l.dir, without), false)
  assert.equal(hookRecords(l.dir, withStationz), true)

  // core.hooksPath, relative to the root.
  const c = fixture()
  mkdirSync(join(c.dir, "myhooks"))
  writeFileSync(join(c.dir, "myhooks", "pre-push"), BLOCK)
  c.git("config", "core.hooksPath", "myhooks")
  assert.equal(hookRecords(c.dir, withStationz), true)
})

test("core.hooksPath is read as a path, so ~ is expanded as the CLI does", () => {
  const home = mkdtempSync(join(tmpdir(), "station-z-home-"))
  mkdirSync(join(home, "hooks"))
  writeFileSync(join(home, "hooks", "pre-push"), BLOCK)
  const f = fixture()
  f.git("config", "core.hooksPath", "~/hooks")
  const was = process.env.HOME
  process.env.HOME = home
  try {
    assert.equal(hookRecords(f.dir, { PATH: binWith("stationz") }), true)
  } finally {
    process.env.HOME = was
  }
})

function installLefthook(dir) {
  const shim = join(dir, ".git", "hooks", "pre-push")
  writeFileSync(shim, "#!/bin/sh\nlefthook run pre-push \"$@\"\n")
  chmodSync(shim, 0o755)
}

test("the lefthook block names the CLI in its run line", () => {
  const real = join(binWith("stationz"), "stationz")
  const run = (path) => "# >>> Station Z: records what you push (stationz setup --remove takes this out)\n"
    + `pre-push:\n  commands:\n    stationz:\n      run: '"${path}" hook pre-push {1} {2} </dev/null >/dev/null 2>&1 || true'\n# <<< Station Z\n`
  const l = fixture()
  installLefthook(l.dir)
  writeFileSync(join(l.dir, "lefthook-local.yml"), run(real))
  assert.equal(hookRecords(l.dir, { PATH: binWith() }), true)
  writeFileSync(join(l.dir, "lefthook-local.yml"), run("/nowhere/stationz"))
  assert.equal(hookRecords(l.dir, { PATH: binWith() }), false)
  // A single quote in the path is doubled inside the YAML string.
  const odd = join(mkdtempSync(join(tmpdir(), "station-z-it's-")), "stationz")
  writeFileSync(odd, "#!/bin/sh\n")
  chmodSync(odd, 0o755)
  writeFileSync(join(l.dir, "lefthook-local.yml"), run(odd.replaceAll("'", "''")))
  assert.equal(hookRecords(l.dir, { PATH: binWith() }), true)
})

test("a push of more commits than the limit is cut, and the total stays whole", () => {
  const f = fixture()
  const snap = snapshot(f.dir, "origin")
  f.git("checkout", "-q", "-b", "big")
  for (let i = 0; i < 60; i++) f.commit(`c${i}`, { [`f${i}.txt`]: `${i}\n` })
  const done = f.run("push", "-u", "origin", "big")
  const [found] = findPushes(snap, { output: done.stderr })
  const sent = pushedCommits(snap, found, main(f, snap))
  assert.equal(sent.total, 60)
  assert.equal(sent.commits.length, 50)
})

test("a push summary of many branches resolves only those not already found", () => {
  const f = fixture()
  const snap = snapshot(f.dir, "origin")
  for (let i = 0; i < 3; i++) {
    f.git("checkout", "-q", "-b", `b${i}`, "main")
    f.commit(`b${i}`, { [`b${i}.txt`]: "x\n" })
  }
  const done = f.run("push", "origin", "--all")
  const found = findPushes(snap, { output: done.stderr })
  assert.deepEqual(found.map((p) => p.branch).sort(), ["b0", "b1", "b2"])
})
