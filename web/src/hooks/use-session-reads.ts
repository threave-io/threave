import { useCallback, useEffect, useState } from 'react'
import { sessionReads, type Session } from '@/lib/api'

// Reads are metadata. They must never advance a transcript or open a new turn.
export function useSessionReads() {
  const [positions, setPositions] = useState<Record<string, number>>({})
  const merge = useCallback(({ reads }: { reads: Record<string, number> }) => {
    setPositions(current => {
      let next = current
      for (const [id, seq] of Object.entries(reads)) {
        if (seq <= (current[id] ?? 0)) continue
        if (next === current) next = { ...current }
        next[id] = seq
      }
      return next
    })
  }, [])
  const markRead = useCallback((sessionID: string, seq: number) => {
    if (seq > 0) void sessionReads({ session_id: sessionID, seq }).then(merge).catch(() => undefined)
  }, [merge])
  const readThrough = useCallback((sessionID: string, seq: number) =>
    sessionReads({ session_id: sessionID, seq }).then(merge), [merge])
  const sync = useCallback(() => sessionReads().then(merge), [merge])
  return { positions, markRead, readThrough, sync }
}

// Only fetch cursors while there are unread results that another client could clear.
export function useReadSync(enabled: boolean, sync: () => Promise<void>) {
  useEffect(() => {
    if (!enabled) return
    let pending = false
    function refresh() {
      if (pending || document.visibilityState !== 'visible') return
      pending = true
      void sync().catch(() => undefined).finally(() => { pending = false })
    }
    const timer = window.setInterval(refresh, 10000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, sync])
}

export function withServerReads(local: Record<string, number>, positions: Record<string, number>, sessions: Session[]) {
  const result = { ...local }
  for (const session of sessions) {
    const id = session.id
    const seq = Math.max(session.read_seq ?? 0, positions[id] ?? 0)
    if (seq > (result[id] ?? 0)) result[id] = seq
  }
  return result
}
