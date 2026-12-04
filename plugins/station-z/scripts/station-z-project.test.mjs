// Run with: node --test plugins/station-z/scripts/station-z-project.test.mjs
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const SCRIPT = fileURLToPath(new URL("./station-z-project.sh", import.meta.url))

function repository(remotes = {}, files = {}) {
  const directory = mkdtempSync(join(tmpdir(), "station-z-sh-"))
  const git = (...args) => execFileSync("git", ["-C", directory, ...args], { stdio: "ignore" })
  git("init", "-q", "-b", "main")
  for (const [name, url] of Object.entries(remotes)) git("remote", "add", name, url)
  for (const [name, content] of Object.entries(files)) writeFileSync(join(directory, name), content)
  return directory
}

function home(lines) {
  const directory = mkdtempSync(join(tmpdir(), "station-z-home-"))
  mkdirSync(join(directory, ".station-z"))
  writeFileSync(join(directory, ".station-z", "linked-repositories"), lines)
  return directory
}

function bash(program, ...args) {
  const empty = join(mkdtempSync(join(tmpdir(), "station-z-gitconfig-")), "config")
  writeFileSync(empty, "")
  return (stationZHome) =>
    execFileSync("bash", ["-c", `. "$1"; shift; ${program}`, "_", SCRIPT, ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, STATION_Z_HOME: stationZHome, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: "1" },
    })
}

function lookup(directory, stationZHome) {
  try {
    return bash('station_z_project "$1" && printf "%s\\t%s" "$STATION_Z_PROJECT" "$STATION_Z_COMPANY"', directory)(stationZHome)
  } catch {
    return null
  }
}

test("the shell lookup finds a Project from a remote on any host", () => {
  const directory = repository({ origin: "git@gitlab.com:Acme/Shop.git" })
  assert.equal(lookup(directory, home("gitlab.com/acme/shop\tshop\tAcme\n")), "SHOP\tAcme")
  const fork = repository({ origin: "https://x.test/me/shop.git", upstream: "git@git.blinq.inc:acme/shop" })
  assert.equal(lookup(fork, home("git.blinq.inc/acme/shop\tSHOP\t\n")), "SHOP\t")
  assert.equal(lookup(directory, home("gitlab.com/other/repo\tOR\t\n")), null)
})

test("the shell lookup still reads GitHub owner/name lines and .station-z.json", () => {
  const directory = repository({ origin: "https://github.com/Acme/Shop.git" })
  assert.equal(lookup(directory, home("other/repo\tOR\t\nacme/shop\tshop\tAcme\n")), "SHOP\tAcme")
  const filed = repository({}, { ".station-z.json": '{ "project": "tg", "company": "Blinq" }' })
  assert.equal(lookup(filed, home("")), "TG\tBlinq")
})

test("the shell lookup reduces remotes the way the server does", () => {
  const table = {
    "git@github.com:adim86/Stationz.git": "github.com/adim86/Stationz",
    "https://github.com/adim86/Stationz/": "github.com/adim86/Stationz",
    "ssh://git@gitlab.com:2222/blinq/web/app.git": "gitlab.com/blinq/web/app",
    "https://adim@bitbucket.org/blinq/api.git": "bitbucket.org/blinq/api",
    "git@GIT.BLINQ.INC:ops/infra": "git.blinq.inc/ops/infra",
    "github.com/adim86/Stationz": "github.com/adim86/Stationz",
    "http://local_proxy@127.0.0.1:41285/git/acme/shop": "127.0.0.1/git/acme/shop",
    "not a remote": "",
    "adim86/Stationz": "",
  }
  for (const [url, want] of Object.entries(table)) {
    assert.equal(bash('station_z_normalize_remote "$1"', url)("").replace(/\n$/, ""), want, url)
  }
})
