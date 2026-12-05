# Station Z plugin

Keeps your [Station Z](https://stationz.app) board in step with your work, in Claude Code, Codex and OpenCode. The plugin carries the Station Z MCP server, so installing it adds both. One command installs it and signs in.

**Claude Code**

```
claude plugin marketplace add Blinq-Software-LLC/station-z &&
claude plugin install station-z@station-z &&
claude mcp login plugin:station-z:station-z
```

**Codex**

```
codex plugin marketplace add Blinq-Software-LLC/station-z &&
codex plugin add station-z@station-z &&
codex mcp login station-z
```

Then run `/hooks` in Codex and trust the Station Z hooks.

**OpenCode 2**

```
opencode plugin add "git+https://github.com/Blinq-Software-LLC/station-z.git#path:/plugins/station-z" &&
opencode mcp auth station-z
```

Signing in opens a Station Z page in your browser, and the Station Z app on your Mac asks you to approve the connection. What the plugin does, updating it and using another server: [plugins/station-z/README.md](plugins/station-z/README.md).

This repository is published from Station Z's own, so a change made here is replaced by the next release.
