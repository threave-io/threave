# Connect Telegram to any Threave session

Telegram is an optional server integration. A user opens a session, chooses **Connect Telegram**, pairs a bot with a private chat and continues the same conversation from either client. The session retains its provider, workspace and permissions. No schedules, external daemon, public webhook, specific agent or workspace scripts are required.

A binding belongs to a stable Threave session ID. Clearing or compacting provider context leaves the binding and timeline intact. An independent [session command fix](session-commands-plan.md) can ship before or after Telegram. [Life migration](life-telegram-migration.md) is one application of these features.

## Integration boundary

- Store bot registrations separately from chat bindings. A registration owns a secret reference, validated bot ID, polling cursor and health. A binding owns the session, chat, authorized sender, activation sequence, version and delivery preferences. Server operators control registration and pairing. Agents cannot choose a new destination through prompt text.
- Expose connect, confirm, inspect, pause, resume and disconnect through the session API and mobile-friendly settings. Show the destination and delivery scope before confirmation. Keep bot tokens out of session exports and the frontend.
- Default to replies for chat-originated turns. Offer opt-in delivery for web-originated turns and explicit notifications from selected schedules. Snapshot the destination and delivery scope when work is accepted. A session can be useful over Telegram with no scheduled work at all.
- Keep Telegram protocol details in `internal/telegram`. Use shared Go operations for enqueue, cancel, answer and resolve. Consume normalized agent events. Where a provider lacks a capability, show the available subset, such as completed text without drafts. Keep provider logs and application-specific routing out of the integration.

## Connect and operate

