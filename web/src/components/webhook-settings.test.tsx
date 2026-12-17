import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import WebhookSettings from './webhook-settings'

afterEach(() => vi.unstubAllGlobals())

test('creates, copies and revokes a session webhook', async () => {
  const user = userEvent.setup()
  const url = 'https://hooks.example.org/webhooks/secret'
  let connected = false
  vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit) => {
    expect(path).toBe('/api/sessions/sess_123/channels/webhook')
    if (init.method === 'POST') connected = JSON.parse(String(init.body)).action === 'connect'
    return Response.json({ available: true, state: connected ? 'connected' : 'disconnected', url: connected ? url : undefined })
  }))
  render(<WebhookSettings sessionID="sess_123" />)
  await user.click(await screen.findByText('Create webhook'))
  await user.click(await screen.findByText('Copy URL'))
  expect(await navigator.clipboard.readText()).toBe(url)
  await user.click(screen.getByText('Revoke URL'))
  expect(await screen.findByText('Create webhook')).toBeEnabled()
  expect(screen.queryByText(url)).toBeNull()
})
