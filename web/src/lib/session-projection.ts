import type { AgentEvent, Session, SessionStatus } from '@/lib/api'
import { groupEvents, isErrorEvent, isGoalEvent, isRecord, isTerminalEvent, isTransientEvent, type EventGroup } from '@/lib/events'
import { latestSessionSeq, sessionAttention, type SessionAttention } from '@/lib/session-attention'

export type SessionProjection = {
  sessionID: string
  execution: SessionStatus
  lastSeq: number
  lastActivityAt: string | null
  pendingPermissionCount: number | null
  pendingInput: boolean | null
  unread: boolean
  attention: SessionAttention | null
}

// Lists need only the summary and the app's effective read positions. A partial
// transcript can neither clear a pending request nor establish a work outcome.
export function sessionProjection(session: Session, lastSeenSeqBySession: Record<string, number>): SessionProjection {
  const seq = latestSessionSeq(session)
  const read = Math.max(session.read_seq ?? 0, lastSeenSeqBySession[session.id] ?? 0)
  return {
    sessionID: session.id,
    execution: session.status,
    lastSeq: seq,
    lastActivityAt: session.last_activity_at ?? null,
    pendingPermissionCount: session.pending_permission_count ?? null,
    pendingInput: session.pending_input ?? null,
    unread: session.status !== 'running' && seq > Math.max(read, session.mute_seq ?? 0),
    // A failed run can be unread without generating a new kind of alert.
    attention: session.archived_at ? null : sessionAttention(session, { [session.id]: read }),
  }
}

export type SessionActivityItem = {
  event: AgentEvent
  label: string
  failed: boolean
  sources?: AgentEvent[]
}

// Use the loaded live tail, even while the user is browsing an older page.
// A lower sequence marks partial coverage. Gaps alone do not imply lost data.
export function recentSessionActivity(session: Session, events?: readonly AgentEvent[], limit = 4) {
  const items: SessionActivityItem[] = []
  if (!events) return { throughSeq: null, lagging: null, items }
  const bySeq = new Map<number, AgentEvent>()
  for (const event of events) {
    if (event.session_id !== session.id || isTransientEvent(event) || bySeq.has(event.seq)) continue
    bySeq.set(event.seq, event)
  }
  const durable = [...bySeq.values()].sort((a, b) => a.seq - b.seq)
  const throughSeq = durable.at(-1)?.seq ?? 0
  const lagging = throughSeq < latestSessionSeq(session)

  // A tool ID can recur in a later run. Group only one run at a time and
  // stop before processing older runs once the inspector is full.
  let end = durable.length
  for (let start = end - 1; start >= 0 && items.length < limit; start--) {
    if (start > 0 && !isTerminalEvent(durable[start - 1].type) && durable[start].type !== 'agent.run.started') continue
    const groups = groupEvents(durable.slice(start, end))
    end = start
    // Concurrent calls can finish in a different order from their starts.
    for (const group of groups.sort((a, b) => b.endSeq - a.endSeq)) {
      if (items.length >= limit) break
      const event = group.events.at(-1)
      // Legacy tool groups can contain synthesized events with no raw anchor.
      if (!event || bySeq.get(event.seq) !== event) continue
      const failed = isErrorEvent(event.type, event.status) || toolFailed(event)
      const label = activityLabel(group, event, failed)
      if (!label) continue
      const item: SessionActivityItem = { event, label, failed }
      if (group.events.length > 1) item.sources = group.events.filter(entry => bySeq.get(entry.seq) === entry)
      items.push(item)
    }
  }
  return { throughSeq, lagging, items }
}

// Some providers complete the delivery of a failed tool result successfully.
// Use the same structured outcome fields as the dashboard, never output text.
function toolFailed(event: AgentEvent) {
  if (event.type !== 'tool.call.completed' || !isRecord(event.payload)) return false
  const { exit_code: exit, is_error: error } = event.payload
  if (typeof exit === 'number' && Number.isInteger(exit)) return exit !== 0
  if (typeof exit === 'string' && /^[+-]?\d+$/.test(exit.trim())) return Number(exit) !== 0
  return error === true
}

function activityLabel(group: EventGroup, event: AgentEvent, failed: boolean): string | null {
  switch (event.type) {
    case 'agent.run.started': return 'Run started'
    case 'agent.run.completed': return 'Run completed'
    case 'agent.run.cancelled': return 'Run cancelled'
    case 'agent.run.failed': return 'Run failed'
    case 'agent.permission.requested': return 'Approval requested'
    case 'agent.permission.resolved': return 'Approval resolved'
    case 'agent.permission.cancelled': return 'Approval withdrawn'
    case 'agent.input.requested': return 'Question asked'
    case 'agent.input.submitted': return 'Answer submitted'
    case 'agent.input.answered':
    case 'agent.input.cancelled':
    case 'agent.input.failed':
    case 'agent.goal.checkpoint':
    case 'user.message.steer.failed':
    case 'session.action.failed': return group.label
    case 'user.message.queued': return 'Message queued'
    case 'user.message.queue.removed': return 'Queued message removed'
    case 'agent.compaction.started': return 'Compaction started'
    case 'agent.compaction.completed': return 'Compaction completed'
  }
  if (isGoalEvent(event)) return group.label
  switch (group.kind) {
    case 'tool-call': return group.label.replace(/^Tool: /, '')
    case 'file-change':
    case 'plan':
    case 'user-message':
    case 'agent-message':
    case 'action-break': return group.label
    default: return failed ? 'Activity failed' : null
  }
}

// One row per session. Both request families can be active at once. Counts
// of sessions do not purport to be a count of all individual questions.
export function pendingSessionRequests(sessions: Session[], read: Record<string, number>) {
  return sessions.flatMap(session => {
    const projected = sessionProjection(session, read)
    if (projected.attention !== 'pending-permission' && projected.attention !== 'pending-input') return []
    const approvals = projected.pendingPermissionCount ?? 0
    const question = projected.pendingInput === true
    const label = [
      approvals > 1 ? approvals + ' approvals' : approvals ? 'Needs approval' : '',
      question ? 'Needs input' : '',
    ].filter(Boolean).join(' · ')
    return [{ session, approvals, question, label }]
  })
}