Add **Connect Telegram** to session settings. Configure a bot secret by local secret reference, validate identity via [getMe](https://core.telegram.org/bots/api#getme), and show the bot handle. Keep credentials out of SQLite event payloads, subprocess environments, browser responses, request logs and error URLs. Check [webhook status](https://core.telegram.org/bots/api#getwebhookinfo) before enabling polling. Refuse conflicts without deleting a webhook or dropping updates.

Start with one private chat per binding. Allow multiple bot accounts on the same server. Give each bot one poller and route by (bot ID, chat ID) to exactly one active binding. Keep authorization, offsets and delivery state isolated across bots. Require an operator-configured numeric sender ID and a short-lived single-use pairing code sent to the bot in a private chat. Verify both sender and chat on every update, including callbacks. Reject bots, groups, forwarded control claims and unpaired senders. Show the matched identity for operator confirmation. Start delivery from the binding’s current session sequence. Never export previous conversation history on connect.

Show connected, paused, conflict or failed state, last poll, queue depth, pending requests and uncertain deliveries. Pause on archive. Disconnect invalidates controls and stops delivery. Prevent old queued work or replies from being redirected to a newly paired chat. Disclose that even a reply to a Telegram-originated turn can draw on shared web and scheduled context.

## Inbound path

- Put a small Bot API client and coordinator in `internal/telegram`, started with backend context. Enforce exclusive poller ownership per bot. Keep polling separate from agent execution and outbound edits. [getUpdates](https://core.telegram.org/bots/api#getupdates) confirms an update when a higher offset is requested. Commit each accepted update and its queue row or pending control in SQLite before advancing the bot cursor. Deduplicate by bot ID and update ID. Advance past rejected updates without retaining their contents.
- Follow the transaction pattern in `MaterializeScheduleOccurrence`. Add `source_kind=telegram` and a source ID referencing the inbox record. [The store](../internal/store/store.go) currently prioritizes manual rows and filters queue listing by source. Include chat rows in interactive limits, ordering, listing and removal. Keep FIFO within that priority. Show origin in the timeline and reply with a queued acknowledgement when busy.
- Extract the reusable dispatch path around `startQueuedMessageRun`. Persist binding version, queue ID and exact run ID before starting the adapter. Include a trusted instruction that Threave delivers normal replies automatically. Route output only for explicitly linked runs. Never mirror unrelated web turns, children, or raw session history.
- For enabled session commands, use the [shared command dispatcher](session-commands-plan.md) with the same capability checks as the web client. Handle `/cancel` and Telegram’s draft stop against the associated active run via [CancelRun](../internal/session/manager.go). Stale controls cannot affect a later turn. For input and permission requests, use short opaque callback IDs bound to chat, sender, run, request, message and expiry. Accept free text only as a direct reply to the matching question. Reuse existing validation and persistence for synchronous and asynchronous responses. Invalidate buttons on resolution from either client, timeout, restart or cancellation. Secret or unsupported requests stay in the local client. Reactions never grant permission.

## Streaming and recovery

Use [events.Service.Subscribe](../internal/events/service.go) for live updates and [Store.ListEvents](../internal/store/store.go) for ordered recovery. Subscribe before replay, deduplicate by session sequence, and reconcile periodically and on terminal events. Persist the cursor with delivery intents. The event service treats every `.delta` as transient. Dropped previews are disposable. Durable completed items are authoritative.

| Event | Chat behavior |
| --- | --- |
| `agent.message.delta` | Coalesce by run and item, refresh one stable nonzero draft ID, use typing alone if item identity is ambiguous |
| `agent.message.completed` | Finalize that item once, including commentary. Preserve paragraph boundaries and Unicode in roughly 3,800-character chunks |
| `agent.tool.started/completed`, `tool.call.started/completed` | Normalize and deduplicate by call ID. Show approved display names only. Hide wrapper-only work, reasoning, commands, arguments, output and logs |
| `agent.input.requested`, `agent.permission.requested` | Present verified live requests as cards, with explicit choices and local fallback |
| Run completion, cancellation or failure | Reconcile items, close activity and controls, show a safe failure or interrupted status, avoid repeating the answer |

Telegram [drafts](https://core.telegram.org/bots/api#sendmessagedraft) expire after 30 seconds. Persist the completed text with [sendMessage](https://core.telegram.org/bots/api#sendmessage). On explicit lack of draft support, send a preview and [edit it](https://core.telegram.org/bots/api#editmessagetext) in place. Track each chunk so a long prefix never appears twice. Throttle edits per chat and prioritize controls and finals over previews.

Keep SQLite records for bot cursor, binding, inbound updates, run links, delivery intents and control references. Uniquely key durable sends by binding version, run, event sequence and chunk. Record sending before network I/O and sent with the returned message ID. If a crash or timeout leaves acceptance unknown, mark uncertain and require reconciliation. Never blindly resend, rerun work or replay stale cards. Surface rate limits and polling failures with explicit resume controls. Delivery failures remain distinct from agent outcomes.

## Delivery order and acceptance

1. **Private text pilot** — pair a test bot to an existing session in an arbitrary workspace. Exercise text while idle and busy, commentary, tools, final replies, cancellation, restart and disconnect. Verify web-only activity stays private by default. Test two bots with overlapping update IDs and ensure no cross-session deliveries.
2. **Interactive parity** — test questions and permissions, spoofed callbacks, duplicate updates, web versus chat answer races, long replies and unknown send results with a fake Telegram server and fake adapter. Verify secrets and raw tool data never reach chat. Exercise multiple providers and a session with no schedules.
3. **Media and reactions** — add private photo staging with size limits, queued attachment support and cleanup. Resolve reactions and emoji replies against known message IDs. Preserve reply context without granting approval authority.
4. **Optional outbound delivery** — expose a run-scoped notification operation for authorized workflows, returning a receipt or explicit failure. Test silent schedules, duplicate notification keys, stale bindings and opt-in web delivery. Keep workspace rules in their own integrations.

Use the sibling Life checkout’s `.agents/scripts/telegram-bridge`, `.agents/scripts/telegram_runtime.py` and `.agents/tests/test_telegram_runtime.py` as behavioral references. Reproduce its user-facing behavior through Threave’s existing queue, adapters, event stream and run control. Use synthetic data and an isolated database for tests.
