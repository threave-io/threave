import type { AgentEvent, Session } from '@/lib/api'
import { pendingSessionRequests, recentSessionActivity, sessionProjection } from '@/lib/session-projection'

const child: Session = {
  id: 'sess_child', parent_session_id: 'sess_parent', title: 'Checkout tests', agent_type: 'fake',
  workspace_path: '/workspace', status: 'idle', created_at: '2026-06-12T16:00:00Z',
  updated_at: '2026-06-12T16:00:08Z', completed_at: null, archived_at: null,
  event_count: 4, last_event_seq: 8, tool_count: 1,
}

function event(seq: number, type: string, payload: unknown = {}, status = 'completed'): AgentEvent {
  return {
    id: 'evt_' + seq, session_id: child.id, seq, type, status, role: 'assistant',
    created_at: new Date(Date.parse(child.created_at) + seq * 1000).toISOString(),
    payload,
  }
}

test('an idle summary distinguishes missing detail from known empty controls and work outcomes', () => {
  expect(sessionProjection(child, {})).toEqual({
    sessionID: child.id, execution: 'idle', lastSeq: 8, lastActivityAt: null,
    pendingPermissionCount: null, pendingInput: null, unread: true, attention: 'unseen-idle',
  })
  expect(sessionProjection({ ...child, pending_permission_count: 0, pending_input: false,
    last_event_seq: undefined, last_activity_at: child.updated_at }, { sess_child: 4 })).toMatchObject({
    lastSeq: 4, lastActivityAt: child.updated_at, pendingPermissionCount: 0, pendingInput: false,
    unread: false, attention: null,
  })
})

test('reading a running child preserves multiple approvals and an independent question', () => {
  const session = { ...child, status: 'running' as const, pending_permission_count: 2, pending_input: true }
  expect(sessionProjection(session, { sess_child: 8 })).toMatchObject({
    execution: 'running', attention: 'pending-permission', pendingPermissionCount: 2,
    pendingInput: true, unread: false,
  })
  expect(sessionProjection({ ...session, pending_permission_count: 0 }, {})).toMatchObject({
    attention: 'pending-input', pendingInput: true, unread: false,
  })
})

test.each([{ muted: true }, { archived_at: child.updated_at }])('suppresses alerts while keeping request state for %o', flags => {
  expect(sessionProjection({ ...child, ...flags, pending_permission_count: 1, pending_input: true }, {}))
    .toMatchObject({ attention: null, pendingPermissionCount: 1, pendingInput: true })
  expect(sessionProjection({ ...child, ...flags }, {})).toMatchObject({ attention: null, unread: true })
})

test('unread respects both read positions and the unmute boundary without inventing failure notifications', () => {
  expect(sessionProjection({ ...child, read_seq: 8 }, { sess_child: 1 })).toMatchObject({ unread: false, attention: null })
  expect(sessionProjection({ ...child, read_seq: 1 }, { sess_child: 8 })).toMatchObject({ unread: false, attention: null })
  expect(sessionProjection({ ...child, mute_seq: 8 }, {})).toMatchObject({ unread: false, attention: null })
  expect(sessionProjection({ ...child, status: 'failed', mute_seq: 5 }, { sess_parent: 9 }))
    .toMatchObject({ execution: 'failed', unread: true, attention: null })
})

test('tracks absent, partial and up-to-date evidence without assuming contiguous sequences', () => {
  const first = event(1, 'agent.run.started', {}, 'started')
  const plan = event(6, 'agent.plan.completed', { text: 'Check the cart.' })
  const elsewhere = { ...event(10, 'agent.run.failed'), session_id: 'other' }
  const delta = event(12, 'agent.message.delta', { text: 'Partial' }, 'delta')
  const transient = { ...event(14, 'agent.message.completed'), transient: true }
  expect(recentSessionActivity(child)).toEqual({ throughSeq: null, lagging: null, items: [] })
  expect(recentSessionActivity(child, [elsewhere])).toEqual({ throughSeq: 0, lagging: true, items: [] })
  const partial = [delta, first, elsewhere, plan, transient]
  expect(recentSessionActivity(child, partial)).toEqual({
    throughSeq: 6, lagging: true,
    items: [{ event: plan, label: 'Plan', failed: false }, { event: first, label: 'Run started', failed: false }],
  })
  expect(recentSessionActivity(child, [...partial, event(8, 'session.status.updated')]))
    .toMatchObject({ throughSeq: 8, lagging: false })
})

