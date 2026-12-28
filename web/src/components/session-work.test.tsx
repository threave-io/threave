import { fireEvent, render, screen, within } from '@testing-library/react'
import type { AgentEvent, Session } from '@/lib/api'
import { SessionWork } from './session-work'

const parent: Session = {
  id: 'audit', title: 'Atlas release audit', agent_type: 'codex', status: 'idle',
  workspace_path: '/atlas', event_count: 0, tool_count: 0, completed_at: null,
  archived_at: null, created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:42:00Z',
}

const children = Array.from({ length: 100 }, (_, index): Session => ({
  ...parent, id: 'sess_' + index, title: 'Session ' + index, parent_session_id: parent.id,
  child_count: 0, last_event_seq: index, pending_input: false, pending_permission_count: 0,
  last_activity_at: '2026-12-08T10:41:00Z',
}))

const source: AgentEvent = {
  id: 'report', session_id: parent.id, seq: 11, type: 'agent.message.completed',
  role: 'assistant', status: 'completed', created_at: '2026-12-08T10:42:00Z',
  payload: { text: [
    '| Session | Status | Evidence | Advice |', '| --- | --- | --- | --- |',
    '| [ATL-284](/sessions/sess_0) | Deployed | Smoke passed | Archive |',
    ...[1, 2, 3].map(index => '| sess_' + index + ' | In review | PR pending | Hold |'),
  ].join('\n') },
}

function props(sessions = children.slice(0, 20)) {
  return {
    session: parent, sessions, events: [source], read: {}, offline: false, onOpenChild: vi.fn(),
    onOpenSource: vi.fn(), onDraft: vi.fn(), onArchive: vi.fn(async () => {}),
    onRefresh: vi.fn(async () => {}),
  }
}

beforeEach(() => sessionStorage.clear())

test.each([20, 100])('shows independent state and exact evidence among %i children', count => {
  const sessions = children.slice(0, count)
  sessions[1] = { ...sessions[1], status: 'running', pending_input: true, pending_permission_count: 2 }
  const data = props([...sessions, { ...children[0], id: 'nested', parent_session_id: 'sess_0' }])
  const { container } = render(<SessionWork {...data} />)
  expect(screen.getByText(count + ' of ' + count + ' shown')).toBeInTheDocument()
  expect(screen.queryByText('nested')).not.toBeInTheDocument()
  expect(screen.getByText('2 approvals')).toBeInTheDocument()
  expect(screen.getByText('Needs input')).toBeInTheDocument()
  expect(screen.getAllByText('In review')).toHaveLength(4)
  expect(screen.getByText('Archive recommendation')).toBeInTheDocument()
  expect(container.querySelector('time[datetime="2026-12-08T10:42:00Z"]')).toBeInTheDocument()
  fireEvent.click(screen.getAllByRole('button', { name: 'Source #11' })[0])
  expect(data.onOpenSource).toHaveBeenCalledWith(11)
  expect(data.onArchive).not.toHaveBeenCalled()
})

test('filters search, execution and reported stage and restores the board and scroll on child return', () => {
  const data = props()
  const { unmount } = render(<SessionWork {...data} />)
  fireEvent.change(screen.getByLabelText('Search children'), { target: { value: 'sess_0' } })
  fireEvent.change(screen.getByLabelText('Reported stage'), { target: { value: 'Deployed' } })
  fireEvent.change(screen.getByLabelText('Execution'), { target: { value: 'Idle' } })
  fireEvent.click(screen.getByRole('button', { name: 'Board' }))
  const lane = screen.getByRole('region', { name: 'Deployed' })
  const work = screen.getByRole('region', { name: 'Session work' })
  work.scrollTop = 77
  fireEvent.click(within(lane).getByRole('button', { name: 'Session 0' }))
  expect(data.onOpenChild).toHaveBeenCalledWith('sess_0')
  unmount()

  render(<SessionWork {...data} />)
  expect(screen.getByRole('region', { name: 'Session work' }).scrollTop).toBe(77)
  expect(screen.getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('1 of 20 shown')).toBeInTheDocument()
})
