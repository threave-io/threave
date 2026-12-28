import type { AgentEvent } from '@/lib/api'
import { pendingPermissionRequests, pendingUserInputRequest } from '@/lib/events'
import { reconcileControlEvents, unresolvedControlEvents } from '@/lib/control-events'

function event(seq: number, type: string): AgentEvent {
  return { id: `e${seq}`, session_id: 's', seq, type, role: 'assistant', status: 'completed', created_at: '', payload: { delivery: 'async', request_id: 'q', questions: [{ id: 'one', question: 'Choose?', is_other: true, options: [] }] } }
}

test('pending questions are restored independently of truncated history pages', () => {
  const request = event(2, 'agent.input.requested')
  const state = reconcileControlEvents([], { events: [event(10000, 'agent.thinking.started')], input_events: [request] })
  expect(pendingUserInputRequest(state)?.requestID).toBe('q')
  expect(unresolvedControlEvents([...state, ...Array.from({ length: 2000 }, (_, index) => event(index + 10001, 'tool.call.completed'))])).toEqual([request])
})

test('a stale snapshot cannot resurrect a question answered or closed during its request', () => {
  const request = event(2, 'agent.input.requested')
  for (const type of ['agent.input.answered', 'agent.input.cancelled', 'agent.run.completed', 'agent.run.cancelled']) {
    const current = unresolvedControlEvents([request, event(20, type)])
    const merged = reconcileControlEvents(current, { events: [event(19, 'agent.thinking.started')], input_events: [request] })
    expect(pendingUserInputRequest(merged)).toBeNull()
  }
})

test('authoritative empty snapshot clears stale controls even when browsing older transcript pages', () => {
  const request = event(2, 'agent.input.requested')
  const page = { first_seq: 2, last_seq: 2, server_last_seq: 20, has_older: false, has_newer: true, starts_mid_turn: false, ends_mid_turn: true }
  expect(reconcileControlEvents([request], { events: [request], page, input_events: [] })).toEqual([])
})

function permission(seq: number): AgentEvent {
  return { ...event(seq, 'agent.permission.requested'), payload: {
    request_id: 'q', command: 'bun test', options: [{ id: 'allow', decision: 'allow', label: 'Allow once' }],
  } }
}

test('an approval and a question with the same ID use independent snapshots', () => {
  const question = event(3, 'agent.input.requested')
  const approval = permission(4)
  const history = { events: [event(500, 'agent.thinking.started')], permission_events: [approval], input_events: [question] }
  const state = reconcileControlEvents([], history)
  expect(pendingUserInputRequest(state)?.requestID).toBe('q')
  expect(pendingPermissionRequests(state)).toHaveLength(1)
  const after = reconcileControlEvents([...state, event(501, 'agent.permission.cancelled')], history)
  expect(pendingPermissionRequests(after)).toEqual([])
  expect(pendingUserInputRequest(after)?.requestID).toBe('q')
})

test('only an explicit permission snapshot supersedes the older server transcript', () => {
  const approval = permission(2)
  const history = { events: [approval], input_events: [] }
  expect(reconcileControlEvents([], history)).toEqual([approval])
  expect(reconcileControlEvents([approval], { ...history, permission_events: [] })).toEqual([])
  const raced = reconcileControlEvents([event(7, 'agent.permission.resolved')], { ...history, permission_events: [approval] })
  expect(pendingPermissionRequests(raced)).toEqual([])
  expect(reconcileControlEvents([approval], { events: [event(20, 'agent.run.completed')], input_events: [] }))
    .toEqual([event(20, 'agent.run.completed')])
})

test('request IDs may repeat after a terminal boundary', () => {
  const entries = [
    permission(2), event(3, 'agent.input.requested'), event(4, 'agent.permission.resolved'),
    event(5, 'agent.input.cancelled'), event(6, 'agent.run.completed'), event(7, 'agent.run.started'),
    permission(8), event(9, 'agent.input.requested'),
  ]
  for (const events of [entries, unresolvedControlEvents(entries)]) {
    expect(pendingPermissionRequests(events).map(value => value.seq)).toEqual([8])
    expect(pendingUserInputRequest(events)?.seq).toBe(9)
  }
})

test.each(['agent.input.submitted', 'agent.input.failed'])('retains %s delivered before the request snapshot', type => {
  const request = event(2, 'agent.input.requested')
  const current = unresolvedControlEvents([event(20, type)])
  const merged = reconcileControlEvents(current, { events: [event(19, 'agent.thinking.started')], input_events: [request] })
  const question = pendingUserInputRequest(merged)
  expect(question?.submitting).toBe(type === 'agent.input.submitted')
  expect(Boolean(question?.deliveryError)).toBe(type === 'agent.input.failed')
  const cancelled = unresolvedControlEvents([event(19, 'agent.input.cancelled'), event(20, type)])
  expect(cancelled.map(item => item.type)).toEqual(['agent.input.cancelled'])
})
