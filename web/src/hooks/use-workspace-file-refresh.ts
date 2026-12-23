import { useCallback, useEffect, useRef, useState } from 'react'

const debounceMs = 150
const maxWaitMs = 1000

export function useWorkspaceFileRefresh(
  sessionID: string | undefined,
  workspace: string,
  enabled: boolean,
  running: boolean,
) {
  const [refresh, setRefresh] = useState({ workspace, key: 0 })
  const scheduleRef = useRef<() => void>(null)
  const previousRun = useRef({ workspace, running })

  // Change the cache key in the same render that changes the workspace, so
  // neither browser can read an entry from an earlier visit to that workspace.
  if (refresh.workspace !== workspace) {
    setRefresh({ workspace, key: refresh.key + 1 })
  }

  useEffect(() => {
    if (!sessionID || !enabled) return

    let closed = false
    let debounceTimer: number | undefined
    let deadline: number | undefined
    function flush() {
      window.clearTimeout(debounceTimer)
      window.clearTimeout(deadline)
      debounceTimer = undefined
      deadline = undefined
      if (!closed) {
        setRefresh((current) => current.workspace === workspace ? { workspace, key: current.key + 1 } : current)
      }
    }

    function schedule() {
      if (closed) return
      window.clearTimeout(debounceTimer)
      debounceTimer = window.setTimeout(flush, debounceMs)
      deadline ??= window.setTimeout(flush, maxWaitMs)
    }

    const url = `/api/sessions/${encodeURIComponent(sessionID)}/files/stream`
    let source: EventSource | undefined
    function updateSubscription() {
      if (document.hidden) {
        source?.close()
        source = undefined
      } else if (!source && typeof EventSource !== 'undefined') {
        source = new EventSource(url)
        // A fresh snapshot after each handshake covers gaps and reconnects.
        source.addEventListener('ready', schedule)
        source.addEventListener('changed', schedule)
      }
    }
    function handleVisible() {
      updateSubscription()
      if (!document.hidden) schedule()
    }

    updateSubscription()
    scheduleRef.current = schedule
    window.addEventListener('focus', handleVisible)
    document.addEventListener('visibilitychange', handleVisible)

    return () => {
      closed = true
      source?.close()
      scheduleRef.current = null
      window.clearTimeout(debounceTimer)
      window.clearTimeout(deadline)
      window.removeEventListener('focus', handleVisible)
      document.removeEventListener('visibilitychange', handleVisible)
    }
  }, [sessionID, workspace, enabled])

  const scheduleRefresh = useCallback(() => scheduleRef.current?.(), [])
  useEffect(() => {
    const previous = previousRun.current
    previousRun.current = { workspace, running }
    if (previous.workspace === workspace && previous.running && !running) scheduleRefresh()
  }, [running, scheduleRefresh, workspace])

  return { fileRefreshKey: refresh.key, scheduleWorkspaceFileRefresh: scheduleRefresh }
}
