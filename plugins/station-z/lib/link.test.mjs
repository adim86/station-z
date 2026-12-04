// Run with: node --test plugins/station-z/lib/link.test.mjs
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { git, normalizeRemote, repositoryLink, withoutCredentials } from "./link.mjs"

// Keep the developer's own git config (url.insteadOf, say) out of these tests.
const emptyConfig = join(mkdtempSync(join(tmpdir(), "station-z-gitconfig-")), "config")
writeFileSync(emptyConfig, "")
process.env.GIT_CONFIG_GLOBAL = emptyConfig
process.env.GIT_CONFIG_NOSYSTEM = "1"

function repository(remotes = {}, files = {}) {
  const directory = mkdtempSync(join(tmpdir(), "station-z-link-"))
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

test("remotes reduce to host/path the way the server does", () => {
  for (const [url, want] of Object.entries({
    "git@github.com:adim86/Stationz.git": "github.com/adim86/Stationz",
    "https://github.com/adim86/Stationz/": "github.com/adim86/Stationz",
    "ssh://git@gitlab.com:2222/blinq/web/app.git": "gitlab.com/blinq/web/app",
    "https://adim@bitbucket.org/blinq/api.git": "bitbucket.org/blinq/api",
    "git@GIT.BLINQ.INC:ops/infra": "git.blinq.inc/ops/infra",
    "github.com/adim86/Stationz": "github.com/adim86/Stationz",
    "http://local_proxy@127.0.0.1:41285/git/acme/shop": "127.0.0.1/git/acme/shop",
    "not a remote": "",
    "adim86/Stationz": "",
  })) assert.equal(normalizeRemote(url), want, url)
})

test("credentials are taken out of a remote", () => {
  assert.equal(withoutCredentials("https://x-access-token:abc@github.com/a/b.git"), "https://github.com/a/b.git")
  assert.equal(withoutCredentials("git@github.com:a/b.git"), "git@github.com:a/b.git")
})

test("a linked-repositories line names a remote on any host", () => {
  const directory = repository({ origin: "git@gitlab.com:Acme/Shop.git" })
  const link = repositoryLink(directory, home("gitlab.com/acme/shop\tshop\tAcme\n"))
  assert.deepEqual(link, { project: "SHOP", company: "Acme", branch: "main", remoteName: "origin", source: "linked" })
})

test("a GitHub owner/name line still matches", () => {
  const directory = repository({ origin: "git@github.com:Acme/Shop.git" })
  const link = repositoryLink(directory, home("other/repo\tOR\t\nacme/shop\tshop\tAcme\n"))
  assert.deepEqual(link, { project: "SHOP", company: "Acme", branch: "main", remoteName: "origin", source: "linked" })
})

test("a fork's upstream finds the Project when origin doesn't", () => {
  const directory = repository({ origin: "git@github.com:me/shop.git", upstream: "git@github.com:acme/shop.git" })
  const link = repositoryLink(directory, home("acme/shop\tSHOP\t\n"))
  assert.equal(link.remoteName, "upstream")
  assert.equal(link.project, "SHOP")
})

test("with .station-z.json, pushes count on origin, else on the only remote", () => {
  const file = { ".station-z.json": '{ "project": "sz" }' }
  const none = home("")
  const name = (remotes) => repositoryLink(repository(remotes, file), none).remoteName
  assert.equal(name({ heroku: "https://x.test/h", origin: "https://x.test/o" }), "origin")
  assert.equal(name({ gitlab: "https://gitlab.com/a/b" }), "gitlab")
  assert.equal(name({ a: "https://x.test/a", b: "https://x.test/b" }), "")
})

test("git run for a link ignores a stray GIT_DIR", () => {
  const directory = repository({ origin: "https://github.com/adim86/Stationz.git" })
  const before = process.env.GIT_DIR
  process.env.GIT_DIR = "/nowhere"
  try {
    assert.equal(git(directory, "remote", "get-url", "origin"), "https://github.com/adim86/Stationz.git")
  } finally {
    if (before === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = before
  }
})
