import userEvent from '@testing-library/user-event'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import TelegramSettings from './telegram-settings'
import { SessionSettingsPage } from './session-settings-page'
import { sessionRouteFromPathname } from '@/lib/routes'
import type { TelegramStatus } from '@/lib/api'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('Telegram settings change mirroring for the selected session', async () => {
  let mode = 'off'
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/api/sessions/sess_123/channels/telegram')
    if (init.method === 'POST') {
      const data = JSON.parse(String(init.body))
      expect(data.action).toBe('mirror')
      mode = data.name
    }
    return Response.json({ state: 'connected', username: 'test_bot', sender_id: 123, mode })
  })
  vi.stubGlobal('fetch', fetch)
  render(<TelegramSettings sessionID="sess_123" />)
  const select = await screen.findByRole('combobox', { name: /web activity/i })
  expect(select).toHaveValue('off')
  fireEvent.change(select, { target: { value: 'conversation' } })
  await waitFor(() => expect(select).toHaveValue('conversation'))
  const user = userEvent.setup()
  expect(screen.queryByText(/You · Web/)).not.toBeInTheDocument()
  const help = screen.getByRole('button', { name: 'Web activity in Telegram help' })
  await user.click(help)
  expect(screen.getByText(/You · Web/)).toBeVisible()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(help).toHaveFocus()
})

test('setup instructions open without submitting the connection form', async () => {
  const user = userEvent.setup()
  const fetch = vi.fn(async () => Response.json({ state: 'disconnected' }))
  vi.stubGlobal('fetch', fetch)
  render(<TelegramSettings sessionID="sess_123" />)
  await user.type(await screen.findByLabelText('Server bot name'), 'mybot')
  expect(screen.queryByText(/BotFather/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Server bot name help' }))
  expect(screen.getByText(/BotFather/)).toBeVisible()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('pairs a Telegram chat and confirms the matched private user', async () => {
  const user = userEvent.setup()
  const posts: unknown[] = []
  let state: TelegramStatus['state'] = 'disconnected'
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      const data = JSON.parse(String(init.body))
      posts.push(data)
      state = data.action === 'connect' ? 'pairing' : 'connected'
    } else if (state === 'pairing') {
      state = 'matched'
    }
    return Response.json({ state, code: 'synthetic-code', username: 'test_bot', sender_id: 123 })
  }))
  render(<TelegramSettings sessionID="sess_123" />)

  await user.type(await screen.findByLabelText('Server bot name'), 'mybot')
  await user.click(screen.getByRole('button', { name: 'Connect Telegram' }))
  expect(await screen.findByText('Confirm that this user can access session history, tools and permissions.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Confirm chat' }))
  expect(await screen.findByText('connected', { exact: true })).toBeVisible()
  expect(posts).toEqual([{ action: 'connect', name: 'mybot' }, { action: 'confirm' }])
})

test('shows connection health and allows retry, pause and resume while reconnecting', async () => {
  const user = userEvent.setup()
  const now = Math.floor(Date.now() / 1000)
  const posts: string[] = []
  let state: TelegramStatus['state'] = 'reconnecting'
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      expect(new Headers(init.headers).get('X-Threave-Channel')).toBe('settings')
      const { action } = JSON.parse(String(init.body))
      posts.push(action)
      if (action === 'pause') state = 'paused'
      if (action === 'resume') state = 'connected'
    }
    return Response.json({
      state, username: 'test_bot', sender_id: 123, mode: 'replies',
      last_poll: now - 30, last_received: now - 20, last_delivered: now - 10,
      pending: 4, failed: 2, uncertain: 1,
      next_retry: state === 'reconnecting' && !posts.includes('retry') ? now + 60 : undefined,
    })
  })
  vi.stubGlobal('fetch', fetch)
  render(<TelegramSettings sessionID="sess_123" />)

  const health = within(await screen.findByRole('region', { name: 'Connection health' }))
  for (const [label, value] of [
    ['Last poll', new Date((now - 30) * 1000).toLocaleString()],
    ['Last received', new Date((now - 20) * 1000).toLocaleString()],
    ['Last delivered', new Date((now - 10) * 1000).toLocaleString()],
    ['Pending', '4'], ['Failed', '2'], ['Uncertain', '1'],
  ]) {
    expect(health.getByText(label).nextElementSibling).toHaveTextContent(value)
  }
  expect(health.getByText(/Next retry in \d+s/)).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Web activity in Telegram' })).toHaveValue('replies')
  await user.click(screen.getByRole('button', { name: 'Retry now' }))
  await waitFor(() => expect(health.queryByText(/Next retry in/)).not.toBeInTheDocument())
  await user.click(screen.getByRole('button', { name: 'Pause' }))
  await user.click(await screen.findByRole('button', { name: 'Resume' }))
  await screen.findByText('connected', { exact: true })
  expect(posts).toEqual(['retry', 'pause', 'resume'])
})

