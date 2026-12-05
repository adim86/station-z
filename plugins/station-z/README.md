# Station Z for Claude Code, Codex and OpenCode

Keeps your Station Z board in step with your work, so nobody updates it by hand. The same plugin works in Claude Code, in Codex and in OpenCode: see [Codex](#codex) and [OpenCode](#opencode) for installing it there. As Claude Code works in a Station Z repository it:

- **starts the Task** for the work, or creates one, and moves it to In Progress with you as Execution Owner, shown as "*your name* via Claude Code": you answer for the work Claude does
- **gathers small changes** (typos, dependency bumps, config tweaks) as Subtasks on a rolling **System maintenance** Task, 15 at a time
- **hands off** when the pull request opens: the pull request is linked, Claude's summary is recorded as agent-reported, and the Task moves to Review (small changes complete)
- **records discovered work** in the backlog for later
- **records what it pushes** where no Station Z git hook does, in a cloud session for example. After `git push` the plugin reads the commits from git, and Claude passes them to Station Z, so the work counts as yours.
- **adds Tasks you ask for**: say "add a card for exporting the board as CSV" (or run `/station-z:add`) and the Task waits in the backlog with you as Primary Owner, not started
- **corrects Tasks you ask it to**: say "rename SZ-23" and Claude edits the title or description, under the same rules as your own edit. Acceptance Criteria, owners, Deliverable and parent stay yours to change
- **asks on the Task** when only a person can answer something and the work can go on without it, instead of waiting in the terminal. What you can answer it asks you in the conversation; it asks on the Task when someone else must answer or you are away. Claude names who should answer (otherwise the Task's Primary Owner is asked), keeps working on what doesn't depend on the answer, and reads the answer before the step that does. It takes the question back when it no longer needs it, and before handing off it names any still open
- **answers when it is @mentioned**: while a Task is in progress, a teammate can put a question to the agent working on it, and Claude answers it the next time it checks the Task's questions. Claude answers as itself, shown as "Claude Code for *your name*", never on your behalf: a question put to you stays yours to answer. Questions are discussion, not the record: Claude never writes an answer into the record; when one should be recorded it proposes it as knowledge for a person to decide

Every step appears in the Task's Work History as "Claude Code for *your name*", except questions, which are discussion and stay off it. Approvals that starting work needs are given automatically and marked as automatic. If someone else was Execution Owner, you take over: the change is recorded, and they are told in their action inbox.

## Install

The plugin is published at [Blinq-Software-LLC/station-z](https://github.com/Blinq-Software-LLC/station-z), so anyone can install it. It carries the Station Z MCP server, so installing it adds both, and one command from a terminal does that and signs in:

```
claude plugin marketplace add Blinq-Software-LLC/station-z &&
claude plugin install station-z@station-z &&
claude mcp login plugin:station-z:station-z
```

Or, in Claude Code:

```
/plugin marketplace add Blinq-Software-LLC/station-z
/plugin install station-z@station-z
```

Pushes are recorded only with Node.js 20 or later on the computer; everything else works without it.

The Mac app's setup shows the same command for each agent, with a Plugin light and an MCP light that turn green as the agent connects.

**Added it from adim86/stationz before?** That marketplace is also named station-z, so adding the public one fails until you remove it: run `claude plugin marketplace remove station-z` first, which also uninstalls the plugin it brought, then the command above. In Codex, `codex plugin marketplace remove station-z` does the same.

Claude Code asks for one setting when you install from inside it; from a terminal, add `--config server_url=…` to the install line:

| Setting | What to enter |
|---|---|
| Station Z address | Where the API runs. Default `https://api.stationz.app`; enter `http://localhost:3000` for a server running on your Mac |

Change it later with `/plugin configure station-z@station-z`.

## Cloud sessions

Claude Code on the web loads plugins you add at claude.ai/customize/plugins, not the repository's marketplaces. Commit `.station-z.json`, so a fresh clone names its Project.

## Sign in

There is no token to copy. The first time Claude Code uses Station Z it shows that Station Z needs sign-in. In Claude Code, run `/mcp`, choose **station-z** and **Authenticate**. Your browser opens a Station Z page and the Station Z app asks you to approve the connection; choose **Connect**. From a terminal, `claude mcp login plugin:station-z:station-z` does the same.

The connection belongs to Claude Code, not to your Mac app session: signing out of the app leaves it working. To disconnect, choose **Revoke** in **Settings › Agents**.

**Updating to 0.6.0.** Version 0.6.0 has Claude record what it pushes where no Station Z git hook does, and finds a repository's Project from a remote on any host. Version 0.5.0 has Claude record design work it does in Paper, Figma, Claude Design or any other app on the card it is for, and hand it off for review. Version 0.4.5 has Claude make the picture of finished work without the Screen Recording permission where it can (a headless browser, the Simulator, or drawing the view itself), and captures only the app's own window when nothing else can give the picture. Version 0.4.4 has Claude send a picture of finished work that has something to look at, so the Timeline shows it. Version 0.4.3 teaches Claude to propose one decision at a time, with a short title and what accepting or rejecting changes. Version 0.4.2 lets Claude give a Task to someone and mark one complete when you ask, and tells it when handing off completes a Task. Version 0.4.0 taught it when to ask on a Task and how to answer. Update the plugin with `/plugin` in Claude Code, then restart Claude Code; the Mac app tells you when the release you run is older than the one it expects.

**Updating from 0.1.0.** The plugin no longer uses a pasted token, so after you update, Claude Code shows that Station Z needs sign-in once. Run `/mcp`, choose **station-z** and **Authenticate**.

## Codex

Codex installs the same plugin from the same marketplace: the same skills, the same hooks, and its own connection to Station Z, shown as "Codex for *your name*". One command installs it and signs in:

```
codex plugin marketplace add Blinq-Software-LLC/station-z &&
codex plugin add station-z@station-z &&
codex mcp login station-z
```

The Codex app reads the same settings as the CLI (`~/.codex`), so the plugin installed from a terminal is there too.

**Sign in.** If Codex says Station Z needs sign-in, run `codex mcp login station-z`. Your browser opens a Station Z page and the Station Z app asks you to approve the connection; choose **Connect**. As with Claude Code, the connection is Codex's own, and **Settings › Agents** in the Mac app can revoke it.

**Trust the hooks.** Codex doesn't run a plugin's hooks until you trust them. In the Codex CLI, run `/hooks`; in the Codex app, choose **Review hooks** in the composer or open **Settings › Hooks**. Trust the Station Z hooks. One tells Codex the Project and branch when a session starts, one reminds it to hand off after `gh pr create`, and two remind it to record and hand off design it does in Paper, Figma or Claude Design. The push hooks read what you push with `git push` and ask Codex to record it. Without them the tools and skills still work, but Codex has to be asked to start and hand off. An update that changes a hook asks again.

**Remove an earlier connection.** If you connected Codex with `codex mcp add station-z` before installing the plugin, remove it with `codex mcp remove station-z`. A server of your own named `station-z` takes the place of the plugin's, and doesn't tell Station Z which plugin release Codex runs.

**Another server.** Codex has no plugin settings, so the plugin connects to `https://api.stationz.app`. For a server running on your Mac, add your own `station-z` server in `~/.codex/config.toml`, which takes the place of the plugin's, then sign in to it with `codex mcp login station-z`:

```toml
[mcp_servers.station-z]
url = "http://localhost:3000/mcp"
http_headers = { "X-Station-Z-Plugin" = "0.6.0" }
```

**Commands.** The plugin's skills (start, finish and add) are Codex skills too: ask for them by name, for example "use the Station Z start skill for SZ-12", or pick them from the skills list. As in Claude Code you rarely need them once the hooks are trusted.

**Updating.** Run `codex plugin marketplace upgrade station-z`, then `codex plugin add station-z@station-z`, and restart Codex.

## OpenCode

OpenCode 2 runs the same plugin: the same skills, a plugin module ([opencode/server.js](opencode/server.js)) that does what the hooks do, and its own connection to Station Z, shown as "OpenCode for *your name*". OpenCode 1.x has a different plugin system and isn't supported yet; it can still [connect without the plugin](#without-the-plugin).

```
opencode plugin add "git+https://github.com/Blinq-Software-LLC/station-z.git#path:/plugins/station-z" &&
opencode mcp auth station-z
```

**Sign in.** The plugin adds a server named `station-z`, and `opencode mcp auth station-z` signs in to it (so does `/mcps` in OpenCode). Your browser opens a Station Z page and the Station Z app asks you to approve the connection; choose **Connect**. **Settings › Agents** in the Mac app can revoke it.

**What it does.** In a repository with a `.station-z.json`, it adds to the agent's instructions the same note the session start hook gives Claude Code: the Project, the company, and the Task the branch names. It reads the branch again as you switch. After `git push`, where no Station Z git hook records pushes, it asks the agent to record what was pushed. After `gh pr create`, or a GitHub tool's `create_pull_request`, it reminds the agent to call `finish_work` with the pull request until the agent does. The skills are named `station-z-track-work`, `station-z-start`, `station-z-finish` and `station-z-add`; OpenCode has no `/station-z:…` commands, so ask for a skill by name, for example "use the station-z-start skill for SZ-12".

**Another server.** Give the plugin a `server_url` option in `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    {
      "package": "git+https://github.com/Blinq-Software-LLC/station-z.git#path:/plugins/station-z",
      "options": { "server_url": "http://localhost:3000" }
    }
  ]
}
```

A `station-z` server you configured yourself takes the place of the plugin's and keeps its address and sign-in; the plugin only adds its release to it, so the Mac app knows the plugin is there.

**Updating.** In OpenCode 2.4, `opencode plugin update` fetches the latest release from git. Earlier 2.x releases keep the copy they first installed, so remove the plugin and add it again, which works in any of them and is what the Mac app shows when yours is older:

```
opencode plugin remove "git+https://github.com/adim86/station-z.git#path:/plugins/station-z"
opencode plugin remove "git+https://github.com/Blinq-Software-LLC/station-z.git#path:/plugins/station-z"
opencode plugin add "git+https://github.com/Blinq-Software-LLC/station-z.git#path:/plugins/station-z"
```

The first line removes a plugin added before 2026-12-05, when it was published at adim86/station-z; OpenCode removes a plugin only by the address it was added from. Run each line even if one before it says the plugin isn't there.

To pin a release instead, name its tag or commit: `"git+https://github.com/Blinq-Software-LLC/station-z.git#v0.6.0::path:/plugins/station-z"`.

### Without the plugin

Any MCP client, OpenCode 1.x included, can connect to `/mcp` alone and sign in the same way. The server tells such agents to read the Project key from `.station-z.json`, and its tools also take `repository` (the git remote, on any host) to find the Project linked to that repository. The board keeps up when the agent follows those instructions, but nothing reminds it to hand off when a pull request opens, and for OpenCode the Mac app asks you to install the plugin.

## Is it working?

The plugin names itself and its release to Station Z on every call. **Where work stands** and **Settings › Agents** in the Mac app then show, for Claude Code and any other agent you connected, whether it is working, whether its latest calls are failing, whether Station Z disconnected it, and whether Claude Code, Codex or OpenCode is connected without this plugin or with an older release. Any of them connected over MCP alone works, but the board keeps up less reliably, so the app asks you to install the plugin.

## Link a repository to its Project

In the Mac app, choose the repository's folder when you make the Project (or later in Project settings, Choose folder…). The app saves its GitHub repository on the Project, adds `.station-z.json` at the repository root for you to commit, and remembers the link in `~/.station-z/linked-repositories`.

Or commit the file yourself:

```json
{ "project": "SZ" }
```

Add `"company": "Blinq"` if several of your companies use the same Project key. In a repository without the file, the plugin looks up the repository's remotes in `~/.station-z/linked-repositories` (`origin` first), and a line can name a remote on any git host (`gitlab.com/acme/shop`) or, for GitHub, just `owner/name`; in repositories linked neither way it stays silent.

## How it decides

- **Which Task.** A branch named after a Task (`sz-57-tidy-logger`, or `feature/sz-57-…`) links to it. Otherwise Claude searches the Project's Tasks for one this work delivers, and creates a new Task when none clearly matches.
- **Small or standard.** Small means no new behaviour for users, no product decision and roughly under 50 changed lines. Anything else, or anything unclear, gets its own Task. Say "make this its own Task" or "this is maintenance" to decide yourself.
- **Existing Tasks.** A Task in Review reopens to In Progress. A complete Task stays complete and gets a linked follow-up.
- **Maintenance.** Each System maintenance Task takes 15 small changes; the 16th opens the next one. It completes automatically once all 15 are complete. Its Primary Owner is the Project's lead.

## Commands

| Command | Does |
|---|---|
| `/station-z:start [SZ-12 \| description]` | Start tracking a piece of work now |
| `/station-z:finish [notes]` | Hand off the current work with its pull request |
| `/station-z:add [description]` | Add a Task to the backlog without starting it |

You rarely need them: a session start hook tells Claude the Project and branch, and a hook after `gh pr create` (or a GitHub MCP `create_pull_request`) reminds Claude to hand off.

## What it does not do yet

- Confirm completion of a Task in Review. That stays with its Primary Owner or a project lead.
- React to GitHub on its own. Merges, reviews and CI results arrive with the GitHub integration in a later phase.
- Act with less access than you. Claude has its own connection, which you can revoke, but it works with all of your access and is labelled as acting for you; access limited per Project or per tool comes later.
