import { act, fireEvent, render, screen, within } from '@testing-library/react'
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
    onOpenSource: vi.fn(), onDraft: vi.fn<(text: string) => void>(),
    onArchive: vi.fn<(id: string, seq: number) => Promise<void>>(async () => {}),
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

function select(index: number) {
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Session ' + index + ' (sess_' + index + ')' }))
}

function resetSearch() {
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
}

test('previews selected questions and passes only the visible child IDs to an editable draft', () => {
  const data = props()
  const view = render(<SessionWork {...data} />)
  resetSearch()
  expect(screen.getAllByRole('checkbox').every(control => !(control as HTMLInputElement).checked)).toBe(true)
  select(0)
  select(1)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'sess_0' } })
  view.unmount()
  render(<SessionWork {...data} />)
  expect(screen.getByText(/1 selected in view · 1 hidden or unavailable/)).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Selected summary' }))
  expect(within(screen.getByRole('list', { name: 'Selected summary' })).getByText(/Smoke passed/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Preview questions' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent('sess_0')
  expect(dialog).not.toHaveTextContent('sess_1')
  expect(data.onDraft).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Open parent draft' }))
  expect(data.onDraft).toHaveBeenCalledWith(expect.stringContaining('- sess_0\n'))
  expect(data.onDraft.mock.calls[0][0]).not.toContain('sess_1')
  expect(data.onArchive).not.toHaveBeenCalled()
  resetSearch()
})

test('excludes running, actionable, muted actionable, archived, nested, hidden and unknown targets', () => {
  const sessions = [
    children[0], { ...children[1], status: 'running' as const },
    { ...children[2], pending_input: true }, { ...children[3], pending_permission_count: 1, muted: true },
    { ...children[4], archived_at: parent.updated_at }, { ...children[5], child_count: 1 },
    { ...children[6], last_event_seq: undefined }, { ...children[7], parent_session_id: 'sess_0' },
    children[8], children[9], children[10],
  ]
  const data = props(sessions)
  const { rerender } = render(<SessionWork {...data} />)
  resetSearch()
  for (const index of [0, 1, 2, 3, 5, 6, 8, 9, 10]) select(index)
  expect(screen.queryByRole('checkbox', { name: /sess_[47]/ })).not.toBeInTheDocument()
  rerender(<SessionWork {...data} sessions={sessions.filter(child => child.id !== 'sess_10')} />)
  fireEvent.change(screen.getByLabelText('Reported stage'), { target: { value: 'Unknown' } })
  fireEvent.click(screen.getByRole('button', { name: 'Review archive' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent('sess_8')
  expect(dialog).toHaveTextContent('sess_9')
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 10]) expect(dialog).not.toHaveTextContent('sess_' + index)
  expect(data.onArchive).not.toHaveBeenCalled()
})

test('invalidates a reviewed receipt when live state changes and requires a new preview', () => {
  const data = props()
  const { rerender } = render(<SessionWork {...data} />)
  resetSearch()
  select(0)
  fireEvent.click(screen.getByRole('button', { name: 'Review archive' }))
  expect(screen.getByRole('dialog')).toHaveTextContent('Reviewed event sequence 0')
  rerender(<SessionWork {...data} sessions={data.sessions.map(child =>
    child.id === 'sess_0' ? { ...child, last_event_seq: 14 } : child)} />)
  expect(screen.getByRole('button', { name: 'Archive 1 child' })).toBeDisabled()
  expect(data.onArchive).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  fireEvent.click(screen.getByRole('button', { name: 'Review archive' }))
  expect(screen.getByRole('dialog')).toHaveTextContent('Reviewed event sequence 14')
})

test('confirms exact receipts, reports individual results and requires refresh and fresh review after failure', async () => {
  const data = props()
  data.onArchive.mockImplementation(async id => {
    if (id === 'sess_1') throw new Error('Preview shutdown failed after archive')
  })
  data.onRefresh.mockRejectedValueOnce(new Error('offline'))
  render(<SessionWork {...data} />)
  resetSearch()
  select(0)
  select(1)
  fireEvent.click(screen.getByRole('button', { name: 'Review archive' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent(/clears pins.*pauses schedules.*cancels queued scheduled work.*stops hosted previews/)
  expect(data.onArchive).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Archive 2 children' }))
  expect(await screen.findByText('Preview shutdown failed after archive')).toBeInTheDocument()
  expect(await screen.findByText(/Refresh failed/)).toBeInTheDocument()
  expect(data.onArchive.mock.calls).toEqual([['sess_0', 0], ['sess_1', 1]])
  expect(screen.getByRole('button', { name: 'Review archive' })).toBeDisabled()
  expect(screen.getByRole('checkbox', { name: /sess_0/ })).not.toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Select Session 1 (sess_1)' })).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh session data' }))
  await screen.findByText(/Session data refreshed/)
  fireEvent.click(screen.getByRole('button', { name: 'Review archive' }))
  expect(screen.getByRole('dialog')).toHaveTextContent('sess_1')
  expect(screen.getByRole('dialog')).not.toHaveTextContent('sess_0')
  expect(data.onArchive).toHaveBeenCalledTimes(2)
})

test('offline and blocked storage leave Work readable and prevent archive', () => {
  const readStorage = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
  const writeStorage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
  try {
    const data = props()
    render(<SessionWork {...data} offline />)
    resetSearch()
    select(0)
    expect(screen.getByText(/Offline/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Review archive' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Preview questions' })).toBeEnabled()
    expect(data.onArchive).not.toHaveBeenCalled()
  } finally {
    readStorage.mockRestore()
    writeStorage.mockRestore()
  }
})

test('skips a later child whose state changes while the first archive is in flight', async () => {
  const data = props()
  let finishArchive = () => {}
  const firstArchive = new Promise<void>(resolve => { finishArchive = resolve })
  data.onArchive.mockReturnValueOnce(firstArchive)
  const { rerender } = render(<SessionWork {...data} />)
  resetSearch()
  select(0)
  select(1)
  fireEvent.click(screen.getByRole('button', { name: 'Review archive' }))
  fireEvent.click(screen.getByRole('button', { name: 'Archive 2 children' }))
  expect(screen.getByText('Archiving', { exact: false })).toBeInTheDocument()
  expect(data.onArchive.mock.calls).toEqual([['sess_0', 0]])

  rerender(<SessionWork {...data} sessions={data.sessions.map(child =>
    child.id === 'sess_1' ? { ...child, pending_input: true } : child)} />)
  await act(async () => finishArchive())
  expect(screen.getByText('Session state or connection changed after review.')).toBeInTheDocument()
  expect(data.onArchive.mock.calls).toEqual([['sess_0', 0]])
  expect(data.onRefresh).toHaveBeenCalledOnce()
})
