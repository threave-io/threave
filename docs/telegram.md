# Telegram for a Threave session

Use a dedicated Telegram bot to send text or voice notes to one session from one private chat. The sender gets the session’s workspace and agent permissions. Anyone with access to the Threave settings can control the connection. Only pair a trusted account and keep the server private.

## Pair the chat

1. Create a new bot using [BotFather](https://t.me/BotFather). Use a dedicated bot with no webhooks or other pollers. Starting a second poller can disrupt an existing integration.
2. Under the account running Threave, create `~/.config/threave/telegram/mybot.json` with file mode `0600`. Replace the examples with the token and the intended human sender’s numeric Telegram user ID. Keep this file outside shared workspaces. Treat agents with unrestricted local file access as trusted.
   ```json
   {"token":"123456:replace_me","sender_id":123456789}
   ```
3. In the session, open **Settings → Channels**, enter `mybot` in the Telegram section, and select **Connect Telegram**. Open the bot link and press Start, or send the displayed code in a private chat. The code expires in ten minutes.
4. Check the bot and user ID in Threave, choose the web activity setting and select **Confirm chat**. No session history is exported. Try a short text prompt in the private chat.

## Incoming voice notes

Record a voice note with Telegram’s microphone in a paired private chat. Threave accepts up to five minutes and 10 MiB per note. Forwarded notes, music uploads and ordinary file attachments are unsupported. Pairing and bot commands such as `/cancel` still require typed text.

To enable English transcription for all paired chats on this server, install [FFmpeg](https://ffmpeg.org/download.html) and [whisper.cpp](https://github.com/ggml-org/whisper.cpp) with `ffmpeg` and `whisper-cli` on the service’s PATH. On macOS with Homebrew, run `brew install ffmpeg whisper.cpp`. Then run these commands as the service user.

```sh
threave speech install
threave speech status
```

The installer downloads [Whisper small.en](https://huggingface.co/ggerganov/whisper.cpp) (466 MiB), verifies SHA-256 and saves it under `speech/` in the default per-user data directory, independent of the session database. Status checks the current environment. The service detects prerequisites at startup. Start or restart it when idle. To disable transcription, run `threave speech uninstall` and restart when idle. This removes only the model.

Threave downloads the recording from Telegram and transcribes it locally. It cleans up temporary files after processing. The transcript goes straight to the session as a normal prompt with the sender’s permissions, including any transcription mistakes. History labels the transcript with a microphone and the recording duration. The agent receives the original transcript and a separate reminder that names and technical terms may have been misheard. Spoken slash commands are treated as prompt text. Replies work as usual. If transcription fails, the bot asks for text instead. Later messages in that chat wait while the note is processed.

## Web activity in Telegram

| Setting | New turns delivered |
| --- | --- |
| Telegram turns only (default) | Replies to prompts sent in the private chat |
| Include web replies | Also stream assistant responses to web prompts |
| Include web prompts and replies | Also post each web prompt’s text under **You · Web** before the response |

All messages in Telegram come from the bot. The last option gives conversational context without impersonating the sender. Web mirroring excludes prompt attachments and scheduled tasks. Mirrored replies, Telegram turns and schedules set to Full activity or Final response include the last built-in generated image after successful completion. Each schedule has its own Telegram setting. Replies can draw on the entire session. Steering an ongoing turn does not start a separate mirrored turn. Changes apply to new turns. A queued prompt cannot gain wider sharing or switch destinations.

## Scheduled tasks

Choose **Telegram delivery** when creating or editing a task. The setting applies to both timed and manual runs of the schedule.

| Mode | What the chat receives |
| --- | --- |
| Silent | Nothing from this scheduled run |
| Explicit only (default) | Only notifications deliberately sent by the skill through the CLI |
| Final response | The last completed assistant message on a successful run, if nonempty |
| Full activity | Live previews, safe tool labels, commentary and replies, without the scheduled prompt |

Existing schedules use Explicit only. Choose this mode for conditional reminders. Final response and Full activity handle delivery automatically. The managed CLI rejects separate sends from those runs and from silent runs. The policy governs Threave delivery and does not sandbox arbitrary programs that have their own network access.

Each occurrence records the delivery mode and connected chat when it enters the queue. Later edits affect new occurrences. Pairing a different chat cannot redirect an old task. A task queued without a connected destination runs in Threave without Telegram delivery.

## Send a message directly

In the session composer, enter `/telegram Meeting in 15 minutes.` and press Enter. You can also attach one PNG or JPEG and type `/telegram` with optional text. The bot sends the photo and text as separate posts, even during an active run. This bypasses the agent and its prompt queue. Telegram sends it through the same durable delivery queue as other messages. The composer shows a confirmation on success and keeps the draft on failure. The composer accepts files up to 5 MiB. Remove selected skills before sending.

A scheduled skill can send a notification explicitly from inside its managed run.

```sh
"$THREAVE_BIN" telegram send "Meeting in 15 minutes."
"$THREAVE_BIN" telegram send --stdin < briefing.txt
"$THREAVE_BIN" telegram send --image chart.png "Today’s results"
```

The CLI uses `THREAVE_SESSION_ID`. Outside a managed run, use `threave telegram send --session SESSION_ID "Message"`. The only destination is that session’s confirmed private chat. A paused, disconnected or archived session cannot send. Session mute delivers silently. Inside a managed run the CLI includes the run ID and must target its own session.

Explicit sends accept up to 32 KiB of plain text. Long messages are split into multiple posts. The CLI reports `{"sent":true}` after Telegram confirms every part. Avoid sending a second copy of a reply already mirrored by Threave.

### Deduplicate a notification across runs

Use a stable key for one logical notification. Keep the same key and exact text on repeated invocations. For example, a skill can generate a key from the local journal date.

```sh
"$THREAVE_BIN" telegram send --key "briefing-$journal_date" --stdin < briefing.txt
```

A repeated key in the same pairing reuses the existing delivery and its outcome. Changing the text or photo under that key returns a conflict. A new key or an unkeyed invocation requests a new send. Keys are scoped to the pairing, so re-pairing starts a new history. Keep skill-level receipt records for business decisions such as corrections and reminders.

## Recovery and health

The Telegram section of **Settings → Channels** shows polling and delivery times, queue counts and the current connection state. Temporary startup or polling failures enter Reconnecting and retry with jittered exponential backoff. Retry now can shorten the ordinary wait. Telegram rate limits must expire first. A bot token error, changed bot identity, webhook or competing poller requires operator attention. Fix the cause and select Resume. Recovery preserves the last accepted update and the original cutoff for incoming messages.

Inbound polling and outbound delivery run independently. Threave stores outgoing text and photo bytes in SQLite until delivery and tracks each part. Typing and draft previews are best effort. Threave retries failed connection attempts and confirmed rate-limit rejections. If Telegram may have accepted a send, Threave records uncertainty instead of repeating it. A caller timeout can leave a delivery pending. Check the chat and connection health before attempting another notification. A successful API receipt confirms Telegram accepted the message, not that the recipient read it.

## Operation

- Threave uses long polling while the backend is running. Pair another dedicated bot to connect another session.
- Normal messages queue during work. Use `/cancel` to interrupt an active Telegram-originated run. `/clear` and `/compact` use the [session command](session-commands-plan.md) rules.
- Streaming uses transient drafts when available and plain text for completed messages. Tool activity uses fixed labels. Open Threave for input and permission requests. See [outgoing image limits](channels.md#sending-images).
- Pause stops polling and outbound delivery. Existing work can continue. Resume skips messages sent during the pause and can deliver remaining results from previously accepted turns. Disconnect removes pending Telegram work and leaves active runs in Threave.
- Check the chat before acting on an unconfirmed send. Threave keeps a delivery reservation and does not automatically resend it. Resolve a poller conflict or connection failure before selecting Resume. To change bot identity or sender, disconnect and pair again.
