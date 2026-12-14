import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { SettingsField, SettingsInfo, SettingsPanel } from './settings-ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { sessionTelegram, type TelegramStatus } from '@/lib/api'

export default function TelegramSettings({ sessionID }: { sessionID?: string }) {
  const [status, setStatus] = useState<TelegramStatus>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [confirmRemoval, setConfirmRemoval] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const state = status?.state
  const active = state === 'connected' || state === 'reconnecting'

  useEffect(() => {
    if (!sessionID || busy) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    let pollDelay = 0
    async function load(id: string) {
      try {
        const next = await sessionTelegram(id)
        if (disposed) return
        setStatus(next)
        setLoadError('')
        pollDelay = next.state === 'connected' ? 10000
          : ['pairing', 'matched', 'reconnecting'].includes(next.state) ? 2000 : 0
      } catch (err) {
        if (disposed) return
        setLoadError(err instanceof Error ? err.message : 'Unable to load Telegram.')
      }
      if (pollDelay) timer = setTimeout(() => void load(id), pollDelay)
    }
    void load(sessionID)
    return () => { disposed = true; clearTimeout(timer) }
  }, [sessionID, busy, refresh])

  async function change(action: string, mode?: string) {
    if (!sessionID || busy) return
    setBusy(true)
    setError('')
    setLoadError('')
    try {
      setStatus(await sessionTelegram(sessionID, action, action === 'connect' ? name.trim() : mode))
      setConfirmRemoval(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update Telegram.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="h-full min-h-0 overflow-y-auto">
    <SettingsPanel>
      {(error || loadError) && <div role="alert">{error || loadError}{' '}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => { setError(''); setLoadError(''); setRefresh(v => v + 1) }}>Refresh</Button>
      </div>}
      {!status && !loadError && <p role="status">Loading connection…</p>}
      {state === 'disconnected' && <form className="space-y-4" onSubmit={e => { e.preventDefault(); void change('connect') }}>
        <SettingsField label="Server bot name" htmlFor="telegram-bot" help={<>
          <p>Create a dedicated bot with @BotFather. Save its token and your numeric Telegram user ID on the server with file permissions 600.</p>
          <code className="block select-all text-xs">~/.config/threave/telegram/mybot.json</code>
          <code className="block select-all text-xs">{'{"token":"BOT_TOKEN","sender_id":123456789}'}</code>
          <p>Enter the filename without .json. Use one bot per session, with no other poller or webhook.</p>
        </>}>
          <Input id="telegram-bot" required maxLength={50} placeholder="mybot" value={name} onChange={e => setName(e.target.value)} />
        </SettingsField>
        <Button disabled={busy || !/^[a-zA-Z0-9_-]{1,50}$/.test(name.trim())}>Connect Telegram</Button>
      </form>}
      {status && state !== 'disconnected' && <div className="space-y-5">
        <div className="grid gap-4 md:grid-cols-2">
          <SettingsField label="Bot" help="Type /telegram followed by a message in the composer to send directly to this chat. Use /cancel to stop a Telegram turn. Answer questions and permission requests in Threave.">
            <div className="flex flex-wrap items-center gap-2">
              @{status.username}
              <Badge className="capitalize" variant={state === 'connected' ? 'success' : state === 'failed' ? 'destructive' : 'outline'}>{state}</Badge>
            </div>
          </SettingsField>
          <SettingsField label="Telegram user">{status.sender_id}</SettingsField>
        </div>
        {status.error && <p role={state === 'reconnecting' ? 'status' : 'alert'} className="text-muted-foreground">{status.error}</p>}
        {state === 'pairing' && <>
          <p>Send this code in a private chat with the bot, then return here to confirm.</p>
          <code className="block select-all text-lg">{status.code}</code>
          <a className="inline-block underline" href={`https://t.me/${status.username}?start=${status.code}`} rel="noreferrer" target="_blank">Open Telegram and press Start</a>
        </>}
        {state === 'matched' && <p>Confirm that this user can access session history, tools and permissions.</p>}
        {!!status.expires && <p>Pairing expires at {new Date(status.expires * 1000).toLocaleTimeString()}.</p>}
        {(state === 'matched' || active || state === 'paused') && (
          <SettingsField label="Web activity in Telegram" htmlFor="telegram-mode" help="For new web turns, the bot can include replies or copy text prompts under “You · Web” before replying. Attachments stay in Threave. Scheduled runs use their own Telegram delivery settings. Skills can send explicit notifications with threave telegram send.">
            <select id="telegram-mode" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm" disabled={busy}
              value={status.mode ?? 'off'} onChange={e => void change('mirror', e.target.value)}>
              <option value="off">Telegram turns only</option>
              <option value="replies">Include web replies</option>
              <option value="conversation">Include web prompts and replies</option>
            </select>
          </SettingsField>
        )}
        {(active || state === 'paused' || state === 'failed' || Boolean(status.last_poll || status.uncertain)) && <TelegramHealth status={status} />}
        <div className="flex flex-wrap gap-2">
          {state === 'matched' && <Button disabled={busy} onClick={() => void change('confirm')}>Confirm chat</Button>}
          {state === 'reconnecting' && <Button disabled={busy} onClick={() => void change('retry')}>Retry now</Button>}
          {active && <Button disabled={busy} variant={state === 'reconnecting' ? 'outline' : 'default'} onClick={() => void change('pause')}>Pause</Button>}
          {(state === 'failed' || state === 'paused') && <Button disabled={busy} onClick={() => void change('resume')}>Resume</Button>}
          {!confirmRemoval ? <Button disabled={busy} variant="outline" onClick={() => setConfirmRemoval(true)}>Disconnect</Button> :
            <div className="space-y-3"><p>Disconnect and remove pending Telegram messages? Work already running will continue in Threave.</p>
              <Button disabled={busy} onClick={() => void change('disconnect')}>Confirm disconnect</Button>{' '}
              <Button variant="outline" onClick={() => setConfirmRemoval(false)}>Keep connection</Button>
            </div>}
        </div>
      </div>}
    </SettingsPanel>
  </div>
}

function TelegramHealth({ status }: { status: TelegramStatus }) {
  return <section aria-label="Connection health" className="rounded-md border border-border/80 px-3 pb-3 pt-1">
    <div className="mb-1 flex items-center gap-1">
      <h3 className="text-xs font-medium">Connection health</h3>
      <SettingsInfo label="Connection health">
        <p>Pending messages are waiting for delivery. Failed messages were rejected or could no longer be retried.</p>
        <p>Telegram may have received uncertain messages. Check the private chat before resending.</p>
      </SettingsInfo>
    </div>
    <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-xs">
      <div><dt className="text-muted-foreground">Last poll</dt><dd>{formatTimestamp(status.last_poll)}</dd></div>
      <div><dt className="text-muted-foreground">Last received</dt><dd>{formatTimestamp(status.last_received)}</dd></div>
      <div><dt className="text-muted-foreground">Last delivered</dt><dd>{formatTimestamp(status.last_delivered)}</dd></div>
      <div><dt className="text-muted-foreground">Pending</dt><dd>{status.pending ?? 0}</dd></div>
      <div><dt className="text-muted-foreground">Failed</dt><dd>{status.failed ?? 0}</dd></div>
      <div><dt className="text-muted-foreground">Uncertain</dt><dd>{status.uncertain ?? 0}</dd></div>
    </dl>
    {status.state === 'reconnecting' && status.next_retry && <RetryCountdown key={status.next_retry} nextRetry={status.next_retry} />}
  </section>
}

function RetryCountdown({ nextRetry }: { nextRetry: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.ceil((nextRetry * 1000 - now) / 1000)
  return <p className="mt-2 text-xs text-muted-foreground">{seconds > 0 ? `Next retry in ${seconds}s` : 'Retry due now'}</p>
}

function formatTimestamp(timestamp?: number) {
  return timestamp ? new Date(timestamp * 1000).toLocaleString() : '—'
}
