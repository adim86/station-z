---
name: track-work
description: Keeps the Station Z board in step with coding work, so nobody updates it by hand. Use whenever you are about to change code in a repository that has a .station-z.json file, when you open a pull request there, when you find work you are not going to do now, when you need an answer only a person can give, and when the person asks you to add a Task or card to the board or change one's title or description.
user-invocable: false
---

# Keep the Station Z board in step with the work

Station Z is the team's statement of record. Its Tasks should move because the work moved, not because someone remembered to drag them. You do that with the Station Z MCP tools. Every call is recorded as you acting for the person you work with.

The Project key is in `.station-z.json` at the repository root (the session start note also names it). Pass `company` to every tool when that file has one.

## 1. Before you change code: `start_work`

Call it once per piece of work, before your first edit. Not for questions, explanations, reviews or planning that change no code.

1. **Find the Task.** If the session start note says the branch is linked to a Task, use that. If the person named a Task (for example `SZ-12`), use that. Otherwise call `list_project_tasks` with a `query` of two or three words from the request and pick the Task whose outcome this work delivers. Only pick one that clearly matches; a near miss is worse than a new Task.
2. **Decide the size** when there is no Task. Use `small` only when all of these hold:
   - no new behaviour for users and no product decision
   - roughly under 50 changed lines
   - examples: a typo or copy fix, a dependency bump, lint or formatting, a config tweak, a test for existing behaviour, a small refactor, an obvious one-line bug fix

   Anything else is `standard`, and so is anything you are unsure about. If the person says "make this its own Task", use `standard`; if they say it is maintenance, use `small`.
3. **Call `start_work`** with `project`, and either `task`, or `title` (phrased as the outcome, for example "Show running agent sessions in the sidebar"), `description` and `size`. For a new standard Task, pass `deliverable` when one of the Deliverables listed by `list_project_tasks` clearly fits; otherwise leave it out. Pass `branch` if you are already on a working branch.
4. **Use the branch it suggests** (for example `sz-57-tidy-logger-config`) when you create a branch. The Task identifier in the branch name is how Station Z links later events to the Task.
5. Call `get_task_context` for the Task and follow its agreed record.

Small changes go onto the Project's rolling **System maintenance** Task as Subtasks, 15 per maintenance Task. You never start or finish the maintenance Task itself.

## 2. When the pull request is open: `finish_work`

Call `finish_work` with `task`, `pull_request_url`, `branch`, a `summary` of what changed in one or two sentences, and `remaining`: anything untested, left out or worth a reviewer's attention. Be factual; your summary is recorded as agent-reported, not as verified.

- A small change is then **complete**.
- Any other Task moves to **Review**. Confirming completion is a person's decision, so do not try to complete it another way.

If the work ends without a pull request but is ready for a person (for example a config change applied directly), call `finish_work` without a link and say so in the summary.

## 3. Work you found but are not doing: `record_discovered_work`

A bug next to your change, a missing piece, a follow-up the person mentioned for later: record it with `title`, `description`, `found_in` (the Task you are on) and `deliverable` when one fits. It waits in the backlog, not started. Do not record your own implementation steps.

## 4. When you need an answer from a person: `ask_question`

When only a person can answer something about the Task (which of two designs, whether an edge case matters, what a requirement meant) and the rest of the work can go on, ask on the Task instead of waiting in the terminal. If the person you're working with can answer, ask them in the conversation; ask on the Task when someone else must answer or they are away. Don't ask what `get_task_context` already answers, or what you can settle yourself.

1. **Ask.** Call `ask_question` with `task` and a `question` that a person can answer without reading your code. End it with what you'll do meanwhile and what you'll assume if no one answers. Pass `company` when `.station-z.json` has one.
2. **Name who should answer.** `mention` takes the names or email addresses of the Project's people. With no `mention` the question waits on the Task's Primary Owner.
3. **Keep working** on whatever doesn't depend on the answer. Tell the person in one line what you asked and what waits on it.
4. **Check before the step that depends on it.** Call `get_questions` with the `task`. It returns the answers as people gave them, and the questions that wait on you. Don't guess an answer that was not given; if it is still open, do other work or tell the person what is held up.
5. **Take it back** with `withdraw_question` when you no longer need the answer. If the answer comes another way, call `withdraw_question`. It works only on your own open question.
6. **Answer when asked.** When you start or resume a Task, and before `finish_work`, call `get_questions` and answer what waits on you. A question under "Waiting on you" is one someone @mentioned you in: call `answer_question` with its `question` number and your `answer`. A question put to your person is theirs to answer, not yours.
7. **Tidy up before you hand off.** Before `finish_work`, withdraw what you no longer need and name any question still open in `remaining`. `start_work` and `finish_work` also list the questions that wait on you, and `finish_work` your own that are still open.

A question is discussion between people and you, not the record. Asking, answering and withdrawing write nothing to Work History and don't change the Task. Never put an answer into the record yourself: if it should be recorded as a decision, requirement or constraint, call `propose_knowledge` and a person decides.

## 5. When the person asks for a Task: `add_task`

"Add a card for this", "put that on the board", "make a Task for dark mode": call `add_task` with `project`, a `title` phrased as the outcome, a `description` in their words, `deliverable` when one clearly fits, and `starts_on` or `due_on` (`YYYY-MM-DD`) only when they give a date. If they give a value for one of the Project's own fields that `list_project_tasks` names ("estimate 3"), pass `fields` (`{"Estimate": 3}`) too; don't invent them. It is planned work with them as Primary Owner and waits in the backlog, not started. Check `list_project_tasks` first so you don't add a duplicate. This is not a reason to start the work: only start it if they also asked for that.

## 6. When the person asks to change a Task: `update_task`

"Rename SZ-23", "that card's title is out of date", "reword the description": call `update_task` with `task` and the new `title`, `description` or both. "SZ-23 is due Friday" or "it starts on the 1st": pass `due_on` or `starts_on` as `YYYY-MM-DD`, working out the date from today, or `none` to clear one. "Set its estimate to 5": pass `fields` by name (`{"Estimate": 5}`, `null` to clear). Dates and fields are planned and move nothing. Only when they ask; don't tidy Tasks on your own. A new description on a Task approved as ready asks for its readiness to be reassessed; tell them when the tool says so. Acceptance Criteria, owners, Deliverable and parent can't be changed this way: they are a person's decision, made in Station Z.

## Several pieces of work in one session

Finish one before starting the next: `finish_work`, then `start_work` for the next. If the person changes direction mid-way, start the new work; the previous Task stays where it is and its owner will see it.

## When a tool returns an error

Tell the person in one line and carry on with the code. Never let Station Z bookkeeping block the work itself. If the Station Z server is unreachable or Station Z needs sign-in, mention once that the board was not updated, and how to fix it in the agent you are. To sign in: in Claude Code the person runs `/mcp`, chooses station-z and picks Authenticate; in Codex, `codex mcp login station-z`; in OpenCode, `opencode mcp auth station-z`. A wrong address is fixed in Claude Code with `/plugin configure station-z@station-z`, and in OpenCode with the plugin's `server_url` option.
