import type { AgentEvent, Session } from '@/lib/api'
import { pendingPermissionRequests, pendingUserInputRequest, statusFromEvent } from '@/lib/events'
import { inboxProjection } from '@/lib/inbox'
import { latestSessionOutcomeSeq, latestSessionSeq, sessionAttention } from '@/lib/session-attention'
import { applySessionEvent } from '@/lib/session-events'

const snapshot: Session = {
  id: 'sess_child', parent_session_id: 'sess_lead', title: 'Mobile navigation', agent_type: 'codex',
  workspace_path: '/workspace', status: 'running', created_at: '2026-06-12T16:00:00Z',
  updated_at: '2026-06-12T16:00:08Z', completed_at: null, archived_at: null,
  event_count: 4, last_event_seq: 8, tool_count: 1, token_count: 500, read_seq: 8,
  pending_input: false, pending_permission_count: 0,
}

function event(seq: number, type: string, payload: Record<string, unknown>, status = 'completed'): AgentEvent {
  return {
    id: `evt_${seq}`, session_id: snapshot.id, seq, type, status,
    role: ['agent.input.answered', 'agent.input.submitted', 'agent.input.failed', 'agent.permission.resolved'].includes(type)
      ? 'user' : 'assistant',
    created_at: new Date(Date.parse(snapshot.created_at) + seq * 1000).toISOString(),
    payload,
  }
}

function apply(session: Session, ...events: AgentEvent[]) {
  return events.reduce((current, next) => applySessionEvent(current, next, statusFromEvent(next)), session)
}

const question = event(10, 'agent.input.requested', {
  request_id: 'copy', delivery: 'async',
  questions: [{ id: 'label', question: 'Which label?', is_other: true, options: [] }],
}, 'started')

function permission(seq: number, id: string) {
  return event(seq, 'agent.permission.requested', {
    request_id: id, provider: 'codex', kind: 'command', title: 'Approve command', command: 'bun test',
    options: [{ id: 'allow', decision: 'allow', label: 'Allow once', scope: 'once' }],
  }, 'started')
}

test('replaying an overlapping event tail preserves the running child and outstanding requests', () => {
  const requests = [question, permission(12, 'a'), permission(14, 'b')]
  const resolved = event(17, 'agent.permission.resolved', { request_id: 'a', option_id: 'allow' })
  const live = apply(snapshot, ...requests, resolved)
  expect(live).toMatchObject({
    status: 'running', parent_session_id: 'sess_lead', read_seq: 8, last_event_seq: 17,
    event_count: 8, pending_input: true, pending_permission_count: 1,
  })

  const resumed = apply({ ...snapshot, pending_input: true, pending_permission_count: 2, event_count: 7, last_event_seq: 14 },
    ...requests, resolved, resolved)
  expect(resumed).toEqual(live)
  expect(pendingPermissionRequests([...requests, resolved]).map(request => request.request_id)).toEqual(['b'])

  const waiting = apply(resumed, event(18, 'agent.permission.cancelled', { request_id: 'b' }))
  expect(waiting).toMatchObject({ pending_permission_count: 0, pending_input: true, status: 'running' })
  expect(sessionAttention(waiting, { sess_child: 18 })).toBe('pending-input')
  const answered = apply(waiting, event(20, 'agent.input.answered', { request_id: 'copy', delivery: 'async', text: 'Browse' }))
  expect(answered).toMatchObject({ pending_input: false, status: 'running', read_seq: 8 })
  expect(sessionAttention(answered, {})).toBeNull()
})

test.each([
  ['agent.run.completed', 'idle', 'completed'],
  ['agent.run.failed', 'failed', 'failed'],
  ['agent.run.cancelled', 'idle', 'cancelled'],
])('%s clears both requests and replay cannot reopen them', (type, status, eventStatus) => {
  const requests = [question, permission(12, 'snapshots')]
  const terminal = event(16, type, { provider: 'codex' }, eventStatus)
  const ended = apply(snapshot, ...requests, terminal)
  expect(ended).toMatchObject({
    status, last_event_seq: 16, event_count: 7, read_seq: 8, last_activity_at: terminal.created_at,
    pending_input: false, pending_permission_count: 0,
  })
  expect(apply(ended, ...requests, terminal)).toEqual(ended)
})

