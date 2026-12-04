// Run with: node --test plugins/station-z/opencode/server.test.js
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import plugin, {
  HEADER,
  SERVER,
  VERSION,
  adapt,
  connect,
  designApp,
  designHandedOff,
  designNote,
  designStarted,
  githubRepository,
  handedOff,
  handOffNote,
  openedPullRequest,
  repositoryLink,
  sessionNote,
  skills,
  PUSH_TTL_MS,
} from "./server.js"
import { fixture } from "../lib/gittest.mjs"

// The fixtures pin the committer date, and git stamps reflog entries with it.
// Here reflog times must be real, since pushes are found by comparing them with now.
delete process.env.GIT_COMMITTER_DATE

// Keep the developer's own git config (url.insteadOf, say) out of these tests.
const emptyConfig = join(mkdtempSync(join(tmpdir(), "station-z-gitconfig-")), "config")
writeFileSync(emptyConfig, "")
process.env.GIT_CONFIG_GLOBAL = emptyConfig
process.env.GIT_CONFIG_NOSYSTEM = "1"

function repository(files = {}, branch = "main") {
  const directory = mkdtempSync(join(tmpdir(), "station-z-opencode-"))
  const git = (...args) => execFileSync("git", ["-C", directory, ...args], { stdio: "ignore" })
  git("init", "-q", "-b", branch)
  for (const [name, content] of Object.entries(files)) writeFileSync(join(directory, name), content)
  return directory
}

function editor(servers = {}) {
  return {
    servers,
    get: (name) => servers[name],
    set: (name, config) => (servers[name] = config),
    update: (name, change) => change(servers[name]),
  }
}

test("names the same release as the Claude Code plugin", () => {
  const manifest = JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8"))
  assert.equal(VERSION, manifest.version)
  assert.equal(plugin.id, "station-z")
})

test("connects Station Z, naming the plugin release", () => {
  const servers = editor()
  connect(servers, "https://api.stationz.app")
  assert.deepEqual(servers.servers[SERVER], {
    type: "remote",
    url: "https://api.stationz.app/mcp",
    headers: { [HEADER]: VERSION },
  })
})

test("a station-z server of the person's own keeps its address and gains the release", () => {
  const servers = editor({ [SERVER]: { type: "remote", url: "http://localhost:3000/mcp", headers: { A: "b" } } })
  connect(servers, "https://api.stationz.app")
  assert.equal(servers.servers[SERVER].url, "http://localhost:3000/mcp")
  assert.deepEqual(servers.servers[SERVER].headers, { A: "b", [HEADER]: VERSION })
})

test("is silent outside a repository linked to a Project", () => {
  assert.equal(repositoryLink(repository()), null)
  assert.equal(repositoryLink(repository({ ".station-z.json": "not json" })), null)
  assert.equal(repositoryLink(mkdtempSync(join(tmpdir(), "station-z-plain-"))), null)
})

test("finds the Project of a repository without the file from its GitHub remote", () => {
  const directory = repository()
  execFileSync("git", ["-C", directory, "remote", "add", "origin", "git@github.com:Acme/Shop.git"])
  const home = mkdtempSync(join(tmpdir(), "station-z-home-"))
  assert.equal(repositoryLink(directory, home), null)
  mkdirSync(join(home, ".station-z"))
  writeFileSync(join(home, ".station-z", "linked-repositories"), "other/repo\tOR\t\nacme/shop\tshop\tAcme\n")
  assert.deepEqual(repositoryLink(directory, home), { project: "SHOP", company: "Acme", branch: "main", remoteName: "origin", source: "linked" })
  writeFileSync(join(directory, ".station-z.json"), '{ "project": "tg" }')
  assert.equal(repositoryLink(directory, home).project, "TG")
})

test("reads owner and name from GitHub remotes only", () => {
  assert.equal(githubRepository("https://github.com/acme/shop.git"), "acme/shop")
  assert.equal(githubRepository("ssh://git@github.com/acme/shop"), "acme/shop")
  assert.equal(githubRepository("git@github.com:acme/shop.git"), "acme/shop")
  assert.equal(githubRepository("git@gitlab.com:acme/shop.git"), null)
  assert.equal(githubRepository(""), null)
})

