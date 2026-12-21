# Session goals

A session holds one goal. Set saves the objective for later use. Start and
resume launch work using the session’s saved options and return the current goal.
Use show to check its status.

## CLI

```sh
threave sessions goal set SESSION_ID "Add reconnect recovery for the event stream"
threave sessions goal show SESSION_ID
threave sessions goal start SESSION_ID
threave sessions goal pause SESSION_ID
threave sessions goal resume SESSION_ID
threave sessions goal clear SESSION_ID
```

Pass the objective as one shell argument. Use `--` before an objective that
looks like a CLI option. The CLI reads the latest revision before each change.
If the service reports a revision conflict, inspect the current goal before
repeating the command. JSON output is the default.

## HTTP API

All paths are relative to `/api/sessions/{id}/goal`.

| Method | Suffix | Input | Effect |
| --- | --- | --- | --- |
| GET | | | Read the current goal. |
| PUT | | `{"objective":"…","revision":N}` | Save the objective. Use revision `0` to create a goal. |
| POST | `/start` | `{"revision":N}` | Start work toward the saved goal. |
| POST | `/pause` | `{"revision":N}` | Pause the goal. |
| POST | `/resume` | `{"revision":N}` | Resume work toward the goal. |
| DELETE | `?revision=N` | | Clear the goal. |

Successful responses contain `{"goal":null}` when there is no goal, or a
`goal` object with `session_id`, `objective`, `status`, `revision`,
`created_at`, `updated_at`, and `last_event_seq`. A goal may include
`blocked_reason` or `completed_at`. Status is one of `saved`, `active`,
`paused`, `blocked`, or `completed`. Session detail may also include the goal.

Use the goal’s `revision` event sequence for the next write. Refresh the goal
when the session stream emits `session.goal.created`, `session.goal.updated`,
`session.goal.started`, `session.goal.paused`, `session.goal.resumed`,
`session.goal.blocked`, `session.goal.completed`, or `session.goal.cleared`.

## Composer and execution

Select **Goal** next to **Plan**, or type `/goal` followed by an optional
objective. **Save** keeps the objective without starting work. **Start goal**
uses the current session options. Saving a changed objective during a run
stops that goal run. Start the revised goal explicitly when ready.

With Plan enabled, the agent prepares a plan and the goal pauses for review.
Turn off Plan before resuming to implement the original objective. **Implement
as goal** on a completed plan opens an editable objective based on the plan.
Saving or starting that conversion switches Plan off.

Each start or resume can run up to five provider turns under one Threave run.
A continuation requires new reported progress. Repeated progress, missing
completion evidence, outstanding input or a turn limit can block the goal.
Review the latest response before resuming. Provider failures stop the run.
A service restart pauses interrupted goals.

Codex uses native thread goals where supported, with a 50,000-token budget
and a ten-minute timeout per native invocation. Other adapters use a shared
prompt that asks the agent for a final assessment with evidence. Completion
reflects the agent’s report. Threave does not independently rerun the checks.

## Upgrade

Migration 041 removes the active message-pin table. Existing user messages
remain in the transcript. Old pin events remain in the event log for replay
and no longer affect prompts. Threave does not turn old pins into autonomous
goals. Sidebar session pins are unchanged.
