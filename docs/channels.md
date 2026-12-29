# Session channels

Open **Session settings → Channels** to connect an incoming message source to a Threave session. Use accounts you control and senders you trust with the session’s workspace and agent permissions. Keep the Threave UI and API on a private network.

| Channel | Incoming messages | Replies |
| --- | --- | --- |
| [Telegram](telegram.md) | A paired private chat sends prompts to the selected session | Live activity, replies and generated photos, with optional web mirroring, scheduled delivery, and explicit sends |
| [Twilio SMS](twilio.md) | Each allowed direct conversation or automatically enrolled group uses a child session that inherits the parent’s workspace and agent | Threave sends the final text and one optional image after a successful SMS run. SMS and MMS charges can apply. |
| Webhooks | Each POST body becomes one message in the connected session | The agent replies in Threave only |

A session can use all three channels. Telegram’s existing pairing, `/telegram` command, CLI sends, and schedule settings remain available.

## How channels work

The backend registers the providers as adapters. Each adapter handles its own transport and connection state. It stores inbound prompts in SQLite and asks the common session dispatcher to run them. Session events are stored before streaming to the web UI. Telegram uses long polling. Twilio webhooks enter through a separate listener bound to `127.0.0.1`, with the external proxy limited to the configured webhook path. Before dispatching an SMS, the Twilio worker validates the conversation and requests a guarded claim of that specific queued prompt.

## Sending images

For a successful Telegram or SMS turn, Threave sends the last image from a top-level `imageGeneration` tool result in that run. Other tool images, screenshots and prompt attachments stay private unless explicitly sent. Files created by scripts or other tools can be sent with the commands below.

| Destination | From a managed run |
| --- | --- |
| [Paired Telegram chat](telegram.md#send-a-message-directly) | `"$THREAVE_BIN" telegram send --image chart.png` sends immediately |
| [Current SMS conversation](twilio.md#outbound-images) | `"$THREAVE_BIN" sms attach chart.png` selects the image to send by MMS when the run succeeds |

Use a PNG or JPEG up to 10 MB. Width plus height must be at most 10,000 pixels and the aspect ratio at most 20:1. The CLI reads the local file and uploads its bytes. No public image hosting is required. Both channels accept typed prompts. Telegram also supports [incoming voice notes](telegram.md#incoming-voice-notes).

## Webhooks

1. Set `THREAVE_WEBHOOK_PORT=18492` in the backend environment at startup, choosing an unused port. The listener binds only to `127.0.0.1`. Leaving this variable unset disables receipt.
2. For external senders, forward only `POST /webhooks/*` through an HTTPS proxy or tunnel to that listener, preserving the path. Set `THREAVE_WEBHOOK_BASE_URL=https://hooks.example.org` to your HTTPS origin. This setting controls the displayed address. You configure routing separately. Keep the main Threave API private. For local senders, omit the base URL and use the generated loopback address.
3. Open **Session settings → Channels → Webhooks**, select **Create webhook**, then **Copy URL**. Anyone with the URL can trigger runs with the session’s workspace access and agent permissions. Use trusted senders and redact the path from proxy logs.
4. Send a POST to the copied URL. For example, with the address in `WEBHOOK_URL`, run `curl --json '{"event":"build finished"}' "$WEBHOOK_URL"`.

Threave accepts nonblank UTF-8 text up to 32 KiB without NUL bytes. It passes the body through unchanged, including JSON or form encoding. Headers and query parameters stay out of the message. Slash commands in the body are treated as text.

A `202` means the message is queued. Each POST creates a separate message, including duplicate deliveries. The shared queue allows five pending messages and returns `429` when full. Invalid bodies return `400` or `413`. Archived sessions and revoked URLs return `404`. **Revoke URL** stops future deliveries. Already accepted messages remain queued. Create a new webhook to get a fresh secret.

## Settings API

- `GET /api/sessions/{sessionId}/channels` lists registered provider kinds as `{"providers":["telegram","twilio","webhook"]}`. Providers remain listed when their listeners are disabled.
- `GET /api/sessions/{sessionId}/channels/{kind}` returns the provider’s status as a JSON object. Check the Twilio or webhook `available` field for listener availability.
- `POST /api/sessions/{sessionId}/channels/{kind}` accepts `{"action":"…","name":"…"}` with `Content-Type: application/json` and `X-Threave-Channel: settings`. The provider defines the available actions and the meaning of `name`. The response uses the same status format as GET.

Telegram also supports the legacy settings endpoint and its dedicated send endpoint. See the provider guides for setup and delivery behavior.