test("tells the agent the Project, and the Task a branch names", () => {
  const onTrunk = repositoryLink(repository({ ".station-z.json": '{ "project": "sz" }' }))
  assert.deepEqual(onTrunk, { project: "SZ", company: "", branch: "main", remoteName: "", source: "file" })
  const note = sessionNote(onTrunk)
  assert.match(note, /^Station Z: this repository belongs to Station Z Project SZ\.$/m)
  assert.match(note, /station-z-track-work skill/)
  assert.doesNotMatch(note, /current branch/)

  const linked = sessionNote({ project: "SZ", company: "Blinq", branch: "feature/sz-57-tidy-logger" })
  assert.match(linked, /in the company "Blinq" \(pass company "Blinq" to every Station Z tool\)/)
  assert.match(linked, /linked to Task SZ-57\. When you start changing code, call start_work with task "SZ-57" and branch "feature\/sz-57-tidy-logger"\./)

  const unlinked = sessionNote({ project: "SZ", company: "", branch: "tidy-logger" })
  assert.match(unlinked, /The current branch is tidy-logger\. Pass it as branch to start_work/)
  // sz-570 names Task 570, and szx-5 names none.
  assert.match(sessionNote({ project: "SZ", company: "", branch: "sz-570" }), /Task SZ-570/)
  assert.match(sessionNote({ project: "SZ", company: "", branch: "szx-5-a" }), /The current branch is szx-5-a\./)
})

test("notices a pull request opened with gh or a GitHub tool", () => {
  const url = "https://github.com/acme/shop/pull/42"
  const shell = { tool: "shell", status: "completed", input: { command: "gh pr create --fill" }, result: { content: [{ type: "text", text: `${url}\n` }] } }
  assert.equal(openedPullRequest(shell), url)
  assert.equal(openedPullRequest({ ...shell, input: { command: "gh pr view" } }), null)
  assert.equal(openedPullRequest({ ...shell, status: "error" }), null)
  assert.equal(openedPullRequest({ tool: "github_create_pull_request", status: "completed", input: {}, result: { output: { html_url: url } } }), url)
  assert.equal(openedPullRequest({ tool: "execute", status: "completed", input: { code: "await tools.github.create_pull_request({})" }, result: { output: url } }), url)
  assert.match(handOffNote(url), /pull request https:\/\/github\.com\/acme\/shop\/pull\/42 is open\. Call the Station Z finish_work tool now/)
})

test("knows when the work was handed off", () => {
  assert.ok(handedOff({ tool: "station-z_finish_work", status: "completed" }))
  assert.ok(handedOff({ tool: "execute", status: "completed", input: { code: "await tools.station_z.finish_work({ task: 'SZ-1' })" } }))
  assert.ok(!handedOff({ tool: "station-z_finish_work", status: "error" }))
  assert.ok(!handedOff({ tool: "execute", status: "completed", input: { code: "await tools.station_z.start_work({})" } }))
})

test("offers the plugin's skills under OpenCode names", () => {
  const byID = Object.fromEntries(skills().map((skill) => [skill.id, skill]))
  assert.deepEqual(Object.keys(byID).sort(), ["station-z-add", "station-z-finish", "station-z-start", "station-z-track-work"])
  const start = byID["station-z-start"]
  assert.match(start.description, /^Start tracking a piece of work in Station Z/)
  assert.ok(!start.content.startsWith("---"))
  assert.match(start.content, /Follow the station-z-track-work skill/)
  assert.doesNotMatch(start.content, /\$ARGUMENTS|station-z:/)
  assert.equal(adapt("Run /plugin configure station-z@station-z"), "Run /plugin configure station-z@station-z")
})

test("notices design in Paper, Figma or Claude Design", () => {
  assert.equal(designApp({ tool: "paper_write_html" }), "Paper")
  assert.equal(designApp({ tool: "figma_get_screenshot" }), null)
  assert.equal(designApp({ tool: "figma_create_frame" }), "Figma")
  assert.equal(designApp({ tool: "claude-design_update_artifact" }), "Claude Design")
  assert.equal(designApp({ tool: "claude_design_write_file" }), "Claude Design")
  assert.equal(designApp({ tool: "station-z_start_work" }), null)
  assert.equal(designApp({ tool: "plugin_paper-desktop_paper_write_html" }), "Paper")
  assert.equal(designApp({ tool: "figma_create_design_system_rules" }), null)
  assert.equal(designApp({ tool: "github_create_paper_issue" }), null)
  assert.equal(designApp({ tool: "newspaper_write_article" }), null)
  assert.equal(designApp({ tool: "shell", input: { command: "update paper" } }), null)
  assert.equal(
    designNote("Paper"),
    "Station Z: you're designing in Paper. If this design is for a card, call start_work with that card and app \"Paper\". If none fits, ask the person whether to track it. Skip this if you already did.",
  )
})

