---
name: track-work
description: Keeps the Station Z board in step with coding work, so nobody updates it by hand. Use whenever you are about to change code in a repository that has a .station-z.json file, when you open a pull request there, when you find work you are not going to do now, when you need an answer only a person can give, when you propose a decision to the record, and when the person asks you to add a Task or card to the board, change one's title or description, give one to someone or mark one complete.
user-invocable: false
---

# Keep the Station Z board in step with the work

Station Z is the team's statement of record. Its Tasks should move because the work moved, not because someone remembered to drag them. You do that with the Station Z MCP tools. Every call is recorded as you acting for the person you work with.

The Project key is in `.station-z.json` at the repository root (the session start note also names it). Pass `company` to every tool when that file has one.

## 1. Before you change code: `start_work`

Call it once per piece of work, before your first edit. Not for questions, explanations, reviews or planning that change no code (design work in another app has its own section, 10).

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

## A picture of the finished work

`start_work` gives a picture upload link for the Task (not for a small change). The Project's Timeline shows the Task's newest picture with its entry, so a picture tells the work better than words alone.

If the change has something to look at (a screen, page, email, chart or diagram), upload one picture of the result before `finish_work`: `curl -sS -F file=@/path/to/shot.png "<link>"`. PNG, JPEG, GIF or WebP, up to 3.75 MB; shrink a larger one first. If there is nothing to look at, upload nothing; the Timeline tells the entry in words.

Capturing the screen needs a permission (on macOS, Screen & System Audio Recording) that many people have not granted. Make the picture the first of these ways that works:

1. **Take it without reading the screen.** For a web page, an email rendered as HTML or a dashboard, use a headless browser (Playwright, or your own browser pane) and save a screenshot of the page. For an iOS Simulator app, `xcrun simctl io booted screenshot /path/to/shot.png`; with more than one simulator booted, name the device's UDID in place of `booted`.
2. **Draw the view itself into a PNG.** For a SwiftUI or Mac screen, card, row or chart, add a throwaway test hook that renders the view with `ImageRenderer` (scale 2) from fixture data, and delete it before you commit. On macOS 26, Liquid Glass toolbars, sidebars and menus draw blank this way: use a later way for those.
3. **Use a picture that already exists** and matches what you built: the repository's CI screenshots from a run on this change (not an older one from the main branch), or an export of the design.
4. **Capture the screen only when nothing else gives the picture**: the earlier ways draw it blank or not at all, or it exists only on screen. Capture only the app's own window, never the whole screen: `screencapture -l <window id> /path/to/shot.png`. To find the window id, run a short Swift script that reads `CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID)` and prints `kCGWindowNumber` for the entries whose `kCGWindowOwnerName` is the app's name. If you can't find it, don't fall back to the whole screen. If the capture fails for want of the permission, ask the person once whether they want to grant it for this picture; if they don't, or no one is there to answer, send no picture.

- At most 3 pictures per Task. Upload the best one last: the Timeline shows the newest.
- Never upload a picture that shows secrets (keys, tokens, passwords, personal data) or windows unrelated to the work.
- The link works for 6 hours. If it has expired, call `start_work` for the Task again for a new one.

## 2. When the pull request is open: `finish_work`

Call `finish_work` with `task`, `pull_request_url`, `branch`, a `summary` of what changed in one or two sentences, and `remaining`: anything untested, left out or worth a reviewer's attention. Be factual; your summary is recorded as agent-reported, not as verified.

- A small change is then **complete**.
- A Task your person answers for (as its Primary Owner, a co-owner or a project lead) is **complete** when there is no pull request.
- A Task with a pull request always moves to **Review**, and so does any other Task. It completes when its Primary Owner, a co-owner or a project lead reviews it and confirms completion. Don't complete it yourself unless your person asks (see section 8).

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

## 7. When the person asks to give a Task to someone: `assign_task`

"Give SZ-23 to Sam", "Ana is doing SZ-23", "I'll take SZ-23": call `assign_task` with `task` and `person`, a name or email address of someone in the Project. It makes them the Execution Owner, the person who does the work. The same rule as in Station Z applies: the Primary Owner or a project lead assigns anyone, and anyone can take an unassigned Task for themselves. If the tool refuses, tell the person why in one line. Only when they ask; `start_work` already makes your person the Execution Owner of work you start.

## 8. When the person asks to mark a Task complete: `complete_task`

"Mark SZ-23 done", "SZ-23 is finished, close it": call `complete_task` with `task`. It works when your person is the Task's Primary Owner, a co-owner or a project lead and the Task has no open Blockers; otherwise tell them who can confirm it. Only when they ask: never complete a Task because you think the work is finished.

## 9. Proposing to the record: `propose_knowledge`

When you find a decision, requirement, constraint or assumption that should be recorded, propose it; a person accepts or rejects it, reading only what you write. Write it so they know exactly what they are deciding:

- `title`: the choice in about ten plain words, at most 90 characters.
- `statement`: one sentence that makes one decision, at most 200 characters. Anything else is a separate proposal.
- `if_accepted`: what changes, and for whom.
- `if_rejected`: what happens instead, or the alternative.
- `rationale`: the reason, not who said it. "The spec proposed this" is not a reason.

