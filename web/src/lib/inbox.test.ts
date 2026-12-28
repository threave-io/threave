import type { Session } from '@/lib/api'
import { inboxProjection } from '@/lib/inbox'

const finished: Session = {
  id: 'finished',
  title: 'Search filters',
  agent_type: 'codex',
  status: 'idle',
  workspace_path: '/repo',
  event_count: 7,
  last_event_seq: 12,
  tool_count: 2,
  created_at: '2026-12-28T10:00:00Z',
  updated_at: '2026-12-28T10:42:00Z',
  completed_at: '2026-12-28T10:41:00Z',
  archived_at: null,
}

test('groups both active request families by session even after that session is read', () => {
  const approval = { ...finished, id: 'approval', pending_permission_count: 1 }
  const question = { ...finished, id: 'question', pending_input: true }
  const both = { ...approval, id: 'both', status: 'running' as const, pending_permission_count: 2, pending_input: true }
  const result = inboxProjection([approval, question, both, finished], { both: 12, approval: 12 })

  expect(result.requests.map(({ session, label }) => [session.id, label])).toEqual([
    ['approval', 'Needs approval'],
    ['question', 'Needs input'],
    ['both', '2 approvals · Needs input'],
  ])
  expect(result.outcomes).toEqual([finished])
  expect(result.count).toBe(4)
})

test('excludes muted and archived sessions and respects both clients’ read and mute watermarks', () => {
  const failed = { ...finished, id: 'failed', status: 'failed' as const }
  const sessions: Session[] = [
    failed,
    { ...finished, id: 'muted-outcome', muted: true },
    { ...finished, id: 'muted-request', muted: true, pending_input: true },
    { ...finished, id: 'archived-request', archived_at: finished.updated_at, pending_permission_count: 1 },
    { ...finished, id: 'archived-outcome', archived_at: finished.updated_at },
    { ...finished, id: 'muted-through', mute_seq: 12 },
    { ...finished, id: 'local-read' },
    { ...finished, id: 'server-read', read_seq: 12 },
    { ...finished, id: 'running', status: 'running' },
  ]
  expect(inboxProjection(sessions, { 'local-read': 12, 'server-read': 8 })).toEqual({
    requests: [], outcomes: [failed], count: 1,
  })
})

test('dismissal marks only the displayed sequence and replay groups a later update once', () => {
  const request = { ...finished, id: 'request', pending_input: true }
  const first = inboxProjection([finished, request], {})
  const dismissed = { [first.outcomes[0].id]: 12 }
  expect(inboxProjection([finished, request], dismissed)).toEqual({
    requests: first.requests, outcomes: [], count: 1,
  })

  const updated = { ...finished, last_event_seq: 13, read_seq: 12 }
  expect(inboxProjection([updated, updated, request, request], dismissed)).toEqual({
    requests: first.requests, outcomes: [updated], count: 2,
  })
  expect(inboxProjection([{ ...updated, read_seq: 13 }, request], {})).toEqual({
    requests: first.requests, outcomes: [], count: 1,
  })
})

test('never invents a request from absent metadata and tolerates older idle summaries', () => {
  const legacy = { ...finished, last_event_seq: undefined, completed_at: null }
  expect(inboxProjection([legacy], { finished: 6 })).toEqual({
    requests: [], outcomes: [legacy], count: 1,
  })
  expect(inboxProjection([{ ...legacy, event_count: 0 }], {})).toEqual({
    requests: [], outcomes: [], count: 0,
  })
})