test('orders overlapping tool evidence by completion and deduplicates replay without changing source events', () => {
  const start = event(1, 'tool.call.started', { item_id: 'a', command: 'bun test' }, 'started')
  const other = event(3, 'tool.call.completed', { item_id: 'b', command: 'git status', exit_code: 0 })
  const end = event(8, 'tool.call.completed', { item_id: 'a', exit_code: 1, aggregated_output: '1 failed' })
  const replay = Object.freeze([end, start, other, { ...end }])
  const result = recentSessionActivity(child, replay)
  expect(result.items).toEqual([
    { event: end, label: 'bun test', failed: true, sources: [start, end] },
    { event: other, label: 'git status', failed: false },
  ])
  expect(result.items[0].event).toBe(end)
  expect(recentSessionActivity(child, replay, 1).items).toEqual(result.items.slice(0, 1))
  expect(recentSessionActivity(child, replay, 0).items).toEqual([])
})

test('keeps the last real message above token, provider and session bookkeeping', () => {
  const message = event(2, 'agent.message.completed', { text: 'Still needs QA.' })
  const history = [
    message, event(3, 'provider.codex.event', { provider_event_type: 'thread/tokenUsage/updated' }),
    event(4, 'provider.claude.event', { usage: { total_tokens: 1400 } }),
    event(5, 'provider.opencode.event', { provider_event_type: 'usage_update' }),
    event(6, 'session.mute.updated', { muted: true }), event(7, 'unknown.event'), event(8, 'session.pin.updated'),
  ]
  expect(recentSessionActivity(child, history)).toEqual({
    throughSeq: 8, lagging: false, items: [{ event: message, label: 'Agent message', failed: false }],
  })
})

test('past requests and cancellations remain historical evidence after they stop being actionable', () => {
  const history = [
    event(1, 'agent.input.requested', { request_id: 'a' }), event(2, 'agent.permission.requested', { request_id: 'b' }),
    event(4, 'agent.input.cancelled', { request_id: 'a' }), event(6, 'agent.permission.resolved', { request_id: 'b' }),
    event(8, 'agent.run.cancelled', {}, 'cancelled'),
  ]
  expect(recentSessionActivity(child, history).items.map(item => item.label))
    .toEqual(['Run cancelled', 'Approval resolved', 'Question withdrawn', 'Approval requested'])
  expect(sessionProjection({ ...child, pending_permission_count: 0, pending_input: false }, { sess_child: 8 }))
    .toMatchObject({ pendingPermissionCount: 0, pendingInput: false, attention: null })
})

test('distinguishes tool delivery, tool errors and run failure using structured evidence', () => {
  const history = [
    event(1, 'tool.call.completed', { item_id: 'a', command: 'cat log.txt', aggregated_output: 'Failure', exit_code: 0 }),
    event(2, 'tool.call.completed', { item_id: 'b', command: 'bun test', is_error: true }),
    event(3, 'tool.call.completed', { item_id: 'c', command: 'git diff --quiet', exit_code: '1' }),
    event(4, 'file.change.completed', { paths: ['src/cart.ts'] }),
    event(5, 'agent.input.failed', { error: 'Unconfirmed' }, 'failed'),
    event(7, 'agent.run.failed', { error: 'Failed' }, 'failed'),
    event(8, 'session.status.updated', { status: 'failed' }, 'failed'),
  ]
  expect(recentSessionActivity(child, history, 10).items.map(({ label, failed }) => [label, failed]))
    .toEqual([
      ['Run failed', true], ['Answer not confirmed', true], ['cart.ts', false],
      ['git diff --quiet', true], ['bun test', true], ['cat log.txt', false],
    ])
})

test('preserves distinct runs when a provider reuses a tool ID after reconnect', () => {
  const before = event(2, 'tool.call.completed', { item_id: 'a', command: 'bun test' }, 'failed')
  const terminal = event(3, 'agent.run.failed', {}, 'failed')
  const start = event(6, 'agent.run.started', {}, 'started')
  const after = event(8, 'tool.call.completed', { item_id: 'a', command: 'bun run build' })
  const replay = [before, terminal, start, { ...terminal }, after]
  expect(recentSessionActivity(child, replay).items.map(item => item.event)).toEqual([after, start, terminal, before])
})

test('actionable sessions keep approval and input independent and suppress muted or archived alerts', () => {
  const pending = { ...child, status: 'running' as const, pending_input: true, pending_permission_count: 2 }
  expect(pendingSessionRequests([
    pending, { ...pending, id: 'muted', muted: true }, { ...pending, id: 'archived', archived_at: child.updated_at },
    { ...child, id: 'done' },
  ], {})).toEqual([{ session: pending, approvals: 2, question: true, label: '2 approvals · Needs input' }])
})