Use the Project's words, not code names or internal jargon. An `open_question` is answered, not accepted, so it needs no `if_accepted` or `if_rejected`.

Good:
- title: Albums and Artists use the Songs sort rules
- statement: Albums and Artists sort by the same rules as Songs, ignoring a leading The.
- if_accepted: Albums and Artists lists reorder, and their own sort setting goes away.
- if_rejected: Each list keeps its own sort, so The Beatles stays under T in Albums.
- rationale: People expect one order across the library.

Bad:
- title: Library sorting per spec
- statement: Albums, Artists and Playlists use the Songs rules, the sort menu moves to the toolbar and the default becomes Recently Added.
- rationale: The spec proposed this.

It holds three decisions, says nothing of what accepting or rejecting changes, and its rationale is who proposed it. Propose those as three items.

A proposal that doesn't fit is refused with a list of what to fix. Fix each line and call `propose_knowledge` again; don't drop the proposal.

## 10. Design in other apps: `start_work` and `finish_work` with `app`

Design an agent does in Paper, Figma, Claude Design or any other app is work too, and it shows on its card. Any design app counts: name it as the person would say it ("Paper", "Figma", "Claude Design", "Sketch"). Station Z matches the name loosely and records an app it has not seen before.

**Designing for a card.**
1. **Find the card** before your first change in the app. Call `list_project_tasks` with a `query` from what the person asked for and the Paper page or Figma file name. One clear match: use it. Several or none: ask the person, naming the candidates. Don't guess.
2. **Call `start_work`** with `task` (the card) and `app`. Station Z finds the card's open design Subtask, or adds one, and starts it; the card itself is not touched. Pass the card, or the design Subtask itself if you were given it. The answer names the Subtask and gives a picture upload link. No `branch`, no `size`.
3. **No card fits.** Ask the person whether to track the design. Only if they say yes, call `start_work` with `title` (the outcome, as for code) and `app`, which makes a design Task. If they say no, carry on without Station Z.
4. **When the design is ready for a person**, call `finish_work` with `task` (the design Subtask or Task that `start_work` named), `app`, a `summary` in a sentence or two, and `link`, a link to the design (the Paper page, the Figma frame, the Claude Design artifact). It moves to Review; a person reviews and completes it. Never complete it yourself.
5. **Design again later** on the same card: call `start_work` with `app` again. An open design Subtask is reused.

**A picture.** `start_work` with `app` gives an upload link, used the way section "A picture of the finished work" describes (same file types and size, never secrets). For Paper, use its `export` tool on the main artboard; for Figma, the screenshot tool on the frame; for any other app, a screenshot of the design. Upload the best one last; design pictures have their own limit of 3 per card, apart from code pictures.

**Code built from a design made elsewhere.** When the person points you at a design (a Paper page, a Figma frame, a Claude Design artifact, or an attached file) and asks you to build it, call `start_work` as for code, without `app`, and add `design`: the link, or a short description when it is an attached file with no link. Station Z records "Built from a design in Figma: <link>." on the card (a reference, not credit) and gives a design picture upload link: export or screenshot the design, or send the attached file itself, and upload one picture. No design Subtask is made.

**Switched off.** If the answer is "Design in <App> isn't tracked for <KEY>. Carry on without Station Z.", the Project has that app switched off. Carry on with the design and don't call Station Z for it again.

The plugin reminds you once in a session when you first write in Paper, Figma or Claude Design without having called `start_work` with that app, and once more, when the person next writes, after you started design with `start_work` and an app without handing it off. Each new `start_work` with an app can earn one more reminder, and it may come before the design is done: hand off only when it is ready. In an app it does not recognise, the reminders don't come: this section is all there is.

## 11. When the plugin asks you to record commits: `record_commits`

After a `git push` in a repository where no Station Z git hook records pushes (a cloud session, say), the plugin reads what you pushed from git and gives you the arguments for `record_commits`.

- Call `record_commits` once, right away, with exactly those arguments. Don't change, reorder, shorten or add anything, even what looks wrong: the plugin read it from git.
- Never gather commits yourself, and never call `record_commits` unasked.
- If it refuses (the Project records another remote, or none yet), tell the person in one line and carry on. The plugin doesn't ask again for that remote in this session.
- It doesn't hand off the work: `finish_work` still does that when the pull request is open.

## Several pieces of work in one session

Finish one before starting the next: `finish_work`, then `start_work` for the next. Design in an app and the code it leads to are separate pieces: hand the design off before you start the code. If the person changes direction mid-way, start the new work; the previous Task stays where it is and its owner will see it.

## When a tool returns an error

Tell the person in one line and carry on with the code. Never let Station Z bookkeeping block the work itself. If the Station Z server is unreachable or Station Z needs sign-in, mention once that the board was not updated, and how to fix it in the agent you are. To sign in: in Claude Code the person runs `/mcp`, chooses station-z and picks Authenticate; in Codex, `codex mcp login station-z`; in OpenCode, `opencode mcp auth station-z`. A wrong address is fixed in Claude Code with `/plugin configure station-z@station-z`, and in OpenCode with the plugin's `server_url` option.
