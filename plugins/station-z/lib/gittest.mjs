// Real git repositories for tests: a clone of a bare "remote", isolated from
// the developer's own git settings. Loading this module sets that isolation on
// process.env, so import it before anything runs git.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

const root = mkdtempSync(join(tmpdir(), "station-z-gittest-"))
const config = join(root, "gitconfig")
writeFileSync(config, "")
process.env.GIT_CONFIG_GLOBAL = config
process.env.GIT_CONFIG_NOSYSTEM = "1"
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete process.env[name]
for (const who of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${who}_NAME`] = "Ada Lovelace"
  process.env[`GIT_${who}_EMAIL`] = "ada@example.com"
  process.env[`GIT_${who}_DATE`] = "2026-01-01T12:00:00+00:00"
}

let counter = 0

function run(dir, args) {
  const done = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" })
  return { status: done.status, stdout: done.stdout ?? "", stderr: done.stderr ?? "" }
}

function git(dir, args) {
  const done = run(dir, args)
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr || done.stdout}`)
  return done.stdout.trim()
}

function commit(dir, message, files = {}) {
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  git(dir, ["add", "-A"])
  git(dir, ["commit", "-q", "--allow-empty", "-m", message])
  return git(dir, ["rev-parse", "HEAD"])
}

function scratch(name) {
  counter += 1
  const parent = join(root, `${counter}-${name}`)
  mkdirSync(parent)
  return parent
}

// A bare remote.git on main with two commits and a branch "other" with one,
// and a clone of it (dir), on main. clone is "full", "single-branch" (main
// only) or "shallow" (one commit deep).
export function fixture({ clone = "full" } = {}) {
  const parent = scratch("fixture")
  const remote = join(parent, "remote.git")
  git(parent, ["init", "-q", "--bare", "-b", "main", remote])
  const seed = join(parent, "seed")
  git(parent, ["clone", "-q", remote, seed])
  git(seed, ["checkout", "-q", "-B", "main"])
  commit(seed, "Start", { "README.md": "start\n" })
  commit(seed, "Second", { "second.txt": "second\n" })
  git(seed, ["push", "-q", "origin", "main"])
  git(seed, ["checkout", "-q", "-b", "other"])
  commit(seed, "On other", { "other.txt": "other\n" })
  git(seed, ["push", "-q", "origin", "other"])

  const dir = join(parent, "clone")
  const flags = { full: [], "single-branch": ["--single-branch"], shallow: ["--depth", "1"] }[clone]
  if (!flags) throw new Error(`unknown clone ${clone}`)
  const source = clone === "shallow" ? `file://${remote}` : remote
  git(parent, ["clone", "-q", ...flags, source, dir])

  return {
    dir,
    remote,
    git: (...args) => git(dir, args),
    run: (...args) => run(dir, args),
    commit: (message, files) => commit(dir, message, files),
    // A second clone commits on branch (made from the remote's copy, or from
    // main when the remote has none) and pushes, as another computer would.
    // This clone doesn't know until it fetches.
    pushElsewhere(branch, message) {
      const other = join(scratch("elsewhere"), "clone")
      git(parent, ["clone", "-q", remote, other])
      const base = run(other, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]).status === 0 ? branch : "main"
      git(other, ["checkout", "-q", "-B", branch, `origin/${base}`])
      const sha = commit(other, message, { [`elsewhere-${message}.txt`]: `${message}\n` })
      git(other, ["push", "-q", "origin", branch])
      return sha
    },
  }
}
