import { useState } from 'react'
import { ChannelSettingsCard } from './channel-settings-card'
import { Button } from '@/components/ui/button'
import { useChannelSettings } from '@/hooks/use-channel-settings'
import { clipboardCopyErrorMessage, copyText } from '@/lib/clipboard'

const noPolling = () => 0

export default function WebhookSettings({ sessionID }: { sessionID: string }) {
  const { status, busy, error, change, refresh } = useChannelSettings(sessionID, 'webhook', noPolling)
  const [feedback, setFeedback] = useState('')
  const url = status?.url

  async function copy(url: string) {
    try {
      await copyText(url)
      setFeedback('Copied')
    } catch {
      setFeedback(clipboardCopyErrorMessage)
    }
  }

  return <ChannelSettingsCard title="Webhooks" state={status?.state} busy={busy} error={error} onRefresh={refresh}>
    <p>Each POST body becomes a message for this session’s agent. Anyone with the URL can start runs with this session’s permissions. Share it only with trusted senders.</p>
    {status && !status.available && <p role="status">Listener unavailable. Set <code>THREAVE_WEBHOOK_PORT</code> on the server to enable local delivery.</p>}
    {status?.state === 'disconnected' && <Button disabled={busy || !status.available} onClick={() => void change('connect')}>Create webhook</Button>}
    {url && <>
      <code className="block select-all break-all rounded-md border bg-background p-3 text-xs">{url}</code>
      {url.startsWith('http://') && <p>Local only. For external senders, forward /webhooks/ to the listener and set <code>THREAVE_WEBHOOK_BASE_URL</code> to the proxy’s HTTPS origin.</p>}
    </>}
    {status?.state === 'connected' && <div className="flex flex-wrap items-center gap-2">
      {url && <Button disabled={busy} onClick={() => void copy(url)}>Copy URL</Button>}
      <Button variant="outline" disabled={busy} onClick={() => { setFeedback(''); void change('disconnect') }}>Revoke URL</Button>
      {feedback && <span role="status">{feedback}</span>}
    </div>}
  </ChannelSettingsCard>
}
