import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Session } from '@/lib/api'
import { WorkspaceHome } from './workspace-home'

const created = '2026-12-28T09:00:00Z'
const activity = '2026-12-28T10:00:00Z'

function session(id: string, title: string, overrides: Partial<Session> = {}): Session {
  return {
    id: `sess_${id}`, title, agent_type: 'codex', status: 'idle', workspace_path: '/repo',
    event_count: 0, tool_count: 0, created_at: created, updated_at: created,
    completed_at: null, archived_at: null, ...overrides,
  }
}

function props(sessions: Session[] = []) {
  return {
    sessions, read: {}, offline: false, loading: false,
    onOpenSession: vi.fn(), onOpenWork: vi.fn(), onNewSession: vi.fn(), onOpenInsights: vi.fn(),
  }
}

function section(name: string) {
  return within(screen.getByRole('region', { name }))
}

test('prioritizes Inbox requests and routes child and parent Work navigation by exact ID', async () => {
  const user = userEvent.setup()
  const parent = session('parent', 'Release audit')
  const child = session('child', 'Inspect release', {
    parent_session_id: parent.id, status: 'running', pending_permission_count: 2,
    pending_input: true, last_event_seq: 10, read_seq: 10,
  })
  const other = session('other', 'Inspect release')
  const options = props([parent, child, other, child])
  render(<WorkspaceHome {...options} />)

  expect(screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent)).toEqual([
    'Waiting for you1', 'Running work1', 'Unread outcomes', 'Continue working', 'Recent activity',
  ])
  const requests = section('Waiting for you')
  expect(requests.getAllByRole('listitem')).toHaveLength(1)
  const link = requests.getByRole('link', { name: /Inspect release.*2 approvals.*Needs input.*Child of Release audit/ })
  expect(link).toHaveAttribute('href', '/sessions/sess_child')

  await user.tab()
  expect(screen.getByRole('button', { name: 'Insights' })).toHaveFocus()
  await user.tab()
  await user.tab()
  expect(link).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(options.onOpenSession).toHaveBeenCalledExactlyOnceWith(child.id)

  await user.click(section('Continue working').getByRole('button', { name: 'Open Work for Release audit' }))
  expect(options.onOpenWork).toHaveBeenCalledExactlyOnceWith(parent.id)
  expect(section('Running work').getByText('Running')).toBeInTheDocument()
})

test('matches Inbox visibility and read watermarks while keeping muted work visible', () => {
  const failed = session('failed', 'Build', { status: 'failed', last_event_seq: 10 })
  const ended = session('ended', 'Tests', { last_event_seq: 10, completed_at: activity })
  const idle = session('idle', 'Review', { last_event_seq: 10 })
  const muted = session('muted', 'Muted run', { muted: true, pending_input: true, status: 'running' })
  const archived = session('archive', 'Archived', { archived_at: created, pending_input: true, status: 'running' })
  const read = session('read', 'Read', { read_seq: 10, last_event_seq: 10 })
  const covered = session('covered', 'Muted through', { mute_seq: 10, last_event_seq: 10 })
  const options = props([failed, ended, idle, muted, archived, read, covered])
  const { rerender } = render(<WorkspaceHome {...options} />)

  expect(section('Waiting for you').getByText('No pending requests')).toBeInTheDocument()
  const outcomes = section('Unread outcomes')
  expect(outcomes.getAllByRole('listitem')).toHaveLength(3)
  expect(outcomes.getByText('Run failed')).toBeInTheDocument()
  expect(outcomes.getByText('Run ended')).toBeInTheDocument()
  expect(outcomes.getByText('Session idle')).toBeInTheDocument()
  expect(section('Running work').getByText('Muted run')).toBeInTheDocument()
  expect(screen.queryByText('Archived')).toBeNull()

  rerender(<WorkspaceHome {...options} read={{ [failed.id]: 10, [ended.id]: 10, [idle.id]: 10 }} />)
  expect(outcomes.getByText('No unread outcomes')).toBeInTheDocument()

  const late = { ...failed, last_event_seq: 11 }
  rerender(<WorkspaceHome {...options} sessions={[...options.sessions, late, late]} read={{
    [failed.id]: 10, [ended.id]: 10, [idle.id]: 10,
  }} />)
  expect(outcomes.getAllByRole('listitem')).toHaveLength(1)
  expect(outcomes.getByText('Run failed')).toBeInTheDocument()
})

