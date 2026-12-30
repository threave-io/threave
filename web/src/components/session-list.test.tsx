import type { ComponentProps } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Session } from '@/lib/api'
import { SessionList } from '@/components/session-list'
import { sessionGroupStorageKey } from '@/hooks/use-session-group-preference'

beforeEach(() => window.localStorage.clear())

const sessions: Session[] = [
  {
    id: 'sess_running',
    title: 'Running work',
    agent_type: 'fake',
    status: 'running',
    workspace_path: '/repo',
    event_count: 0,
    tool_count: 0,
    created_at: '2026-06-12T16:00:00Z',
    updated_at: '2026-06-12T16:10:00Z',
    completed_at: null,
    archived_at: null,
  },
  {
    id: 'sess_failed',
    title: 'Documentation pass',
    agent_type: 'codex',
    status: 'failed',
    workspace_path: '/repo',
    event_count: 0,
    tool_count: 0,
    created_at: '2026-06-12T16:00:00Z',
    updated_at: '2026-06-12T16:05:00Z',
    completed_at: '2026-06-12T16:05:00Z',
    archived_at: null,
  },
  {
    id: 'sess_archived',
    title: 'Archived notes',
    agent_type: 'claude',
    status: 'idle',
    workspace_path: '/repo',
    event_count: 2,
    tool_count: 0,
    created_at: '2026-06-12T16:00:00Z',
    updated_at: '2026-06-12T16:03:00Z',
    completed_at: '2026-06-12T16:03:00Z',
    archived_at: '2026-06-12T16:06:00Z',
  },
]

