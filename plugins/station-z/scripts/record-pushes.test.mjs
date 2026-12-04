// Run with: node --test plugins/station-z/scripts/record-pushes.test.mjs
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { fixture } from "../lib/gittest.mjs"
import { handle } from "./record-pushes.mjs"

// The fixtures pin the committer date, which git also stamps on reflog entries.
delete process.env.GIT_COMMITTER_DATE

const here = dirname(fileURLToPath(import.meta.url))
const REFUSED = "SZ has no repository linked, so it records no pushes. Link it in Station Z first."

function setup({ link = true } = {}) {
  const f = fixture()
  if (link) writeFileSync(join(f.dir, ".station-z.json"), '{"project":"SZ"}')
  const tmp = mkdtempSync(join(tmpdir(), "station-z-hook-"))
  const home = mkdtempSync(join(tmpdir(), "station-z-home-"))
  // No stationz on PATH, so no git hook records for us.
  const env = { ...process.env, TMPDIR: tmp, STATION_Z_HOME: home, PATH: mkdtempSync(join(tmpdir(), "station-z-bin-")) }
  let n = 0
  const event = (name, extra) => ({
    hook_event_name: name, session_id: "sess-1", tool_use_id: "use-1", cwd: f.dir, ...extra,
  })
  const bash = (name, command, extra = {}) => handle(event(name, { tool_name: "Bash", tool_input: { command }, ...extra }), env)
  return { f, env, tmp, bash, event, next: () => ++n }
}

test("a push in a linked repository asks the agent to record it", () => {
  const { f, bash } = setup()
  assert.equal(bash("PreToolUse", "git push -u origin sz-1"), null)
  f.git("checkout", "-q", "-b", "sz-1")
  const sha = f.commit("work", { "w.txt": "w\n" })
  const done = f.run("push", "-u", "origin", "sz-1")
  const answer = JSON.parse(bash("PostToolUse", "git push -u origin sz-1", {
    tool_response: { stdout: done.stdout, stderr: done.stderr },
  }))
  assert.equal(answer.hookSpecificOutput.hookEventName, "PostToolUse")
  const text = answer.hookSpecificOutput.additionalContext
  const args = JSON.parse(text.split("\n").at(-1))
  assert.equal(args.project, "SZ")
  assert.equal(args.pushes[0].after, sha)
})

test("a push whose command then fails still asks, as PostToolUseFailure", () => {
  const { f, bash } = setup()
  bash("PreToolUse", "git push -u origin sz-2 && false")
  f.git("checkout", "-q", "-b", "sz-2")
  const sha = f.commit("work", { "w.txt": "w\n" })
  const done = f.run("push", "-u", "origin", "sz-2")
  const answer = JSON.parse(bash("PostToolUseFailure", "git push -u origin sz-2 && false", { error: done.stderr }))
  assert.equal(answer.hookSpecificOutput.hookEventName, "PostToolUseFailure")
  const args = JSON.parse(answer.hookSpecificOutput.additionalContext.split("\n").at(-1))
  assert.equal(args.pushes[0].after, sha)
})

test("a command that only mentions git push gets no note", () => {
  const { bash } = setup()
  bash("PreToolUse", 'echo "git push"')
  assert.equal(bash("PostToolUse", 'echo "git push"', { tool_response: { stdout: "git push\n", stderr: "" } }), null)
})

test("an unlinked repository, or one the stationz hook records, gets nothing", () => {
  const unlinked = setup({ link: false })
  unlinked.bash("PreToolUse", "git push origin main")
  unlinked.f.commit("x", { "x.txt": "x\n" })
  unlinked.f.run("push", "origin", "main")
  assert.equal(unlinked.bash("PostToolUse", "git push origin main"), null)

  const { f, env, bash } = setup()
  const bin = mkdtempSync(join(tmpdir(), "station-z-bin-"))
  writeFileSync(join(bin, "stationz"), "#!/bin/sh\n")
  chmodSync(join(bin, "stationz"), 0o755)
  const hook = join(f.dir, ".git", "hooks", "pre-push")
  writeFileSync(hook, "#!/bin/sh\n# >>> Station Z: records what you push (stationz setup --remove takes this out)\nstationz hook pre-push\n# <<< Station Z\n")
  chmodSync(hook, 0o755)
  env.PATH = bin
  bash("PreToolUse", "git push origin main")
  f.commit("y", { "y.txt": "y\n" })
  f.run("push", "origin", "main")
  assert.equal(bash("PostToolUse", "git push origin main"), null)
})

