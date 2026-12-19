# Twilio SMS for a Threave session

Connect Twilio Conversations (classic) to a private Threave session for opted-in, trusted senders. Each conversation gets a child session that inherits the parent’s workspace and agent configuration. Direct chats use the sender’s full international phone number as the title. Groups use the members’ numbers. You can rename it without affecting message routing. SMS prompts can exercise the same agent permissions as work started from Threave. Enable group messaging only on a workspace suitable for all incoming senders. Keep the Threave UI and API private.

Threave sends the final text reply after a successful SMS-originated run. Ordinary web turns, schedules, unrelated tool output, permission requests, and intermediate activity stay in Threave. Use the private UI to monitor work and respond to agent input requests.

## Prepare Twilio and Threave

1. Set up a dedicated Twilio Conversations (classic) service. Create one conversation per trusted sender and add exactly one participant with the sender’s E.164 phone number as the SMS address and your Twilio SMS number as the proxy address. Keep the participant membership fixed while the channel is connected. Use the Account SID (`AC…`), Conversations Service SID (`IS…`), and each Conversation SID (`CH…`) in the next step. [Twilio participant setup](https://www.twilio.com/docs/conversations-classic/api/service-participant-resource)
2. Under the account that runs Threave, create `~/.config/threave/twilio/private.json` with mode `0600`. Keep it outside the workspace. Replace the example values with the Twilio account’s SID and Auth Token, the service SID, the public HTTPS webhook URL, and the conversation-to-sender mapping. Use an alias of up to 64 letters, digits, underscores, or hyphens, starting with a letter or digit.

   ```json
   {
     "account_sid": "ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
     "auth_token": "replace_with_the_account_auth_token",
     "service_sid": "ISaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
     "webhook_url": "https://sms-hooks.example.com/twilio/private",
     "allowed_conversations": {
       "CHaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": "+15550100001"
     }
   }
   ```

3. Set `THREAVE_TWILIO_PORT=18491` in the Threave backend’s environment when starting it. Choose an unused port. Threave binds the dedicated webhook listener to `127.0.0.1`. Leaving the variable unset makes Twilio SMS unavailable.
4. Configure a dedicated public HTTPS reverse proxy on the same host as Threave. Forward only `POST /twilio/private` to `http://127.0.0.1:18491`, preserving the path, form body, content type, and `X-Twilio-Signature` header. Return an error for every other path or method. Keep the webhook port bound to loopback and leave the main Threave listener, including `/api/*`, out of the public proxy configuration. Exclude webhook bodies and signature headers from proxy logs.

   Example location rules for a dedicated Nginx TLS virtual host.

   ```nginx
   location = /twilio/private {
       limit_except POST { deny all; }
       proxy_next_upstream off;
       proxy_pass http://127.0.0.1:18491;
   }
   location / {
       return 404;
   }
   ```

5. In the dedicated classic service’s webhook settings, choose **POST**, set the post-event URL to the exact `webhook_url` from the file, and select only `onMessageAdded`. Use the literal `/twilio/<alias>` path with no query string, fragment, or trailing slash. Threave verifies the signature against the configured URL and requires the signed `AccountSid` and `ChatServiceSid` to match the file. [Classic webhook configuration](https://www.twilio.com/docs/conversations-classic/api/per-service-webhook-resource), [Twilio request signing](https://www.twilio.com/docs/usage/security#validating-requests-are-coming-from-twilio)
6. Open the parent session’s **Settings → Channels → Twilio SMS**, enter `private`, and select **Connect Twilio SMS**. Review the Twilio conversation and participant in the Twilio Console before sending a short test prompt from the trusted phone.

## Automatic groups

Set `"group_address": "+15550100002"` in the same private configuration, using your Twilio number in E.164 format. Omit this field to disable groups. Direct messages still require a matching entry in `allowed_conversations`. For groups alone, use an empty map. Configure the service-level `onMessageAdded` webhook and group conversation autocreation for your number so new groups reach the listener.

Anyone texting in a Group MMS conversation with that projected number can start a run with the parent’s workspace and agent permissions. No per-group approval is required. Threave verifies the sender against the participant SID and labels the prompt with their number. Text replies and images go to the entire group. Threave checks membership again before sending and withholds a reply if the participant numbers changed. A new set of numbers starts a fresh child on the next accepted text. Existing sessions retain their titles and history. Archiving a child stops processing for that conversation until it is restored.

## Outbound images

Successful SMS runs can include one [generated photo](channels.md#sending-images). To select a local file instead, run `"$THREAVE_BIN" sms attach chart.png` during that SMS turn. A new attachment replaces the previous one. The receipt confirms attachment only. Failed and cancelled runs send nothing.

Threave posts text separately because [Twilio Conversations drops the text body when forwarding media to SMS participants](https://www.twilio.com/docs/conversations-classic/conversations-limits). It uploads the image to [Twilio Media Content Service](https://www.twilio.com/docs/conversations-classic/api/media-resource), checks the audience again, and posts the media SID to the same conversation. Images over 600,000 bytes are converted to JPEG and reduced as needed. Use an MMS-capable number and destination. Additional carrier fees and delivery limits may apply. If the photo fails, the text may already have arrived.

## Delivery and recovery

- Threave accepts signed text messages from the sender’s SMS participant. Events without a participant SID are ignored. A webhook field of `Media=[]` has no attachments and is accepted for otherwise eligible text. Incoming messages with attachments, WhatsApp, SDK chat, direct Programmable Messaging webhooks, and history import are unsupported.
- Before starting work and again before posting a reply, Threave checks the current participant list. For direct conversations it requires one matching SMS participant with a valid SMS proxy address. The participant lookup and post are separate Twilio requests. Pause the channel and allow in-flight work to finish before editing membership. [Classic participant lookup](https://www.twilio.com/docs/conversations-classic/api/service-participant-resource), [Classic message creation](https://www.twilio.com/docs/conversations-classic/api/service-conversation-message-resource)
- Threave caps the final text reply to one Conversations message of up to 1,600 UTF-16 code units. The carrier can split that message into several billable SMS segments. Twilio can charge for inbound and outbound segments, carrier fees, the number, and active Conversations users. Confirm the registration, opt-in, and opt-out requirements for your number and region before enabling delivery. [Classic limits](https://www.twilio.com/docs/conversations-classic/conversations-limits), [Twilio pricing](https://www.twilio.com/en-us/messaging/pricing/conversations-api), [Twilio registration guidance](https://www.twilio.com/docs/trust-hub/registrations)
- **Pause** holds previously accepted work and ignores new messages while paused. **Resume** continues previously accepted work. **Disconnect** retires pending SMS prompts and replies. Runs that already started can finish in Threave, and a send already in flight can still reach Twilio. To change the account, service, webhook URL, or allowlist, disconnect and reconnect with the reviewed configuration. Rotating the Auth Token preserves the pairing.
- **Last sent** records Twilio’s acceptance of a Conversations message. Carrier delivery and read status are outside this channel’s health report. Threave does not automatically retry failed or uncertain sends. Check the conversation before trying again after an uncertain result. Threave processes incoming webhooks as they arrive and has no Twilio history backfill. [Twilio API response semantics](https://www.twilio.com/docs/usage/twilios-response)