test('counts down and refreshes connection health while reconnecting', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-09-01T12:00:00Z'))
  const nextRetry = Date.now() / 1000 + 5
  const fetch = vi.fn()
    .mockImplementationOnce(async () => Response.json({ state: 'reconnecting', next_retry: nextRetry }))
    .mockImplementation(async () => Response.json({ state: 'connected' }))
  vi.stubGlobal('fetch', fetch)

  await act(async () => { render(<TelegramSettings sessionID="sess_123" />) })
  expect(screen.getByText('Next retry in 5s')).toBeVisible()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByText('Next retry in 4s')).toBeVisible()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByText('connected', { exact: true })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Retry now' })).not.toBeInTheDocument()
})

test('shows all channels from a legacy Telegram settings link and loads them only on the Channels tab', async () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  const fetch = vi.fn(async (url: string) => Response.json({ state: 'disconnected', available: url.endsWith('/twilio') }))
  vi.stubGlobal('fetch', fetch)
  const props = {
    session: {
      id: 'sess_123', title: 'Session', agent_type: 'fake' as const, status: 'idle' as const,
      workspace_path: '/repo', event_count: 0, tool_count: 0, created_at: '2026-09-01T12:00:00Z',
      updated_at: '2026-09-01T12:00:00Z', completed_at: null, archived_at: null,
    },
    showDebugEvents: false,
    onShowDebugEventsChange: vi.fn(),
    onUpdateTitle: vi.fn(),
    onUpdateWorkspace: vi.fn(),
    onUpdateAgentOptions: vi.fn(),
    onSelectSection: vi.fn(),
    scheduleRefreshKey: 0,
    onOpenFile: vi.fn(),
    mobileSessionOverview: null,
  }
  const { rerender } = render(<SessionSettingsPage {...props} section="settings" />)
  await screen.findByRole('region', { name: 'Session configuration' })
  expect(fetch).not.toHaveBeenCalled()
  const view = sessionRouteFromPathname('/sessions/sess_123/settings/telegram').view
  expect(view).toBe('channels')
  rerender(<SessionSettingsPage {...props} section="channels" />)
  expect(screen.getByRole('tab', { name: 'Channels' })).toHaveAttribute('aria-selected', 'true')
  expect(await screen.findByRole('button', { name: 'Connect Telegram' })).toBeVisible()
  expect(await screen.findByRole('button', { name: 'Connect Twilio SMS' })).toBeVisible()
  expect(fetch).toHaveBeenCalledWith('/api/sessions/sess_123/channels/telegram', expect.anything())
  expect(await screen.findByRole('button', { name: 'Create webhook' })).toBeDisabled()
  expect(fetch).toHaveBeenCalledWith('/api/sessions/sess_123/channels/webhook', expect.anything())
  expect(fetch).toHaveBeenCalledWith('/api/sessions/sess_123/channels/twilio', expect.anything())
})
