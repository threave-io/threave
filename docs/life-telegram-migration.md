# Move Life to Threave

This deployment uses [Telegram](telegram-session-plan.md) and [session commands](session-commands-plan.md) independently. Keep one Threave session for Life. The backend owns polling and the scheduler replaces the journal and check-in LaunchAgents.

## The morning workflow

Create three separately editable schedules in `America/New_York`. Each has its own enable switch, Run now, occurrence history and failure state.

| Task | When | What executes | Telegram |
| --- | --- | --- | --- |
| Clear context | Daily 6:25 AM (proposed) | `/clear` | Silent on success |
| Daily journal | Daily 6:27 AM | `$journal` | Briefing and required receipts |
| Check-in | `10,25,40,55 8-18 * * 1-5` | `$checkin` | Only when the skill calls for it |

The journal and check-in times match Life’s LaunchAgent calendars. The two-minute lead is a convenience. The queue determines execution order. A message after clear and before journal can start the new thread. The journal then shares that fresh context. This is an intentional consequence of independent tasks. There is no automatic clear when manually running the journal.

Use ordinary prompts for all three schedules. Clear and journal have independent occurrence histories. Monitor missed or failed resets because the journal can still run in the previous context. Verify the last clear in the timeline before manually recovering a missed morning.

## Life cutover requirements

**Separate execution authority.** Scheduled queue rows currently inherit session options. Life uses a restricted `life-automation` profile for scheduled work and broader interactive access. Add server-controlled per-schedule execution settings and verify effective permissions on both new and resumed threads, including when a restricted journal starts the thread. Fail closed if the adapter cannot enforce the selected profile. Preserve Life’s domain confirmations, signed broker, workspace, skill loading and required environment. Keep Life-specific defaults outside core orchestration.

**Selective notifications.** Pipe authorized scheduled notifications to `"$THREAVE_BIN" telegram send --stdin` in the paired session. Record delivery only after exit 0 and JSON `{"sent":true}`. Preserve silent check-ins, briefing deduplication and same-run task receipts. Check the chat before retrying uncertain sends. Interactive turns are delivered by Threave.

**Other ingress.** Before retiring the old bridge, cover private photo/image inputs with size checks, private staging and cleanup, including queued attachments (queued runs currently pass nil). Preserve native reactions and emoji replies tied to known messages, including scheduled receipts. Port Life’s SMS reply routing and pending-task context through a Life-specific hook before ordinary queueing. A stale or uncertain SMS reply must never become a new agent instruction. Move Pebble inbox transfer to a separate Threave-managed source with capture timestamps and deduplication. Audit other readers of `CODEX_LIFE_SESSION_ID` so local clients cannot keep writing to yesterday’s thread.

## Migration checks

1. **Schedule parity** — test a full simulated day including a missed reset, quiet check-in, actionable receipt, permission isolation and a daylight-saving transition. Compare against Life’s `AGENTS.md`, `.agents/scripts/codex-life-exec`, the Threave CLI and skill runbooks. Use synthetic data and an isolated database. Run Go tests and frontend tests/build before rollout.
2. **Switch ownership** — stage schedules disabled. Drain Life work and reconcile outstanding sends. Stop the old bridge and journal/check-in LaunchAgents before enabling their replacements. Preserve the last confirmed update offset and reconcile pending jobs before polling. Pair the real chat, verify one controlled exchange, then enable schedules. Keep the signed broker running. For rollback, pause Threave schedules and polling first, reconcile cursors, deliveries and the current provider thread, then restore the old owners. Never run two pollers against the Life bot.
