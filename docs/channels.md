# Session channels

Open **Session settings → Channels** to connect a messaging account to a Threave session. Use accounts you control and senders you trust with the session’s workspace and agent permissions. Keep the Threave UI and API on a private network.

| Channel | Incoming messages | Replies |
| --- | --- | --- |
| [Telegram](telegram.md) | A paired private chat sends prompts to the selected session | Live activity and replies, with optional web mirroring, scheduled delivery, and explicit sends |
| [Twilio SMS](twilio.md) | Each allowed direct conversation or automatically enrolled group uses a child session that inherits the parent’s workspace and agent | Threave automatically sends the final reply after a successful SMS-originated run. SMS charges can apply. |

A session can have both connections. Telegram’s existing pairing, `/telegram` command, CLI sends, and schedule settings remain available.

## How channels work

The backend registers both providers as adapters. Each adapter handles its own transport and connection state. It stores inbound prompts in SQLite and asks the common session dispatcher to run them. Session events are stored before streaming to the web UI. Telegram uses long polling. Twilio webhooks enter through a separate listener bound to `127.0.0.1`, with the external proxy limited to the configured webhook path. Before dispatching an SMS, the Twilio worker validates the conversation and requests a guarded claim of that specific queued prompt.

## Settings API

- `GET /api/sessions/{sessionId}/channels` lists registered provider kinds as `{"providers":["telegram","twilio"]}`. This list includes Twilio when its listener is disabled.
- `GET /api/sessions/{sessionId}/channels/{kind}` returns the provider’s status as a JSON object. Check the Twilio `available` field for listener availability.
- `POST /api/sessions/{sessionId}/channels/{kind}` accepts `{"action":"…","name":"…"}` with `Content-Type: application/json` and `X-Threave-Channel: settings`. The provider defines the available actions and the meaning of `name`. The response uses the same status format as GET.

Telegram also supports the legacy settings endpoint and its dedicated send endpoint. See the provider guides for setup and delivery behavior.
