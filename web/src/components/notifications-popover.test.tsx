import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Session } from '@/lib/api'
import { inboxProjection } from '@/lib/inbox'
import { NotificationsPopover } from '@/components/notifications-popover'

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => undefined
  Element.prototype.releasePointerCapture = () => undefined
  Element.prototype.scrollIntoView = () => undefined
})

test('shows unread outcomes on the Inbox and opens the selected session', async () => {
  const user = userEvent.setup()
  const onSelectSession = vi.fn()

  renderNotifications({ onSelectSession })

  await user.click(screen.getByRole('button', { name: 'Inbox, 2 unread outcomes' }))

  expect(screen.getByRole('group', { name: 'Unread outcomes' })).toBeInTheDocument()
  expect(screen.getByText('First finished run')).toBeInTheDocument()
  expect(screen.getByText('Second finished run')).toBeInTheDocument()

  await user.click(screen.getByRole('menuitem', { name: /Second finished run/ }))
  expect(onSelectSession).toHaveBeenCalledWith('sess-2')
})

test('shows requests before outcomes and opens the request session with the keyboard', async () => {
  const user = userEvent.setup()
  const onSelectSession = vi.fn()
  const onDismissAll = vi.fn()
  renderNotifications({ requests: projection.requests, onSelectSession, onDismissAll })

  await user.tab()
  expect(screen.getByRole('button', { name: 'Inbox, 1 session waiting for you, 2 unread outcomes' })).toHaveFocus()
  await user.keyboard('{ArrowDown}')
  const request = screen.getByRole('menuitem', { name: 'Mobile navigation · Needs approval · Needs input' })
  expect(screen.getAllByRole('menuitem')[0]).toBe(request)
  expect(request).toHaveFocus()
  expect(screen.queryByRole('menuitem', { name: /^Approve/ })).toBeNull()

  await user.keyboard('{Enter}')
  expect(onSelectSession).toHaveBeenCalledWith('request')
  expect(onDismissAll).not.toHaveBeenCalled()
})

test('dismisses only the shown outcomes and leaves the request available', async () => {
  const user = userEvent.setup()
  const onDismissAll = vi.fn()
  renderNotifications({ requests: projection.requests, onDismissAll })

  await user.click(screen.getByRole('button', { name: /Inbox,/ }))
  await user.click(screen.getByRole('menuitem', { name: 'Dismiss unread outcomes' }))

  expect(onDismissAll).toHaveBeenCalledExactlyOnceWith(notifications)
  await user.click(screen.getByRole('button', { name: /Inbox,/ }))
  expect(screen.getByRole('group', { name: 'Waiting for you' })).toHaveTextContent('Mobile navigation')
})

test('labels cached data offline and disables dismissal while preserving session navigation', async () => {
  const user = userEvent.setup()
  const onSelectSession = vi.fn()
  renderNotifications({ requests: projection.requests, offline: true, onSelectSession })

  await user.click(screen.getByRole('button', { name: /Inbox,/ }))
  expect(screen.getByRole('status')).toHaveTextContent('Showing last known activity')
  expect(screen.getByRole('menuitem', { name: 'Dismiss unread outcomes' })).toHaveAttribute('aria-disabled', 'true')
  await user.click(screen.getByRole('menuitem', { name: /Mobile navigation/ }))
  expect(onSelectSession).toHaveBeenCalledWith('request')
})

test('shows a neutral fallback and renders invalid or missing time without throwing', async () => {
  const user = userEvent.setup()
  renderNotifications({
    notifications: [
      { ...notifications[0], title: '  ', completed_at: null, updated_at: '' },
      { ...notifications[1], status: 'failed', completed_at: 'invalid' },
    ],
    requests: projection.requests,
  })

  await user.click(screen.getByRole('button', { name: /Inbox,/ }))
  expect(screen.getByRole('menuitem', { name: 'Untitled session · Session idle' }))
    .toHaveAccessibleDescription('Codex · Session updated time unavailable')
  expect(screen.getByRole('menuitem', { name: 'Second finished run · Run failed' }))
    .toHaveAccessibleDescription('Codex · Completion time unavailable')
  expect(screen.getByRole('menuitem', { name: /Mobile navigation/ }))
    .toHaveAccessibleDescription('Codex · Last activity time unavailable')
})

