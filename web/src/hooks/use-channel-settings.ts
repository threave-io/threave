import { useEffect, useState } from 'react'
import { sessionChannel, type ChannelStatus } from '@/lib/api'

const channelNames = { telegram: 'Telegram', twilio: 'Twilio SMS', webhook: 'Webhooks' }

export function useChannelSettings<Kind extends keyof ChannelStatus>(
  sessionID: string | undefined,
  kind: Kind,
  pollDelayFor: (status: ChannelStatus[Kind]) => number,
) {
  const [status, setStatus] = useState<ChannelStatus[Kind]>()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const channelName = channelNames[kind]

  useEffect(() => {
    if (!sessionID || busy) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let pollDelay = 0

    async function load(id: string) {
      try {
        const next = await sessionChannel(id, kind, { signal: controller.signal })
        if (controller.signal.aborted) return
        setStatus(next)
        setLoadError('')
        pollDelay = pollDelayFor(next)
      } catch (err) {
        if (controller.signal.aborted) return
        setLoadError(channelError(`Could not load ${channelName} settings.`, err))
      }
      if (pollDelay) timer = setTimeout(() => void load(id), pollDelay)
    }

    void load(sessionID)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [sessionID, kind, busy, pollDelayFor, refreshKey, channelName])

  async function change(action: string, name?: string) {
    if (!sessionID || busy) return false
    setBusy(true)
    setActionError('')
    setLoadError('')
    try {
      setStatus(await sessionChannel(sessionID, kind, { action, name }))
      return true
    } catch (err) {
      setActionError(channelError(`Could not update ${channelName} settings.`, err))
      return false
    } finally {
      setBusy(false)
    }
  }

  function refresh() {
    setActionError('')
    setLoadError('')
    setRefreshKey((key) => key + 1)
  }

  return { status, busy, error: actionError || loadError, change, refresh }
}

function channelError(message: string, error: unknown) {
  return error instanceof Error ? `${message} ${error.message}` : message
}
