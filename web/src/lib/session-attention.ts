import type { Session } from '@/lib/api'

export type SessionAttention = 'pending-permission' | 'pending-input' | 'unseen-idle'

export function sessionAttention(
  session: Session,
  lastSeenSeqBySession: Record<string, number>,
): SessionAttention | null {
  if (session.muted) return null
  if ((session.pending_permission_count ?? 0) > 0) {
    return 'pending-permission'
  }
  if (session.pending_input) {
    return 'pending-input'
  }
  if (session.status === 'idle' && hasUnreadSessionOutcome(session, lastSeenSeqBySession)) {
    return 'unseen-idle'
  }
  return null
}

export function hasSessionAttention(sessions: Session[], lastSeenSeqBySession: Record<string, number>) {
  return sessions.some((session) => sessionAttention(session, lastSeenSeqBySession) !== null)
}

export function latestSessionSeq(session: Session | null) {
  if (!session) {
    return 0
  }
  return Math.max(session.last_event_seq ?? 0, session.event_count ?? 0)
}

export function latestSessionOutcomeSeq(session: Session) {
  return session.last_outcome_seq ?? latestSessionSeq(session)
}

export function hasUnreadSessionOutcome(session: Session, lastSeenSeqBySession: Record<string, number>) {
  const seen = Math.max(session.read_seq ?? 0, session.mute_seq ?? 0, lastSeenSeqBySession[session.id] ?? 0)
  return session.status !== 'running' && latestSessionOutcomeSeq(session) > seen
}