test('mute and read position affect alerts independently of active controls', () => {
  const muted = apply(snapshot, question, event(11, 'session.mute.updated', { muted: true }), permission(12, 'test'))
  expect(muted).toMatchObject({ muted: true, mute_seq: 11, read_seq: 8, pending_permission_count: 1, pending_input: true })
  expect(sessionAttention(muted, {})).toBeNull()
  const unmuted = apply(muted, event(14, 'session.mute.updated', { muted: false }))
  expect(sessionAttention(unmuted, { sess_child: 14 })).toBe('pending-permission')
  expect(unmuted).toMatchObject({ mute_seq: 14, read_seq: 8, pending_permission_count: 1, pending_input: true })
})

test('an unconfirmed answer remains visible in history after it stops requesting a new reply', () => {
  const submitted = event(11, 'agent.input.submitted', { request_id: 'copy', delivery: 'async' }, 'started')
  const failed = event(13, 'agent.input.failed', { request_id: 'copy', delivery: 'async', error: 'Unconfirmed' }, 'failed')
  const sending = apply(snapshot, question, submitted)
  expect(sending.pending_input).toBe(true)
  expect(apply(sending, failed)).toMatchObject({ pending_input: false, status: 'running' })
  expect(pendingUserInputRequest([question, submitted, failed])).toMatchObject({
    requestID: 'copy', deliveryError: 'Unconfirmed', submitting: false,
  })
})

test('tool, file and token events update durable counts once across gaps and transient output', () => {
  const start = event(9, 'tool.call.started', { item_id: 'test', command: 'bun test' }, 'started')
  const delta = event(13, 'tool.call.delta', { item_id: 'test', text: 'Testing' }, 'delta')
  const done = event(16, 'tool.call.completed', { item_id: 'test', exit_code: 0 })
  const edit = event(19, 'file.change.started', { item_id: 'edit', paths: ['menu.ts'] }, 'started')
  const usage = event(22, 'provider.codex.event', { provider_event_type: 'thread/tokenUsage/updated', session_total_tokens: 850 })
  const live = apply(snapshot, start, delta)
  expect(live).toMatchObject({ last_event_seq: 9, event_count: 5, tool_count: 2, token_count: 500 })
  const result = apply(live, start, done, edit, usage, edit, usage)
  expect(result).toMatchObject({
    last_event_seq: 22, event_count: 8, tool_count: 3, token_count: 850,
    status: 'running', read_seq: 8, updated_at: snapshot.updated_at,
  })
})

test('one of two questions can resolve during replay and the last one can be withdrawn', () => {
  const a = { ...snapshot, pending_input: true, last_event_seq: 11 }
  const first = event(12, 'agent.input.answered', {
    request_id: 'a', session_pending_input_count: 1, session_pending_permission_count: 0,
  })
  const waiting = apply(a, first, first)
  expect(waiting.pending_input).toBe(true)
  expect(apply(waiting, event(14, 'agent.input.cancelled', {
    request_id: 'b', session_pending_input_count: 0, session_pending_permission_count: 0,
  })).pending_input).toBe(false)
  expect(apply(waiting, event(14, 'agent.input.cancelled', { request_id: 'b' })).pending_input).toBe(false)
})

test('a late resolution cannot clear a permission in the next run', () => {
  const start = [permission(10, 'p'), event(11, 'agent.run.completed', {}), event(12, 'agent.run.started', {}), permission(13, 'q')]
  const late = event(15, 'agent.permission.resolved', {
    request_id: 'p', session_pending_input_count: 0, session_pending_permission_count: 1,
  })
  expect(apply(snapshot, ...start, late).pending_permission_count).toBe(1)
  expect(apply(apply(snapshot, ...start), late, late).pending_permission_count).toBe(1)
  expect(pendingPermissionRequests([...start, late]).map(request => request.request_id)).toEqual(['q'])
})