test("knows when design was handed off", () => {
  assert.ok(designHandedOff({ tool: "station-z_finish_work", status: "completed", input: { task: "SZ-9", app: "Paper" } }))
  assert.ok(!designHandedOff({ tool: "station-z_finish_work", status: "completed", input: { task: "SZ-9" } }))
  assert.ok(!designHandedOff({ tool: "station-z_finish_work", status: "error", input: { app: "Paper" } }))
})

test("knows when design was started with an app", () => {
  const started = (input, result = "call finish_work with task SZ-10 and app Paper.") =>
    designStarted({ tool: "station-z_start_work", status: "completed", input, result })
  assert.equal(started({ task: "SZ-9", app: "Paper" }), "Paper")
  assert.equal(started({ task: "SZ-9", app: "claude_design" }), "Claude Design")
  assert.equal(started({ task: "SZ-9" }), null)
  assert.equal(started({ task: "SZ-9", app: "Paper" }, "Design in Paper isn't tracked for SZ. Carry on without Station Z."), null)
  assert.equal(designStarted({ tool: "station-z_start_work", status: "error", input: { app: "Paper" } }), null)
  assert.equal(designStarted({ tool: "station-z_finish_work", status: "completed", input: { app: "Paper" } }), null)
})

test("design already started is not noted again", async () => {
  const directory = repository({ ".station-z.json": '{"project":"SZ"}' })
  const hooks = {}
  await plugin.setup({
    options: {},
    location: { directory },
    mcp: { transform: async () => {} },
    skill: { transform: async () => {} },
    session: { hook: async (name, fn) => (hooks[name] = fn) },
    tool: { hook: async (name, fn) => (hooks[name] = fn) },
  })
  hooks["execute.after"]({ sessionID: "s", tool: "station-z_start_work", status: "completed", input: { task: "SZ-9", app: "Paper" }, result: "ok" })
  hooks["execute.after"]({ sessionID: "s", tool: "paper_write_html", status: "completed", input: {} })
  const event = { sessionID: "s", system: [] }
  hooks.context(event)

  assert.ok(!event.system.some((part) => part.text.includes("you're designing in Paper")))
})

// A linked clone with the plugin set up in it, and the hooks it registered.
async function pushSession(setup = () => {}) {
  const f = fixture()
  writeFileSync(join(f.dir, ".station-z.json"), '{"project":"SZ"}')
  setup(f)
  const hooks = {}
  await plugin.setup({
    options: {},
    location: { directory: f.dir },
    mcp: { transform: async () => {} },
    skill: { transform: async () => {} },
    session: { hook: async (name, fn) => (hooks[name] = fn) },
    tool: { hook: async (name, fn) => (hooks[name] = fn) },
  })
  // V2 events name a call by id, with the tool, input and sessionID.
  const shell = (id, command) => ({ sessionID: "s", id, tool: "shell", input: { command } })
  const push = (id = "c1", branch = "sz-12-x") => {
    const command = `git push -u origin ${branch}`
    hooks["execute.before"](shell(id, command))
    f.git("checkout", "-q", "-b", branch, "main")
    f.commit("one", { "1.txt": "1\n" })
    const done = f.run("push", "-u", "origin", branch)
    hooks["execute.after"]({ ...shell(id, command), status: "completed", result: { output: done.stderr, content: [] } })
  }
  const system = () => {
    const event = { sessionID: "s", system: [] }
    hooks.context(event)
    return event.system.map((part) => part.text).filter((text) => text.includes("record_commits"))
  }
  return { f, hooks, shell, push, system }
}

test("a push in OpenCode is noted once", async () => {
  const { f, push, system } = await pushSession()
  push()
  const first = system()
  assert.equal(first.length, 1)
  assert.match(first[0], /record_commits/)
  assert.ok(first[0].includes(f.git("rev-parse", "HEAD")))
  assert.equal(system().length, 0)
})

// Without a refusal, a push to branch (as the refusal tests make after one) is noted.
async function assertNotedWithoutRefusal(branch) {
  const fresh = await pushSession()
  fresh.push("c2", branch)
  assert.equal(fresh.system().length, 1)
}

test("a refused remote in OpenCode isn't noted again", async () => {
  const { hooks, push, system } = await pushSession()
  push("c1")
  const note = system()[0]
  const sent = JSON.parse(note.split("\n").at(-1))
  hooks["execute.after"]({
    sessionID: "s", id: "r1", tool: "station-z_record_commits", status: "error", input: { remote: sent.remote },
    error: "Station Z records no pushes from this remote.",
  })
  assert.equal(system().length, 0)
  push("c2", "sz-13-y")
  assert.equal(system().length, 0)
  await assertNotedWithoutRefusal("sz-13-y")
})

