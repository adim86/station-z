// Run with: node --test plugins/station-z/opencode/server.test.js
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import plugin, {
  HEADER,
  SERVER,
  VERSION,
  adapt,
  connect,
  githubRepository,
  handedOff,
  handOffNote,
  openedPullRequest,
  repositoryLink,
  sessionNote,
  skills,
} from "./server.js"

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
  assert.deepEqual(repositoryLink(directory, home), { project: "SHOP", company: "Acme", branch: "main" })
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
  assert.deepEqual(onTrunk, { project: "SZ", company: "", branch: "main" })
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