test('handles an empty Inbox with the controlled menu API', async () => {
  const user = userEvent.setup()
  const onOpenChange = vi.fn()
  renderNotifications({ notifications: [], open: true, onOpenChange })

  expect(screen.getByRole('menu', { name: 'Inbox' })).toBeInTheDocument()
  expect(screen.getByText('No pending requests')).toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Unread outcomes' })).toHaveTextContent('No unread outcomes')
  expect(screen.queryByRole('menuitem', { name: 'Dismiss unread outcomes' })).toBeNull()
  await user.keyboard('{Escape}')
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('an open Inbox replaces a resolved request with the latest unread outcome', () => {
  const { session } = projection.requests[0]
  const resolved = { ...session, pending_permission_count: 0, pending_input: false, last_event_seq: 5 }
  const next = inboxProjection([resolved, resolved], { [session.id]: 4 })
  const view = renderNotifications({ notifications: [], requests: projection.requests, open: true })
  expect(screen.getByRole('menu', { name: 'Inbox, 1 session waiting for you' })).toBeInTheDocument()

  view.rerender(notificationMenu({ notifications: next.outcomes, requests: next.requests, open: true }))

  expect(screen.getByRole('menu', { name: 'Inbox, 1 unread outcome' })).toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Waiting for you' })).toHaveTextContent('No pending requests')
  expect(screen.getAllByRole('menuitem', { name: /Mobile navigation/ })).toHaveLength(1)
})

test('keeps browser and sound settings with the notification list', async () => {
  const user = userEvent.setup()
  const onEnable = vi.fn()
  const onSoundEnabledChange = vi.fn()

  renderNotifications({ onEnable, onSoundEnabledChange })

  await user.click(screen.getByRole('button', { name: 'Inbox, 2 unread outcomes' }))
  await user.click(screen.getByRole('menuitemcheckbox', { name: /Browser alerts/ }))
  await user.click(screen.getByRole('menuitemcheckbox', { name: /Sound/ }))

  expect(onEnable).toHaveBeenCalledOnce()
  expect(onSoundEnabledChange).toHaveBeenCalledWith(false)
})

function renderNotifications(overrides: Partial<Parameters<typeof NotificationsPopover>[0]> = {}) {
  return render(notificationMenu(overrides))
}

function notificationMenu(overrides: Partial<Parameters<typeof NotificationsPopover>[0]>) {
  return (
    <NotificationsPopover
      notifications={notifications}
      supported
      status="default"
      error=""
      soundEnabled
      dismissing={false}
      onSelectSession={() => undefined}
      onDismissAll={() => undefined}
      onEnable={() => undefined}
      onDisable={() => undefined}
      onSoundEnabledChange={() => undefined}
      {...overrides}
    />
  )
}

const notifications: Session[] = [
  session('sess-1', 'First finished run', '2026-09-03T15:00:00Z'),
  session('sess-2', 'Second finished run', '2026-09-03T14:00:00Z'),
]

const projection = inboxProjection([
  ...notifications,
  {
    ...session('request', 'Mobile navigation', '2026-09-03T14:30:00Z'),
    pending_permission_count: 1,
    pending_input: true,
  },
], {})

function session(id: string, title: string, updatedAt: string): Session {
  return {
    id,
    title,
    agent_type: 'codex',
    status: 'idle',
    workspace_path: '/repo',
    event_count: 4,
    last_event_seq: 4,
    tool_count: 1,
    created_at: updatedAt,
    updated_at: updatedAt,
    completed_at: updatedAt,
    archived_at: null,
  }
}