test('invalid counts and non-control payloads cannot replace pending state', () => {
  for (const count of [-1, 3.5, Number.MAX_SAFE_INTEGER + 1, '1', null]) {
    const control = event(16, 'agent.permission.requested', {
      session_pending_input_count: count, session_pending_permission_count: count,
    })
    expect(apply(snapshot, question, control)).toMatchObject({ pending_input: true, pending_permission_count: 1 })
  }
  const unrelated = event(20, 'tool.call.completed', { session_pending_input_count: 0, session_pending_permission_count: 3 })
  expect(apply(snapshot, question, unrelated)).toMatchObject({ pending_input: true, pending_permission_count: 0 })
})

test('dismissed outcomes stay read across live pin updates, reconnect and duplicate replay', () => {
  const initial = { ...snapshot, last_outcome_seq: 0 }
  const completed = event(10, 'agent.run.completed', {})
  const statusUpdate = event(11, 'session.status.updated', { status: 'idle' })
  const pin = event(12, 'session.pin.updated', { pinned_at: snapshot.updated_at })
  const unpin = event(13, 'session.pin.updated', { pinned_at: null })
  const displayed = apply(initial, completed, statusUpdate)
  expect(inboxProjection([displayed], {}).outcomes).toEqual([displayed])
  const dismissedThrough = latestSessionOutcomeSeq(displayed)
  expect(dismissedThrough).toBe(10)
  expect(latestSessionSeq(displayed)).toBe(11)

  const live = apply(displayed, pin, unpin, pin, completed)
  const reconnected = { ...live, last_outcome_seq: completed.seq, read_seq: dismissedThrough }
  expect(live).toMatchObject({ last_outcome_seq: 10, last_event_seq: 13, pinned_at: null })
  expect(inboxProjection([live], { [live.id]: dismissedThrough }).count).toBe(0)
  expect(inboxProjection([reconnected], {}).count).toBe(0)
  expect(sessionAttention(reconnected, {})).toBeNull()

  const restarted = event(14, 'agent.run.started', {}, 'started')
  const cancelled = event(15, 'agent.run.cancelled', {}, 'cancelled')
  const failed = event(17, 'agent.run.failed', {}, 'failed')
  const nextRun = apply(reconnected, restarted, cancelled)
  expect(inboxProjection([nextRun], {}).count).toBe(0)
  const nextResult = apply(nextRun, failed, failed)
  expect(nextResult).toMatchObject({ last_outcome_seq: 17, last_event_seq: 17, status: 'failed' })
  expect(inboxProjection([nextResult], { [live.id]: dismissedThrough }).outcomes).toEqual([nextResult])
})

test('no known outcome and a missing legacy outcome use distinct unread rules', () => {
  const pin = event(12, 'session.pin.updated', { pinned_at: snapshot.updated_at })
  const idle = { ...snapshot, status: 'idle' as const }
  expect(inboxProjection([apply({ ...idle, last_outcome_seq: 0 }, pin)], {}).count).toBe(0)
  expect(inboxProjection([apply(idle, pin)], {}).count).toBe(1)
  expect(apply(idle, event(14, 'agent.run.completed', {})).last_outcome_seq).toBe(14)
})

test('a late outcome fills a known cursor without replaying stale status or controls', () => {
  const newer = { ...snapshot, last_outcome_seq: 5, pending_input: true }
  const late = event(7, 'agent.run.failed', {}, 'failed')
  const result = apply(newer, late, late, event(6, 'agent.run.completed', {}))
  expect(result).toMatchObject({
    last_outcome_seq: 7, last_event_seq: 8, event_count: 4, status: 'running', pending_input: true,
  })
  expect(inboxProjection([result], {})).toMatchObject({ requests: [{ question: true }], outcomes: [], count: 1 })
  expect(apply(snapshot, late).last_outcome_seq).toBeUndefined()
})
