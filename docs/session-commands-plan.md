# Session commands

Type `/` in the session composer to see supported commands alongside Skills. Narrow the list with `/c`, then click a command or use the arrow keys and Enter. Selecting a context command fills the composer. Press Enter in the composer to send it, or edit it first. Escape closes the suggestions. Compact appears once there is provider context or while a run is active.

Send `/clear` or `/compact` by itself in the composer, or use it as the entire prompt of a scheduled task. Both commands use the same session actions as the menu. They work independently of [Telegram](telegram-session-plan.md).

| Command | Effect | Providers |
| --- | --- | --- |
| `/clear` | Detaches the current provider conversation. The next message starts fresh. Threave keeps the session, transcript, workspace and schedules. | Codex, Claude, OpenCode |
| `/compact` | Asks the provider to condense the current conversation. Requires an existing provider conversation. | Codex, Claude |

Commands are case-sensitive. Surrounding whitespace is fine. Text such as “explain /clear”, messages with images or explicit skill references, and other slash commands follow normal message handling. Answers to questions do not execute commands.

If work is active, queue the command. Steering a context change into an active turn is rejected. A queued command runs against the context that exists when it reaches the front of the queue. An unsupported command fails visibly and is never sent as a prompt.

## Independent schedules

For a morning reset, create two ordinary schedules in the same session and time zone. For example, run `/clear` at 6:25 AM and `$journal` at 6:27 AM. Each task has its own history and Run now control. A successful clear produces a **CONVERSATION CLEARED** marker without an agent run. The first turn afterward starts a new provider conversation.

Interactive work can interleave. A failed or missed clear does not suppress the journal, and running the journal manually does not trigger a reset. Scheduler startup advances missed timers without backfill.

## Implementation

[Session actions](../internal/httpapi/session_actions.go) centralize recognition, validation and execution. The [messages and queue paths](../internal/httpapi/sessions.go) share the same session start lock with the menu actions. The [store](../internal/store/session_actions.go) commits the context change, queue and occurrence state with the action event before publication. A clear needs no provider run ID. A compact records its run ID and follows the provider run to completion.

To verify a reset, send a normal message, type `/clear`, then refresh. The original transcript and the clear marker should remain visible. Send a follow-up and check that it starts a new provider thread. A conversational acknowledgement alone is insufficient evidence of a reset.