test("a refusal that arrives as a completed result is remembered too", async () => {
  const { hooks, push, system } = await pushSession()
  push("c1")
  const sent = JSON.parse(system()[0].split("\n").at(-1))
  hooks["execute.after"]({
    sessionID: "s", id: "r1", tool: "station-z_record_commits", status: "completed", input: { remote: sent.remote },
    result: { content: [{ type: "text", text: "Station Z records no pushes from this remote." }], isError: true },
  })
  assert.equal(system().length, 0)
  push("c2", "sz-13-y")
  assert.equal(system().length, 0)
  await assertNotedWithoutRefusal("sz-13-y")
})

test("snapshots of pushes that never finish are not kept without limit", async () => {
  const { f, hooks, shell, system } = await pushSession()
  for (let i = 0; i < 30; i++) hooks["execute.before"](shell(`stuck-${i}`, "git push"))
  // The oldest were dropped: finishing one of them notes nothing, the newest still does.
  f.git("checkout", "-q", "-b", "sz-14-z", "main")
  f.commit("one", { "1.txt": "1\n" })
  const done = f.run("push", "-u", "origin", "sz-14-z")
  const finish = (id) => hooks["execute.after"]({ ...shell(id, "git push"), status: "completed", result: done.stderr })
  finish("stuck-0")
  assert.equal(system().length, 0)
  finish("stuck-29")
  assert.equal(system().length, 1)
})

test("a snapshot older than ten minutes is dropped when the next push starts", async () => {
  const { f, hooks, shell, system } = await pushSession()
  const real = Date.now
  try {
    hooks["execute.before"](shell("old", "git push"))
    const later = real() + PUSH_TTL_MS + 1000
    Date.now = () => later
    hooks["execute.before"](shell("fresh", "git push"))
  } finally {
    Date.now = real
  }
  f.git("checkout", "-q", "-b", "sz-15-w", "main")
  f.commit("one", { "1.txt": "1\n" })
  const done = f.run("push", "-u", "origin", "sz-15-w")
  const finish = (id) => hooks["execute.after"]({ ...shell(id, "git push"), status: "completed", result: done.stderr })
  finish("old")
  assert.equal(system().length, 0)
  finish("fresh")
  assert.equal(system().length, 1)
})

test("a completed record_commits clears the unshown note", async () => {
  const { hooks, push, system } = await pushSession()
  push()
  hooks["execute.after"]({ sessionID: "s", id: "r1", tool: "station-z_record_commits", status: "completed", input: {}, result: "ok" })
  assert.equal(system().length, 0)
})

test("OpenCode notes nothing where the stationz hook records", async () => {
  const stationz = join(mkdtempSync(join(tmpdir(), "station-z-bin-")), "stationz")
  writeFileSync(stationz, "#!/bin/sh\n")
  chmodSync(stationz, 0o755)
  const block = "# >>> Station Z: records what you push (stationz setup --remove takes this out)\n"
    + `if [ -x "${stationz}" ]; then "${stationz}" hook pre-push "$@"; fi\n# <<< Station Z\n`
  const { push, system } = await pushSession((f) => {
    const hook = join(f.dir, ".git", "hooks", "pre-push")
    writeFileSync(hook, `#!/bin/sh\n${block}`)
    chmodSync(hook, 0o755)
  })
  push()
  assert.equal(system().length, 0)
})

test("two pushes before the agent's next turn are both noted", async () => {
  const { push, system } = await pushSession()
  push("c1", "sz-12-a")
  push("c2", "sz-12-b")
  const notes = system()
  assert.equal(notes.length, 2)
  assert.match(notes[0], /sz-12-a/)
  assert.match(notes[1], /sz-12-b/)
  assert.equal(system().length, 0)
})

test("a push with git -C into the linked repository is noted", async () => {
  const { f, hooks, system } = await pushSession()
  const command = `git -C ${f.dir} push -u origin sz-12-c`
  const call = { sessionID: "s", id: "c3", tool: "shell", input: { command } }
  hooks["execute.before"](call)
  f.git("checkout", "-q", "-b", "sz-12-c", "main")
  f.commit("one", { "1.txt": "1\n" })
  const done = f.run("push", "-u", "origin", "sz-12-c")
  hooks["execute.after"]({ ...call, status: "completed", result: { output: done.stderr } })
  assert.equal(system().length, 1)
})