test('session list exposes spotlight search without the old filter controls', async () => {
  const user = userEvent.setup()
  const onSearch = vi.fn()

  render(<SessionListHarness onSearch={onSearch} />)

  expect(screen.queryByRole('textbox', { name: 'Search sessions' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Session filters' })).not.toBeInTheDocument()
  expect(screen.getByText('Running work')).toBeInTheDocument()
  expect(screen.getByText('Documentation pass')).toBeInTheDocument()
  expect(screen.queryByText('Archived notes')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Search' }))
  expect(onSearch).toHaveBeenCalledOnce()
})

test('session list shows shortcuts for the first five sessions', () => {
  const extraSessions = [
    sessionFixture('sess_3', 'Third'),
    sessionFixture('sess_4', 'Fourth'),
    sessionFixture('sess_5', 'Fifth'),
    sessionFixture('sess_6', 'Sixth'),
  ]
  const { container } = render(<SessionListHarness sessions={[...sessions.slice(0, 2), ...extraSessions]} />)
  const modifier = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl '
  const shortcuts = Array.from(container.querySelectorAll('kbd'), (element) => element.textContent)

  expect(shortcuts).toEqual([
    `${modifier}O`,
    `${modifier}S`,
    `${modifier}K`,
    `${modifier}1`,
    `${modifier}2`,
    `${modifier}3`,
    `${modifier}4`,
    `${modifier}5`,
  ])
  const sessionRows = container.querySelectorAll('.session-row')
  expect(sessionRows[4].querySelector('kbd')).toHaveTextContent(`${modifier}5`)
  expect(sessionRows[5].querySelector('kbd')).toBeNull()
})

test('session rows are keyboard selectable', async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()

  render(<SessionListHarness onSelect={onSelect} />)

  screen.getByRole('button', { name: 'Running work' }).focus()
  await user.keyboard('{Enter}')

  expect(onSelect).toHaveBeenCalledWith('sess_running')
})

test('session rows show a named activity indicator', () => {
  render(<SessionListHarness />)

  expect(screen.getByRole('img', { name: 'Session status: running' })).toHaveAttribute('data-state', 'running')
  expect(screen.queryByText('running')).not.toBeInTheDocument()
})

test.each([
  ['codex', 'Codex'],
  ['claude', 'Claude'],
  ['opencode', 'OpenCode'],
  ['pi', 'Pi'],
] as const)('session menu exposes %s and recency on demand', async (agentType, label) => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  const activity = '2026-06-12T16:02:00Z'
  render(<SessionListHarness sessions={[{ ...sessions[0], agent_type: agentType, last_activity_at: activity }]} onSelect={onSelect} />)

  const row = screen.getByRole('button', { name: 'Running work' })
  expect(row).toHaveAccessibleDescription(new RegExp(label))
  expect(screen.queryByText('Last activity')).not.toBeInTheDocument()
  row.focus()
  await user.keyboard('{Shift>}{F10}{/Shift}')

  const menu = await screen.findByRole('menu', { name: 'Session menu' })
  expect(within(menu).getByText(label)).toBeInTheDocument()
  expect(menu.querySelector('time')).toHaveAttribute('datetime', activity)
  expect(onSelect).not.toHaveBeenCalled()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(row).toHaveFocus()
})

test('touch hold exposes muted session details and actions without opening the session', async () => {
  const onSelect = vi.fn()
  const onMuteChange = vi.fn()
  render(<SessionListHarness sessions={[{ ...sessions[0], muted: true }]} onSelect={onSelect} onMuteChange={onMuteChange} />)

  const row = screen.getByRole('button', { name: 'Running work' })
  fireEvent.pointerDown(row, { pointerType: 'touch', clientX: 60, clientY: 25 })
  const unmute = await screen.findByRole('menuitem', { name: 'Unmute session' })
  fireEvent.pointerUp(row, { pointerType: 'touch' })
  expect(screen.getByText('Fake · Muted')).toBeInTheDocument()
  fireEvent.click(unmute)
  expect(onMuteChange).toHaveBeenCalledWith('sess_running', false)
  expect(onSelect).not.toHaveBeenCalled()
})

test('keeps short ticket labels and full titles distinct in a dense tree through live changes', () => {
  const parent = { ...sessions[0], pinned_at: sessions[0].created_at }
  const approval = {
    ...sessionFixture('atl_291', 'ATL-291 · Mobile navigation — Refresh drawer snapshots'),
    parent_session_id: parent.id,
    pending_permission_count: 1,
  }
  const sibling = {
    ...sessionFixture('atl_278', 'ATL-278 · Mobile navigation — Confirm back gesture'),
    parent_session_id: parent.id,
  }
  const { rerender } = render(<SessionListHarness sessions={[parent, approval, sibling]} />)
  const approvalButton = screen.getByRole('button', { name: approval.title })
  const siblingButton = screen.getByRole('button', { name: sibling.title })
  expect(approvalButton).toHaveTextContent('ATL-291Mobile navigation')
  expect(siblingButton).toHaveTextContent('ATL-278Mobile navigation')
  const approvalRow = approvalButton.closest('.session-row')
  expect(approvalButton).toHaveAccessibleDescription(/Waiting for your approval/)
  expect(approvalRow?.querySelector('.session-guide')).toBeInTheDocument()
  siblingButton.focus()

  rerender(<SessionListHarness sessions={[parent, { ...approval, pending_permission_count: 0 }, sibling]} />)
  expect(screen.getByRole('button', { name: approval.title })).toBe(approvalButton)
  expect(approvalRow).not.toHaveAttribute('data-exception')
  expect(siblingButton).toHaveFocus()
  expect(siblingButton).toHaveAttribute('aria-keyshortcuts', expect.stringContaining('+3'))
  const modifier = navigator.platform.toLowerCase().includes('mac') ? 'Meta' : 'Control'
  fireEvent.keyDown(window, { key: modifier })
  expect(screen.getByRole('complementary', { name: 'Sessions' })).toHaveAttribute('data-shortcuts')
  fireEvent.keyUp(window, { key: modifier })
  expect(screen.getByRole('complementary', { name: 'Sessions' })).not.toHaveAttribute('data-shortcuts')

  fireEvent.contextMenu(siblingButton)
  const menu = screen.getByRole('menu', { name: 'Session menu' })
  expect(within(menu).getByText(sibling.title)).toBeInTheDocument()
  expect(menu.querySelector('time')).toHaveAttribute('datetime', sibling.updated_at)
})

test('selected session row still shows the session status indicator', () => {
  render(<SessionListHarness selectedSessionID="sess_running" />)

  expect(screen.getByRole('img', { name: 'Session status: running' })).toHaveAttribute('data-state', 'running')
})

test('session row keeps an error indicator for a transient chat error when it is not selected', () => {
  render(
    <SessionListHarness
      selectedSessionID="sess_failed"
      errorSessionIDs={new Set(['sess_running'])}
    />,
  )

  const status = screen.getByRole('img', { name: 'Session has an error' })
  expect(status).toHaveAttribute('data-state', 'error')
  expect(status).not.toHaveClass('animate-pulse', 'bg-[hsl(var(--success))]')
})

test('session rows show pending input with a named exception', () => {
  render(<SessionListHarness sessions={[{ ...sessions[0], pending_input: true }]} />)

  expect(screen.getByRole('img', { name: 'Session pending user input' })).toHaveAttribute('data-state', 'pending-input')
  expect(screen.getByRole('button', { name: 'Running work' })).toHaveAccessibleDescription(/Waiting for your input · Running/)
})

test('idle session rows show unseen results with a separate unread indicator', () => {
  render(
    <SessionListHarness
      sessions={[{ ...sessions[0], status: 'idle', event_count: 8, last_event_seq: 8 }]}
      lastSeenSeqBySession={{ sess_running: 4 }}
    />,
  )

  expect(screen.getByRole('img', { name: 'Session has unseen results' })).toHaveAttribute('data-state', 'unseen-idle')
  expect(screen.getByRole('img', { name: 'Session has unseen results' })).not.toHaveClass('animate-pulse')
})

test('session list keeps notifications in the header instead of adding a navigation row', async () => {
  const user = userEvent.setup()
  const onOpen = vi.fn()

  render(<SessionListHarness notificationAction={<button onClick={onOpen}>Notifications</button>} />)

  expect(screen.queryByRole('button', { name: 'Dismiss all notifications' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Notifications' }))
  expect(onOpen).toHaveBeenCalledOnce()
})

test('session list exposes the app menu action', async () => {
  const user = userEvent.setup()
  const onOpen = vi.fn()

  render(<SessionListHarness appMenuAction={<button onClick={onOpen}>App menu</button>} />)

  await user.click(screen.getByRole('button', { name: 'App menu' }))

  expect(onOpen).toHaveBeenCalledOnce()
})

test('full session list uses the app icon instead of the text header', () => {
  render(<SessionListHarness />)

  expect(screen.getByRole('img', { name: 'Threave' })).toHaveAttribute('src', '/icon.svg')
  expect(screen.queryByText('Threave')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Sessions' })).toBeInTheDocument()
})

test('embedded session list hides desktop header controls', () => {
  render(<SessionListHarness variant="embedded" />)

  expect(screen.getByRole('heading', { name: 'Sessions' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Theme: System' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Create session' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument()
})

test('pinned sessions use only a persistent highlighted pin treatment', () => {
  const pinned = { ...sessions[1], pinned_at: '2026-06-12T16:20:00Z' }
  const { container } = render(
    <SessionListHarness sessions={[pinned, sessions[0]]} onPinChange={() => undefined} />,
  )

  expect(container.querySelectorAll('.session-row')[0]).toHaveAttribute('data-session-id', pinned.id)
  expect(container.querySelector(`[data-session-id="${pinned.id}"]`)).toHaveAttribute('data-pinned', 'true')
  expect(screen.getByRole('button', { name: 'Unpin session' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByText('Pinned')).not.toBeInTheDocument()
  expect(screen.queryByText('Recent')).not.toBeInTheDocument()
})

test('right-side pin action pins and unpins without selecting the session', async () => {
  const user = userEvent.setup()
  const onPinChange = vi.fn()
  const onSelect = vi.fn()
  const pinned = { ...sessions[1], pinned_at: '2026-06-12T16:20:00Z' }

  const { rerender } = render(
    <SessionListHarness sessions={[sessions[0]]} onPinChange={onPinChange} onSelect={onSelect} />,
  )
  await user.click(screen.getByRole('button', { name: 'Pin session' }))
  expect(onPinChange).toHaveBeenCalledWith('sess_running', true)
  expect(onSelect).not.toHaveBeenCalled()

  rerender(<SessionListHarness sessions={[pinned]} onPinChange={onPinChange} onSelect={onSelect} />)
  await user.click(screen.getByRole('button', { name: 'Unpin session' }))
  expect(onPinChange).toHaveBeenCalledWith('sess_failed', false)
})

test('session context menu requests child creation for the clicked row', async () => {
  const user = userEvent.setup()
  const onCreateChild = vi.fn()
  const onSelect = vi.fn()

  const { container } = render(
    <SessionListHarness onCreateChild={onCreateChild} onSelect={onSelect} />,
  )
  const row = container.querySelector('[data-session-id="sess_failed"]')
  expect(row).not.toBeNull()
  fireEvent.contextMenu(row!, { clientX: 24, clientY: 32 })

  await user.click(await screen.findByRole('menuitem', { name: 'New child session' }))

  expect(onCreateChild).toHaveBeenCalledWith('sess_failed')
  expect(onSelect).not.toHaveBeenCalled()
})

test('session context menu requests moving the clicked row', async () => {
  const user = userEvent.setup()
  const onMove = vi.fn()
  const onSelect = vi.fn()
  const { container } = render(<SessionListHarness onMove={onMove} onSelect={onSelect} />)
  const row = container.querySelector('[data-session-id="sess_failed"]')
  expect(row).not.toBeNull()
  fireEvent.contextMenu(row!, { clientX: 24, clientY: 32 })

  await user.click(await screen.findByRole('menuitem', { name: 'Move under parent…' }))

  expect(onMove).toHaveBeenCalledWith('sess_failed')
  expect(onSelect).not.toHaveBeenCalled()
})

test('session context menu targets archive and disables invalid child actions', async () => {
  const onArchive = vi.fn()
  const { container, unmount } = render(
    <SessionListHarness sessions={[sessions[0]]} onArchive={onArchive} onCreateChild={() => undefined} />,
  )
  const row = container.querySelector('[data-session-id="sess_running"]')
  fireEvent.contextMenu(row!, { clientX: 24, clientY: 32 })

  expect(await screen.findByRole('menuitem', { name: 'Archive session…' })).toHaveAttribute('aria-disabled', 'true')
  unmount()

  const { container: archivedContainer } = render(
    <SessionListHarness sessions={[sessions[2]]} onArchive={onArchive} onCreateChild={() => undefined} />,
  )
  expect(screen.queryByText(/^Archived$/)).not.toBeInTheDocument()
  fireEvent.contextMenu(archivedContainer.querySelector('[data-session-id="sess_archived"]')!, { clientX: 48, clientY: 48 })

  expect(await screen.findByRole('menuitem', { name: 'New child session' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByRole('menuitem', { name: 'Restore session' })).toBeInTheDocument()
})

test('unpinned sessions expose a separate toggle button', () => {
  render(<SessionListHarness sessions={[sessions[0]]} onPinChange={() => undefined} />)
  const pin = screen.getByRole('button', { name: 'Pin session' })
  expect(pin).toHaveAttribute('aria-pressed', 'false')
  expect(pin.parentElement).toHaveClass('session-row')
})

test('modifier reveal clears when the key, window or document loses focus', () => {
  const { container } = render(<SessionListHarness />)
  const sidebar = container.querySelector('aside')
  const key = navigator.platform.toLowerCase().includes('mac') ? 'Meta' : 'Control'
  for (const clear of [
    () => fireEvent.keyUp(window, { key }),
    () => fireEvent.blur(window),
    () => fireEvent(document, new Event('visibilitychange')),
  ]) {
    fireEvent.keyDown(window, { key })
    expect(sidebar).toHaveAttribute('data-shortcuts', 'true')
    clear()
    expect(sidebar).not.toHaveAttribute('data-shortcuts')
  }
})

test('collapse all includes nested groups and keeps shortcuts tied to the original session order', async () => {
  const user = userEvent.setup()
  const { container } = render(<SessionListHarness sessions={[
    { ...sessionFixture('child', 'Child'), parent_session_id: 'root' },
    sessionFixture('root', 'Root'),
    { ...sessionFixture('leaf', 'Leaf'), parent_session_id: 'child' },
  ]} />)
  await user.click(screen.getByRole('button', { name: 'Collapse all sessions' }))
  expect(container.querySelector('.session-row kbd')).toHaveTextContent(/2$/)
  await user.click(screen.getByRole('button', { name: 'Expand Root' }))
  expect(screen.getByRole('button', { name: 'Expand Child' })).toHaveAttribute('aria-expanded', 'false')
})

test('session list has no drag handle or drop target', () => {
  render(<SessionListHarness onPinChange={() => undefined} />)

  expect(screen.queryByRole('button', { name: 'Drag to pin' })).not.toBeInTheDocument()
  expect(screen.queryByTestId('session-pin-drop-target')).not.toBeInTheDocument()
})

test('session list renders expandable lineage without descendant count badges', async () => {
  const user = userEvent.setup()
  const parent = { ...sessions[1], id: 'sess_parent', title: 'Parent', child_count: 2 }
  const child = { ...sessions[0], id: 'sess_child', title: 'Child', parent_session_id: parent.id, lineage_depth: 1 }
  const grandchild = { ...sessions[0], id: 'sess_grandchild', title: 'Grandchild', parent_session_id: child.id, lineage_depth: 2, status: 'idle' as const, pending_input: true }
  const { container } = render(<SessionListHarness sessions={[grandchild, child, parent]} />)

  expect(Array.from(container.querySelectorAll('.session-row'), (row) => row.getAttribute('data-session-id'))).toEqual([
    'sess_parent', 'sess_child', 'sess_grandchild',
  ])
  const parentRow = container.querySelector('[data-session-id="sess_parent"]')
  const childRow = container.querySelector('[data-session-id="sess_child"]')
  expect(childRow).toHaveAttribute('data-lineage-depth', '1')
  expect(childRow?.querySelector('.lucide-git-branch')).not.toBeInTheDocument()
  expect(screen.queryByText(/active$/)).not.toBeInTheDocument()
  expect(screen.queryByText(/waiting$/)).not.toBeInTheDocument()
  const toggle = parentRow?.querySelector('[aria-label="Collapse Parent"]')
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(childRow?.querySelector('.session-guide')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Collapse Parent' }))
  expect(screen.queryByRole('button', { name: 'Child' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Expand Parent' }))
  expect(screen.getByRole('button', { name: 'Child' })).toBeInTheDocument()
})

test('session list hides stale child controls when no visible children remain', () => {
  const parent = { ...sessions[1], id: 'sess_parent', title: 'Parent', child_count: 1 }
  render(<SessionListHarness sessions={[parent]} />)

  expect(screen.queryByRole('button', { name: 'Collapse Parent' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Expand Parent' })).not.toBeInTheDocument()
})

test('session groups remember collapse and expansion across remounts, including nested groups', async () => {
  const user = userEvent.setup()
  const parent = sessionFixture('sess_parent', 'Parent')
  const child = { ...sessionFixture('sess_child', 'Child'), parent_session_id: parent.id }
  const grandchild = { ...sessionFixture('sess_grandchild', 'Grandchild'), parent_session_id: child.id }
  const groupSessions = [parent, child, grandchild]
  const first = render(<SessionListHarness sessions={groupSessions} />)

  await user.click(screen.getByRole('button', { name: 'Collapse Child' }))
  await user.click(screen.getByRole('button', { name: 'Collapse Parent' }))
  first.unmount()

  const second = render(<SessionListHarness sessions={[]} />)
  second.rerender(<SessionListHarness sessions={groupSessions} />)
  expect(screen.queryByRole('button', { name: 'Child' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Expand Parent' }))
  expect(screen.getByRole('button', { name: 'Child' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Grandchild' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Expand Child' }))
  second.unmount()

  render(<SessionListHarness sessions={groupSessions} />)
  expect(screen.getByRole('button', { name: 'Grandchild' })).toBeInTheDocument()
})

test('desktop and mobile lists share group preferences', async () => {
  const user = userEvent.setup()
  const parent = sessionFixture('sess_parent', 'Parent')
  const child = { ...sessionFixture('sess_child', 'Child'), parent_session_id: parent.id }
  const desktop = render(<SessionListHarness sessions={[parent, child]} />)
  const mobile = render(<SessionListHarness sessions={[parent, child]} variant="embedded" />)

  await user.click(within(desktop.container).getByRole('button', { name: 'Collapse Parent' }))
  expect(within(mobile.container).queryByRole('button', { name: 'Child' })).not.toBeInTheDocument()
  await user.click(within(mobile.container).getByRole('button', { name: 'Expand Parent' }))
  expect(within(desktop.container).getByRole('button', { name: 'Child' })).toBeInTheDocument()
})

test.each(['invalid JSON', '{"unexpected":true}', '[null,42]'])('invalid group preferences keep the list usable: %s', (stored) => {
  window.localStorage.setItem(sessionGroupStorageKey, stored)
  const parent = sessionFixture('sess_parent', 'Parent')
  const child = { ...sessionFixture('sess_child', 'Child'), parent_session_id: parent.id }
  render(<SessionListHarness sessions={[parent, child]} />)

  expect(screen.getByRole('button', { name: 'Child' })).toBeInTheDocument()
})

test('session groups still toggle when browser storage rejects writes', async () => {
  const user = userEvent.setup()
  const parent = sessionFixture('sess_parent', 'Parent')
  const child = { ...sessionFixture('sess_child', 'Child'), parent_session_id: parent.id }
  render(<SessionListHarness sessions={[parent, child]} />)
  const write = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage is full', 'QuotaExceededError')
  })

  try {
    await user.click(screen.getByRole('button', { name: 'Collapse Parent' }))
    expect(screen.queryByRole('button', { name: 'Child' })).not.toBeInTheDocument()
  } finally {
    write.mockRestore()
    await user.click(screen.getByRole('button', { name: 'Expand Parent' }))
  }
  expect(screen.getByRole('button', { name: 'Child' })).toBeInTheDocument()
})

function baseProps() {
  return {
    sessions: sessions.filter((session) => !session.archived_at),
    selectedSessionID: null,
    lastSeenSeqBySession: {},
    onSelect: () => undefined,
    onSearch: () => undefined,
    onCreate: () => undefined,
  }
}

function SessionListHarness(props: Partial<ComponentProps<typeof SessionList>>) {
  return <SessionList {...baseProps()} {...props} />
}

function sessionFixture(id: string, title: string): Session {
  return {
    ...sessions[0],
    id,
    title,
  }
}

test.each([true, false])('session menu toggles mute when muted is %s', async (muted) => {
  const onMuteChange = vi.fn()
  render(<SessionListHarness sessions={[{ ...sessions[0], muted }]} onMuteChange={onMuteChange} />)
  expect(!!screen.queryByTitle('Session muted')).toBe(muted)
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Running work' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: muted ? 'Unmute session' : 'Mute session' }))
  expect(onMuteChange).toHaveBeenCalledWith('sess_running', !muted)
})

test('collapsed groups retain unseen results across expansion until read', async () => {
  const user = userEvent.setup()
  const parent = sessionFixture('parent', 'Parent')
  const child = { ...sessionFixture('child', 'Child'), parent_session_id: parent.id }
  const finished = { ...child, status: 'idle' as const, last_event_seq: 9 }
  const { rerender } = render(<SessionListHarness sessions={[parent, child]} />)
  const toggle = screen.getByRole('button', { name: 'Collapse Parent' })
  await user.click(toggle)
  expect(toggle).toHaveAccessibleDescription('1 child running')
  rerender(<SessionListHarness sessions={[parent, finished]} />)
  expect(toggle.closest('.session-row')?.querySelector('.session-status .session-child-status')).toHaveAttribute('data-state', 'unseen')
  await user.click(toggle)
  expect(toggle.closest('.session-row')?.querySelector('.session-status .session-child-status')).toHaveAttribute('data-state', 'unseen')
  await user.click(toggle)
  expect(toggle).toHaveAccessibleDescription('1 child unread')
  rerender(<SessionListHarness sessions={[parent, finished]} lastSeenSeqBySession={{ child: 9 }} />)
  expect(toggle.closest('.session-row')?.querySelector('.session-status .session-child-status')).toBeNull()
  expect(toggle).not.toHaveAttribute('title')
})

test('descendants prioritize requests, errors, unseen results and running work', () => {
  window.localStorage.setItem(sessionGroupStorageKey, JSON.stringify(['root', 'child']))
  const root = sessionFixture('root', 'Root')
  const child = { ...sessionFixture('child', 'Child'), parent_session_id: root.id, muted: true }
  const running = { ...sessionFixture('running', 'Running'), parent_session_id: child.id }
  const finished = { ...running, id: 'done', status: 'idle' as const, event_count: 4 }
  const waiting = { ...running, id: 'waiting', pending_permission_count: 1 }
  const failed = { ...running, id: 'failed', status: 'failed' as const }
  const group = [root, child, running, finished]
  const { rerender } = render(<SessionListHarness sessions={[...group, waiting, failed]} />)
  const toggle = screen.getByRole('button', { name: 'Expand Root' })
  const indicator = () => toggle.closest('.session-row')?.querySelector('.session-status .session-child-status')
  expect(indicator()).toHaveAttribute('data-state', 'waiting')
  expect(toggle).toHaveAccessibleDescription('1 child awaiting approval · 1 child with errors · 1 child unread · 2 children running')
  rerender(<SessionListHarness sessions={[...group, failed]} />)
  expect(indicator()).toHaveAttribute('data-state', 'error')
  rerender(<SessionListHarness sessions={[...group, waiting]} />)
  expect(indicator()).toHaveAttribute('data-state', 'waiting')
  rerender(<SessionListHarness sessions={group} />)
  expect(indicator()).toHaveAttribute('data-state', 'unseen')
  rerender(<SessionListHarness sessions={[root, child, running]} errorSessionIDs={new Set(['running'])} />)
  expect(indicator()).toHaveAttribute('data-state', 'error')
  rerender(<SessionListHarness sessions={[root, child]} />)
  expect(indicator()).toBeNull()
})

test('compact issue names preserve the entire accessible source and stay on one line', () => {
  const title = 'ABC-183 · Account settings — Replace button'
  const item = { ...sessions[0], title, pending_permission_count: 1 }
  const view = render(<SessionListHarness sessions={[item, sessions[1]]} />)
  const row = screen.getByRole('button', { name: title })
  expect(within(row).getByText('ABC-183')).toBeInTheDocument()
  expect(within(row).getByText('Account settings')).toBeInTheDocument()
  expect(row).toHaveAccessibleDescription(/Waiting for your approval/)
  expect(screen.queryByText('Run failed')).toBeNull()
  view.rerender(<SessionListHarness sessions={[{ ...item, muted: true }, { ...sessions[1], status: 'idle' }]} />)
  expect(screen.queryByText('Needs approval')).toBeNull()
  expect(view.container.querySelectorAll('.session-exception')).toHaveLength(0)
})

test('both request types outrank errors while the disclosure includes suppressed activity', async () => {
  const parent = { ...sessions[0], pending_input: true, pending_permission_count: 1 }
  const child = { ...sessions[1], parent_session_id: parent.id, last_outcome_seq: 12 }
  const errors = new Set([parent.id])
  const view = render(<SessionListHarness sessions={[parent, child]} errorSessionIDs={errors} />)
  const row = screen.getByRole('button', { name: parent.title })
  const inner = () => row.querySelector('.session-status')
  const outer = () => row.querySelector('.session-child-status')
  expect(inner()).toHaveAttribute('data-state', 'pending-permission')
  expect(outer()).toHaveAttribute('data-state', 'error')
  expect(row).toHaveAccessibleDescription(/approval · Waiting for your input · Unresolved error · Running · 1 child with errors · 1 child unread/)
  row.focus()
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Waiting for your input')
  view.rerender(<SessionListHarness sessions={[parent, { ...child, read_seq: 12 }]} />)
  expect(outer()).toBeNull()
  expect(screen.getByRole('button', { name: child.title }).querySelector('.session-status')).toHaveAttribute('data-state', 'idle')
  view.rerender(<SessionListHarness sessions={[parent, { ...child, read_seq: 12, last_outcome_seq: 13 }]} />)
  expect(outer()).toHaveAttribute('data-state', 'error')
})

test('ignores archived and muted descendants and preserves live errors on read sessions', () => {
  const parent = { ...sessions[1], last_outcome_seq: 5 }
  const child = { ...sessions[0], parent_session_id: parent.id, pending_input: true }
  render(<SessionListHarness sessions={[parent, { ...child, muted: true }, { ...child, id: 'old', archived_at: child.created_at }]}
    lastSeenSeqBySession={{ [parent.id]: 5 }} errorSessionIDs={new Set([parent.id])} />)
  const row = screen.getByRole('button', { name: parent.title })
  expect(row.querySelector('.session-status')).toHaveAttribute('data-state', 'error')
  expect(row.querySelector('.session-child-status')).toBeNull()
})
