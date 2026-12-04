// Run with: node --test plugins/station-z/scripts/after-design-tool.test.mjs
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const SCRIPT = fileURLToPath(new URL("./after-design-tool.sh", import.meta.url))
const HOOKS = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks

const matchers = Object.values(HOOKS)
  .flat()
  .filter((entry) => entry.matcher)
  .filter((entry) => entry.hooks.some((hook) => hook.command.includes("after-design-tool.sh")))
  .map((entry) => new RegExp(entry.matcher))

const designMatcher = (tool) => matchers.some((matcher) => matcher.test(tool))

test("no hook matcher uses look-around, which Codex's regex engine rejects", () => {
  for (const entry of Object.values(HOOKS).flat()) {
    if (entry.matcher) assert.doesNotMatch(entry.matcher, /\(\?<?[=!]/, entry.matcher)
  }
})

test("the design hook runs for writes in Paper, Figma and Claude Design", () => {
  assert.ok(designMatcher("mcp__plugin_paper-desktop_paper__write_html"))
  assert.ok(designMatcher("mcp__Figma__create_frame"))
  assert.ok(designMatcher("mcp__claude-design__update_page"))
  assert.ok(!designMatcher("mcp__Figma__get_screenshot"))
})

function run(tool) {
  const directory = mkdtempSync(join(tmpdir(), "station-z-design-"))
  execFileSync("git", ["-C", directory, "init", "-q"], { stdio: "ignore" })
  writeFileSync(join(directory, ".station-z.json"), '{"project":"SZ"}')
  const session = `s${Math.random().toString(36).slice(2)}`
  return execFileSync("bash", [SCRIPT], {
    encoding: "utf8",
    input: JSON.stringify({ session_id: session, tool_name: tool, tool_input: {} }),
    env: { PATH: process.env.PATH, HOME: directory, CLAUDE_PROJECT_DIR: directory, TMPDIR: directory },
  })
}

test("a Figma write asks to record the design", () => {
  assert.match(run("mcp__Figma__create_frame"), /designing in Figma/)
})

test("Figma's code tools are not design work", () => {
  assert.equal(run("mcp__Figma__create_design_system_rules"), "")
  assert.equal(run("mcp__Figma__add_code_connect_map"), "")
})
