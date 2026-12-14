import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import TelegramSettings from './telegram-settings'
import { sessionPath, sessionRouteFromPathname } from '@/lib/routes'

afterEach(() => vi.unstubAllGlobals())

test('Telegram settings change mirroring for the selected session', async () => {
  const path = sessionPath('sess_123', 'telegram')
  expect(path).toBe('/sessions/sess_123/settings/telegram')
  expect(sessionRouteFromPathname(path).view).toBe('telegram')
  let mode = 'off'
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/api/sessions/sess_123/telegram')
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
