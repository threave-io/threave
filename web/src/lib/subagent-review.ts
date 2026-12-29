import type { Session } from './api'
import { latestSessionOutcomeSeq } from './session-attention'

export function archiveIssue(child: Session, hasChildren: boolean) {
  if (child.archived_at) return 'Already archived'
  if (child.status === 'running') return 'Running'
  if (child.pending_input || (child.pending_permission_count ?? 0) > 0) return 'Has a pending request'
  if (hasChildren) return 'Descendants present or lineage unavailable'
  if (child.pending_input !== false || child.pending_permission_count !== 0
    || child.last_event_seq === undefined || !Number.isSafeInteger(child.last_event_seq) || child.last_event_seq < 0
    || (child.status !== 'idle' && child.status !== 'failed')) return 'Current session state unavailable'
  return null
}

// The children API returns parents before their children. Verify that every
// edge belongs to this tree before preparing any writes, then visit leaves first.
export function reviewSubagents(root: string, sessions: Session[], archive: boolean) {
  const seen = new Set([root])
  const counts = new Map<string, number>()
  for (const child of sessions) {
    const parent = child.parent_session_id
    if (!parent || !seen.has(parent) || !child.id || seen.has(child.id) || child.archived_at) {
      throw new Error('Could not verify subagent scope. Reopen to refresh.')
    }
    seen.add(child.id)
    counts.set(parent, (counts.get(parent) ?? 0) + 1)
  }

  const blocked = new Set<string>()
  return [...sessions].reverse().map(child => {
    const parent = child.parent_session_id!
    const seq = archive ? child.last_event_seq : latestSessionOutcomeSeq(child)
    let issue: string | null = null
    if (archive) {
      issue = archiveIssue(child, child.child_count !== (counts.get(child.id) ?? 0))
      if (!issue && blocked.has(child.id)) issue = 'Has a skipped subagent'
      if (issue) blocked.add(parent)
    } else if (!seq || !Number.isSafeInteger(seq) || seq <= (child.read_seq ?? 0)) {
      issue = 'No unread result'
    }
    return { id: child.id, title: child.title || child.id, parent, seq: seq ?? 0, issue }
  })
}
