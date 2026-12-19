import { useState } from 'react'
import { ChannelSettingsCard } from './channel-settings-card'
import { SettingsField, SettingsInfo } from './settings-ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useChannelSettings } from '@/hooks/use-channel-settings'
import type { TwilioStatus } from '@/lib/api'

function twilioPollDelay({ available, state }: TwilioStatus) {
  return available && state === 'connected' ? 10000 : 0
}

export default function TwilioSettings({ sessionID }: { sessionID: string }) {
  const { status, busy, error, change, refresh } = useChannelSettings(sessionID, 'twilio', twilioPollDelay)
  const [name, setName] = useState('')
  const [confirmRemoval, setConfirmRemoval] = useState(false)
  const state = status?.state
  const canConnect = status?.available && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name.trim()) && !busy

  async function disconnect() {
    if (await change('disconnect')) setConfirmRemoval(false)
  }

  return <ChannelSettingsCard title="Twilio SMS" state={state} busy={busy} error={error} onRefresh={refresh}>
    <p className="rounded-md border border-border/80 bg-background/55 p-3">
      <strong className="font-medium">{status?.groups ? 'Open to all groups.' : 'Direct messages require an approved sender.'}</strong>{' '}
      {status?.groups && 'Anyone in a group with this number can start a session. Replies go to the whole group. '}
      Each conversation runs in its own child session with this session’s workspace access and agent permissions.
      Threave automatically texts the final reply from successful SMS runs. SMS charges may apply. Generated images are sent separately by MMS and may incur additional charges.
    </p>
    {status && !status.available && <div className="flex items-center gap-1 text-muted-foreground" role="status">
      SMS webhook listener unavailable
      <SettingsInfo label="SMS webhook listener">
        <p>Set <code>THREAVE_TWILIO_PORT</code> on the Threave server to enable the loopback webhook listener. Forward only the configured HTTPS webhook route to that listener.</p>
      </SettingsInfo>
    </div>}
    {status?.error && <p role="alert" className="text-destructive">{status.error}</p>}
    {state === 'disconnected' && <form className="space-y-4" onSubmit={event => {
      event.preventDefault()
      if (canConnect) void change('connect', name.trim())
    }}>
      <SettingsField label="Server config name" htmlFor="twilio-config" help={<>
        <p>Use Twilio Conversations (classic) with a service webhook for incoming texts.</p>
        <p>Save the config on the server with file permissions <code>0600</code>.</p>
        <code className="block select-all text-xs">~/.config/threave/twilio/my-sms.json</code>
        <p>Set <code>account_sid</code>, <code>auth_token</code>, <code>service_sid</code>, <code>webhook_url</code> and <code>allowed_conversations</code>. Map direct conversation SIDs to trusted E.164 numbers. To accept every group, set <code>group_address</code> to the projected Twilio number.</p>
        <p>Use the exact HTTPS URL ending in <code>/twilio/my-sms</code> for the <code>onMessageAdded</code> POST webhook. Enter <code>my-sms</code> here.</p>
      </>}>
        <Input id="twilio-config" required maxLength={64} autoComplete="off" spellCheck={false} disabled={!status?.available || busy}
          placeholder="my-sms" value={name} onChange={event => setName(event.target.value)} />
      </SettingsField>
      <Button disabled={!canConnect}>Connect Twilio SMS</Button>
    </form>}
    {status && state !== 'disconnected' && <>
      <SettingsField label="Server config name">{status.name}</SettingsField>
      <TwilioHealth status={status} />
      <div className="flex flex-wrap gap-2">
        {state === 'connected' && <Button disabled={busy} onClick={() => void change('pause')}>Pause</Button>}
        {(state === 'paused' || state === 'failed') && <Button disabled={busy || !status.available} onClick={() => void change('resume')}>Resume</Button>}
        {confirmRemoval ? <div className="w-full space-y-3">
          <p>Disconnect Twilio SMS? Pending SMS prompts and replies are discarded. Work already running will continue in Threave.</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void disconnect()}>Confirm disconnect</Button>
            <Button disabled={busy} variant="outline" onClick={() => setConfirmRemoval(false)}>Keep connection</Button>
          </div>
        </div> : <Button disabled={busy} variant="outline" onClick={() => setConfirmRemoval(true)}>Disconnect</Button>}
      </div>
    </>}
  </ChannelSettingsCard>
}

function TwilioHealth({ status }: { status: TwilioStatus }) {
  return <section aria-label="Connection health" className="rounded-md border border-border/80 px-3 pb-3 pt-1">
    <div className="mb-1 flex items-center gap-1">
      <h3 className="text-xs font-medium">Connection health</h3>
      <SettingsInfo label="Connection health">
        <p>Last sent records when Twilio accepted a reply. Twilio may have accepted uncertain replies too. Check before sending again.</p>
      </SettingsInfo>
    </div>
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.25rem),1fr))] gap-x-3 gap-y-2 text-xs [overflow-wrap:normal]">
      <div><dt className="text-muted-foreground">Conversations</dt><dd>{status.conversations}</dd></div>
      <div><dt className="text-muted-foreground">Last received</dt><dd>{formatTimestamp(status.last_received)}</dd></div>
      <div><dt className="text-muted-foreground">Last sent</dt><dd>{formatTimestamp(status.last_sent)}</dd></div>
      <div><dt className="text-muted-foreground">Pending</dt><dd>{status.pending}</dd></div>
      <div><dt className="text-muted-foreground">Failed</dt><dd>{status.failed}</dd></div>
      <div><dt className="text-muted-foreground">Uncertain</dt><dd>{status.uncertain}</dd></div>
    </dl>
  </section>
}

function formatTimestamp(timestamp?: number) {
  return timestamp ? new Date(timestamp * 1000).toLocaleString() : '—'
}
