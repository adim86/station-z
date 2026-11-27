---
name: finish
description: Hand off the current piece of work in Station Z, with its pull request.
argument-hint: "[notes for the reviewer]"
disable-model-invocation: true
---

Hand off the current work in Station Z. Notes from the person: $ARGUMENTS

Follow the station-z:track-work skill, step 2.

1. Work out the Task: the one you started this session, or the one the branch name links to.
2. Find the pull request for the current branch (`gh pr view --json url` or the GitHub tools). If there is none and the work needs one, ask the person whether to open it first.
3. Call `finish_work` with the task, `pull_request_url`, `branch`, a one or two sentence `summary` of what changed, and `remaining`, including the person's notes.

Then report in one line where the Task ended up (Complete for a small change, Review otherwise).