test("a refused remote isn't asked about again this session", () => {
  const { f, bash, event, env } = setup()
  const remote = f.git("remote", "get-url", "origin")
  assert.equal(handle(event("PostToolUseFailure", {
    tool_name: "mcp__station-z__record_commits", tool_input: { project: "SZ", remote }, error: REFUSED,
  }), env), null)
  bash("PreToolUse", "git push origin main")
  f.commit("z", { "z.txt": "z\n" })
  const done = f.run("push", "origin", "main")
  assert.equal(bash("PostToolUse", "git push origin main", { tool_response: { stdout: "", stderr: done.stderr } }), null)
})

test("the wrapper is silent without node and on bad input", () => {
  const script = join(here, "record-pushes.sh")
  const run = (input, env) => spawnSync("/bin/bash", [script], { input, env, encoding: "utf8" })
  const emptyPath = mkdtempSync(join(tmpdir(), "station-z-bin-"))
  // bash itself is found by absolute path; the wrapper needs only grep, sed and awk.
  const tools = mkdtempSync(join(tmpdir(), "station-z-tools-"))
  for (const name of ["grep", "sed", "awk", "cat", "dirname"]) {
    const found = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim()
    if (found) spawnSync("ln", ["-s", found, join(tools, name)])
  }
  const sample = JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Bash", session_id: "s", tool_input: { command: "git push" } })
  for (const [input, env] of [
    [sample, { PATH: tools }],
    [sample, { PATH: emptyPath }],
    ["not json push", process.env],
  ]) {
    const done = run(input, env)
    assert.equal(done.status, 0)
    assert.equal(done.stdout, "")
  }
  assert.equal(run("nothing to see", process.env).status, 0)
})

test("hooks.json runs the wrapper before and after Bash, and after record_commits", () => {
  const hooks = JSON.parse(readFileSync(join(here, "..", "hooks", "hooks.json"), "utf8")).hooks
  const command = "\"${CLAUDE_PLUGIN_ROOT}/scripts/record-pushes.sh\""
  const ours = (event) => hooks[event].filter((entry) => entry.hooks.some((h) => h.command === command))
  const [pre] = ours("PreToolUse")
  assert.equal(pre.matcher, "^Bash$")
  assert.equal(pre.hooks[0].timeout, 10)
  for (const event of ["PostToolUse", "PostToolUseFailure"]) {
    const [entry] = ours(event)
    assert.equal(entry.matcher, "^(Bash|mcp__.*__record_commits)$")
    assert.equal(entry.hooks[0].timeout, 30)
  }
})

const STATIONZ_BLOCK = "#!/bin/sh\n# >>> Station Z: records what you push (stationz setup --remove takes this out)\n: stationz hook pre-push\n# <<< Station Z\n"

function withStationzHook(f, env) {
  const bin = mkdtempSync(join(tmpdir(), "station-z-bin-"))
  writeFileSync(join(bin, "stationz"), "#!/bin/sh\n")
  chmodSync(join(bin, "stationz"), 0o755)
  const hook = join(f.dir, ".git", "hooks", "pre-push")
  writeFileSync(hook, STATIONZ_BLOCK)
  chmodSync(hook, 0o755)
  env.PATH = bin
}

