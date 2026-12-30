import type { Session } from './api'
import { latestSessionOutcomeSeq } from './session-attention'
import { sessionProjection } from './session-projection'

export function emptyActivity() {
  return { approval: 0, input: 0, error: 0, unseen: 0, running: 0 }
}

type Activity = ReturnType<typeof emptyActivity>
const keys = Object.keys(emptyActivity()) as (keyof Activity)[]

export function addActivity(total: Activity, activity: Activity) {
  for (const key of keys) total[key] += activity[key]
}

export function sidebarActivity(session: Session, seen: Record<string, number>, liveError: boolean): Activity {
  const projection = sessionProjection(session, seen)
  const alerts = !session.muted && !session.archived_at
  const outcome = latestSessionOutcomeSeq(session)
  // A read acknowledges a completed failure, never a live error. Older
  // summaries without an outcome position still expose their current status.
  const acknowledged = outcome > 0 && Math.max(session.read_seq ?? 0, seen[session.id] ?? 0) >= outcome
  return {
    approval: Number(alerts && (projection.pendingPermissionCount ?? 0) > 0),
    input: Number(alerts && !!projection.pendingInput),
    error: Number(liveError || (projection.execution === 'failed' && !acknowledged)),
    unseen: Number(alerts && projection.unread),
    running: Number(projection.execution === 'running'),
  }
}

export function displayState(activity: Activity) {
  if (activity.approval || activity.input) return 'waiting'
  if (activity.error) return 'error'
  if (activity.unseen) return 'unseen'
  if (activity.running) return 'running'
  return 'idle'
}

export function describeActivity(activity: Activity, descendants = false) {
  const labels = descendants
    ? { approval: 'awaiting approval', input: 'awaiting input', error: 'with errors', unseen: 'unread', running: 'running' }
    : { approval: 'Waiting for your approval', input: 'Waiting for your input', error: 'Unresolved error', unseen: 'Unread result', running: 'Running' }
  const details = keys.filter(key => activity[key]).map(key => {
    const count = activity[key]
    return descendants ? `${count} ${count === 1 ? 'child' : 'children'} ${labels[key]}` : labels[key]
  })
  if (!descendants && !details.length) details.push('Idle')
  return details.join(' · ')
}

export function sidebarStatus(activity: Activity, descendants: Activity, liveError: boolean) {
  const state = displayState(activity)
  const badge = state === 'waiting' ? (activity.approval ? 'pending-permission' : 'pending-input')
    : state === 'unseen' ? 'unseen-idle' : state === 'error' && !liveError ? 'failed' : state
  return {
    state, badge, outer: displayState(descendants),
    description: describeActivity(activity),
    children: describeActivity(descendants, true),
  } as const
}
export type SidebarStatus = ReturnType<typeof sidebarStatus>
