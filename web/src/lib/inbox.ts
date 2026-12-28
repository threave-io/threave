import type { Session } from '@/lib/api'
import { pendingSessionRequests, sessionProjection } from '@/lib/session-projection'

export type InboxRequest = ReturnType<typeof pendingSessionRequests>[number]

export function inboxProjection(sessions: Session[], read: Record<string, number>) {
  const visible = [...new Map(sessions.map(session => [session.id, session])).values()]
    .filter(session => !session.muted && !session.archived_at)
  const requests = pendingSessionRequests(visible, read)
  const requestingIDs = new Set(requests.map(request => request.session.id))
  const outcomes = visible.filter(session => {
    if (requestingIDs.has(session.id)) return false
    const { execution, unread } = sessionProjection(session, read)
    return unread && (execution === 'idle' || execution === 'failed')
  })
  return { requests, outcomes, count: requests.length + outcomes.length }
}