test("a link from linked-repositories still gets a note where the CLI hook is installed", () => {
  const { f, env, bash } = setup({ link: false })
  const remote = f.git("remote", "get-url", "origin")
  // The linked-repositories file names a remote as host/path; use a url form of the local path.
  f.git("remote", "set-url", "origin", "https://example.test/acme/shop.git")
  f.git("remote", "set-url", "--push", "origin", remote)
  mkdirSync(join(env.STATION_Z_HOME, ".station-z"), { recursive: true })
  writeFileSync(join(env.STATION_Z_HOME, ".station-z", "linked-repositories"), "example.test/acme/shop\tSZ\t\n")
  withStationzHook(f, env)
  bash("PreToolUse", "git push origin main")
  f.commit("y", { "y.txt": "y\n" })
  const done = f.run("push", "origin", "main")
  const answer = bash("PostToolUse", "git push origin main", { tool_response: { stdout: "", stderr: done.stderr } })
  assert.ok(answer)
})

test("a push followed by cd still gets its note, and the snapshot is removed", () => {
  const { f, tmp, bash, event, env } = setup()
  bash("PreToolUse", "git push -u origin sz-3 && cd /")
  f.git("checkout", "-q", "-b", "sz-3")
  f.commit("work", { "w.txt": "w\n" })
  const done = f.run("push", "-u", "origin", "sz-3")
  const answer = handle(event("PostToolUse", {
    tool_name: "Bash", tool_input: { command: "git push -u origin sz-3 && cd /" }, cwd: "/",
    tool_response: { stdout: "", stderr: done.stderr },
  }), env)
  assert.ok(answer)
  assert.ok(!existsSync(join(tmp, "station-z", "sess-1", "push-use-1.json")))
})

test("a tool_response that is a string is read as the output", () => {
  const { f, bash } = setup()
  bash("PreToolUse", "git push -u origin sz-4")
  f.git("checkout", "-q", "-b", "sz-4")
  f.commit("work", { "w.txt": "w\n" })
  const done = f.run("push", "-u", "origin", "sz-4")
  // Hide the reflog evidence: only the summary names the branch.
  const answer = bash("PostToolUse", "git push -u origin sz-4", { tool_response: done.stderr })
  assert.ok(answer)
})

test("a session id of dots makes no state outside the station-z folder", () => {
  const { f, tmp, event, env } = setup()
  for (const id of ["..", "."]) {
    handle({ ...event("PreToolUse", { tool_name: "Bash", tool_input: { command: "git push origin main" } }), session_id: id }, env)
  }
  assert.ok(!existsSync(join(tmp, "push-use-1.json")))
  assert.ok(!existsSync(join(tmp, "station-z", "push-use-1.json")))
})

test("a push run in another folder with cd or git -C is snapshotted there", () => {
  for (const command of ["cd clone && git push -u origin sz-5", "git -C clone push -u origin sz-5"]) {
    const { f, event, env } = setup()
    const parent = dirname(f.dir)
    assert.equal(basename(f.dir), "clone")
    const call = (name, extra) => handle(event(name, { tool_name: "Bash", tool_input: { command }, cwd: parent, ...extra }), env)
    call("PreToolUse")
    f.git("checkout", "-q", "-b", "sz-5")
    const sha = f.commit("work", { "w.txt": "w\n" })
    const done = f.run("push", "-u", "origin", "sz-5")
    const answer = call("PostToolUse", { tool_response: { stdout: "", stderr: done.stderr } })
    assert.ok(answer, command)
    const args = JSON.parse(JSON.parse(answer).hookSpecificOutput.additionalContext.split("\n").at(-1))
    assert.equal(args.pushes[0].after, sha)
  }
})

test("a snapshot whose command never finished is dropped after ten minutes", () => {
  const { tmp, bash, event, env } = setup()
  bash("PreToolUse", "git push origin main")
  const old = join(tmp, "station-z", "sess-1", "push-use-1.json")
  assert.ok(existsSync(old))
  const past = (Date.now() - 11 * 60 * 1000) / 1000
  utimesSync(old, past, past)
  handle(event("PreToolUse", { tool_name: "Bash", tool_input: { command: "git push origin main" }, tool_use_id: "use-2" }), env)
  assert.ok(!existsSync(old))
  assert.ok(existsSync(join(tmp, "station-z", "sess-1", "push-use-2.json")))
})
