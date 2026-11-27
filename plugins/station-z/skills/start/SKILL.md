---
name: start
description: Start tracking a piece of work in Station Z, for a named Task or a description of the work.
argument-hint: "[SZ-12 | description of the work]"
disable-model-invocation: true
---

Start Station Z tracking for: $ARGUMENTS

Follow the station-z:track-work skill, step 1.

- If the argument contains a Task identifier such as `SZ-12`, call `start_work` with that `task`.
- If it describes work, find a matching Task with `list_project_tasks`, or create one with a title, description and size as the skill describes. Use `small` only if the person said it is maintenance or it clearly meets the rubric.
- If there is no argument, use the branch's linked Task from the session start note, or ask the person in one line what they are working on.

Then report in one line: the Task identifier and title, its stage, and the branch name to use. Do not start changing code unless the person asked you to.
