---
name: add
description: Add a Task (a card) to the Station Z backlog from a description, without starting it.
argument-hint: "[description of the Task]"
disable-model-invocation: true
---

Add a Station Z Task for: $ARGUMENTS

Follow the station-z:track-work skill, step 5.

- If there is no argument, ask the person in one line what the Task should be.
- Check with `list_project_tasks` and a `query` of two or three words whether a Task for this already exists. If one clearly does, name it and ask whether to add another anyway.
- Call `add_task` with `project`, a `title` phrased as the outcome, a `description` in the person's words, and `deliverable` when one listed by `list_project_tasks` clearly fits. Pass `starts_on`, `due_on` (`YYYY-MM-DD`) and `fields` (the Project's own fields by name, such as `{"Estimate": 3}`) only when the person gives them.

Then report in one line: the Task identifier and title, and that it waits in the backlog. Do not start the work or change code unless the person asked you to.
