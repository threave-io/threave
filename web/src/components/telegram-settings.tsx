import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { SettingsField, SettingsPanel } from './settings-ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { sessionTelegram, type TelegramStatus } from '@/lib/api'

export default function TelegramSettings({ sessionID }: { sessionID?: string }) {
  const [status, setStatus] = useState<TelegramStatus>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmRemoval, setConfirmRemoval] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const state = status?.state

  useEffect(() => {
    if (!sessionID || busy) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    async function load(id: string) {
      try {
        const next = await sessionTelegram(id)
        if (disposed) return
        setStatus(next)
        if (next.state === 'pairing' || next.state === 'connected') {
          timer = setTimeout(() => void load(id), next.state === 'pairing' ? 2000 : 10000)
        }
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : 'Unable to load Telegram.')
      }
    }
    void load(sessionID)
    return () => { disposed = true; clearTimeout(timer) }
  }, [sessionID, busy, refresh])

  async function change(action: string, mode?: string) {
    if (!sessionID || busy) return
    setBusy(true)
    setError('')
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
      {error && <div role="alert">{error} <Button variant="outline" onClick={() => { setError(''); setRefresh(v => v + 1) }}>Refresh</Button></div>}
      {!status && !error && <p role="status">Loading connection…</p>}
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
          <SettingsField label="Bot" help="Use /cancel to stop a Telegram turn. Answer questions and permission requests in Threave.">
            <div className="flex flex-wrap items-center gap-2">
              @{status.username}
              <Badge className="capitalize" variant={state === 'connected' ? 'success' : state === 'failed' ? 'destructive' : 'outline'}>{state}</Badge>
            </div>
          </SettingsField>
          <SettingsField label="Telegram user">{status.sender_id}</SettingsField>
        </div>
        {status.error && <p role="alert">{status.error}</p>}
        {!!status.uncertain && <p role="alert">{status.uncertain} unconfirmed sends. Check the chat before resending.</p>}
        {state === 'pairing' && <>
          <p>Send this code in a private chat with the bot, then return here to confirm.</p>
          <code className="block select-all text-lg">{status.code}</code>
          <a className="inline-block underline" href={`https://t.me/${status.username}?start=${status.code}`} rel="noreferrer" target="_blank">Open Telegram and press Start</a>
        </>}
        {state === 'matched' && <p>Confirm that this user can access session history, tools and permissions.</p>}
        {!!status.expires && <p>Pairing expires at {new Date(status.expires * 1000).toLocaleTimeString()}.</p>}
        {(state === 'matched' || state === 'connected' || state === 'paused') && (
          <SettingsField label="Web activity in Telegram" htmlFor="telegram-mode" help="For new turns, the bot can include web replies or copy text prompts under “You · Web” before replying. Attachments and scheduled tasks stay in Threave.">
            <select id="telegram-mode" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm" disabled={busy}
              value={status.mode ?? 'off'} onChange={e => void change('mirror', e.target.value)}>
              <option value="off">Telegram turns only</option>
              <option value="replies">Include web replies</option>
              <option value="conversation">Include web prompts and replies</option>
            </select>
          </SettingsField>
        )}
        {!!status.last_poll && <SettingsField label="Last poll">{new Date(status.last_poll * 1000).toLocaleString()}</SettingsField>}
        <div className="flex flex-wrap gap-2">
          {state === 'matched' && <Button disabled={busy} onClick={() => void change('confirm')}>Confirm chat</Button>}
          {state === 'connected' && <Button disabled={busy} onClick={() => void change('pause')}>Pause</Button>}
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