test('orders recent meaningful activity by actual time and omits missing or invalid activity', () => {
  const first = session('first', 'First activity', { last_activity_at: '2026-12-28T10:30:00+01:00' })
  const latest = session('latest', 'Latest activity', { last_activity_at: activity })
  const unknown = session('unknown', 'Unknown activity', { updated_at: activity, last_activity_at: 'invalid' })
  render(<WorkspaceHome {...props([first, unknown, latest])} />)
  expect(section('Recent activity').getAllByRole('link').map(link => link.getAttribute('href')))
    .toEqual(['/sessions/sess_latest', '/sessions/sess_first'])
  expect(section('Recent activity').getAllByLabelText(/^Last activity ·/, { selector: 'time' })).toHaveLength(2)
  expect(section('Continue working').getByText('Unknown activity')).toBeInTheDocument()
})

test('distinguishes loading, offline and an empty workspace and keeps cached navigation available', async () => {
  const user = userEvent.setup()
  const options = props()
  const { rerender } = render(<WorkspaceHome {...options} loading />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading sessions')
  expect(screen.queryByText('No sessions yet')).toBeNull()

  rerender(<WorkspaceHome {...options} offline loading />)
  expect(screen.getByRole('status')).toHaveTextContent('No saved sessions available')
  expect(screen.getByRole('button', { name: 'New session' })).toBeDisabled()

  const saved = session('saved', 'Saved session')
  rerender(<WorkspaceHome {...options} offline sessions={[saved]} />)
  expect(screen.getByRole('status')).toHaveTextContent('Showing last known activity')
  expect(section('Waiting for you').getByText('No cached requests')).toBeInTheDocument()
  await user.click(section('Continue working').getByRole('link', { name: /Saved session/ }))
  expect(options.onOpenSession).toHaveBeenCalledWith(saved.id)

  rerender(<WorkspaceHome {...options} />)
  expect(screen.getByRole('heading', { name: 'No sessions yet' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Start a session' }))
  await user.click(screen.getByRole('button', { name: 'Insights' }))
  expect(options.onNewSession).toHaveBeenCalledOnce()
  expect(options.onOpenInsights).toHaveBeenCalledOnce()
})

test('keeps attention rows and focused links stable when only activity times change', () => {
  const first = session('first', 'First request', { pending_input: true, last_activity_at: activity })
  const second = session('second', 'Second request', { pending_input: true })
  const options = props([first, second])
  const { rerender } = render(<WorkspaceHome {...options} />)
  const waiting = section('Waiting for you')
  const initialOrder = waiting.getAllByRole('link')
  initialOrder[0].focus()
  rerender(<WorkspaceHome {...options} sessions={[{ ...second, last_activity_at: activity }, first]} />)
  expect(waiting.getAllByRole('link')).toEqual(initialOrder)
  expect(initialOrder[0]).toHaveFocus()
})

test('bounds continuation and activity previews while showing every waiting session', () => {
  const requests = Array.from({ length: 7 }, (_, index) =>
    session(`request_${index}`, `Request ${index}`, { pending_input: true, last_activity_at: activity }))
  const ongoing = Array.from({ length: 7 }, (_, index) =>
    session(`ongoing_${index}`, `Ongoing ${index}`, { last_activity_at: activity }))
  render(<WorkspaceHome {...props([...requests, ...ongoing])} />)
  expect(section('Waiting for you').getAllByRole('listitem')).toHaveLength(7)
  expect(section('Continue working').getAllByRole('listitem')).toHaveLength(5)
  expect(section('Recent activity').getAllByRole('listitem')).toHaveLength(5)
})
