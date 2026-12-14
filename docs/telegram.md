# Telegram for a Threave session

Use a dedicated Telegram bot to send text to one session from one private chat. The sender gets the session’s workspace and agent permissions. Anyone with access to the Threave settings can control the connection. Only pair a trusted account and keep the server private.

## Pair the chat

1. Create a new bot using [BotFather](https://t.me/BotFather). Use a dedicated bot with no webhooks or other pollers. Starting a second poller can disrupt an existing integration.
2. Under the account running Threave, create `~/.config/threave/telegram/mybot.json` with file mode `0600`. Replace the examples with the token and the intended human sender’s numeric Telegram user ID. Keep this file outside shared workspaces. Treat agents with unrestricted local file access as trusted.
   ```json
   {"token":"123456:replace_me","sender_id":123456789}
   ```
3. In the session, open **Settings → Telegram**, enter `mybot`, and select **Connect Telegram**. Open the bot link and press Start, or send the displayed code in a private chat. The code expires in ten minutes.
4. Check the bot and user ID in Threave, choose the web activity setting and select **Confirm chat**. No session history is exported. Try a short text prompt in the private chat.

## Web activity in Telegram

| Setting | New turns delivered |
| --- | --- |
| Telegram turns only (default) | Replies to prompts sent in the private chat |
| Include web replies | Also stream assistant responses to web prompts |
| Include web prompts and replies | Also post each web prompt’s text under **You · Web** before the response |

All messages in Telegram come from the bot. The last option gives conversational context without impersonating the sender. Web attachments and scheduled tasks are excluded. Replies can draw on the entire session. Steering an ongoing turn does not start a separate mirrored turn. Changes apply to new turns. A queued prompt cannot gain wider sharing or switch destinations.

## Operation

- Threave uses long polling while the backend is running. Pair another dedicated bot to connect another session.
- Normal messages queue during work. Use `/cancel` to interrupt an active Telegram-originated run. `/clear` and `/compact` use the [session command](session-commands-plan.md) rules.
- Streaming uses transient drafts when available and plain text for completed messages. Tool activity uses fixed labels. Open Threave for input and permission requests. This version supports text only.
- Pause stops polling and outbound delivery. Existing work can continue. Resume skips messages sent during the pause and can deliver remaining results from previously accepted turns. Disconnect removes pending Telegram work and leaves active runs in Threave.
- Check the chat before acting on an unconfirmed send. Threave keeps a delivery reservation and does not automatically resend it. Resolve a poller conflict or connection failure before selecting Resume. To change bot identity or sender, disconnect and pair again.
