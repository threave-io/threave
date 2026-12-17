import userEvent from '@testing-library/user-event'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import TwilioSettings from './twilio-settings'
import ChannelsSettings from './channels-settings'
import type { TwilioStatus } from '@/lib/api'

const disconnected: TwilioStatus = {
  state: 'disconnected', available: true, conversations: 0, pending: 0, failed: 0, uncertain: 0,
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('explains trusted SMS setup when the webhook listener is unavailable', async () => {
  const user = userEvent.setup()
  const fetch = vi.fn(async () => Response.json({ ...disconnected, available: false }))
  vi.stubGlobal('fetch', fetch)
  render(<TwilioSettings sessionID="sess_123" />)

  expect(await screen.findByText('SMS webhook listener unavailable')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Connect Twilio SMS' })).toBeDisabled()
  expect(screen.getByLabelText('Server config name', { exact: true })).toBeDisabled()
  expect(screen.getByText(/workspace access and agent permissions.*SMS charges may apply/)).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Server config name help' }))
  expect(screen.getByText(/Twilio Conversations \(classic\)/)).toBeVisible()
  expect(screen.getByText('~/.config/threave/twilio/my-sms.json')).toBeVisible()
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'SMS webhook listener help' }))
  expect(screen.getByText('THREAVE_TWILIO_PORT')).toBeVisible()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('connects a Twilio alias and reports SMS health with pause, resume and disconnect controls', async () => {
  const user = userEvent.setup()
  const posts: { action: string; name?: string }[] = []
  let status = disconnected
  const now = 1797350400
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/api/sessions/sess_%2Fencoded/channels/twilio')
    if (init.method === 'POST') {
      expect(new Headers(init.headers).get('X-Threave-Channel')).toBe('settings')
      expect(new Headers(init.headers).get('Content-Type')).toBe('application/json')
      const data = JSON.parse(String(init.body))
      posts.push(data)
      if (data.action === 'connect') status = {
        ...status, state: 'connected', name: data.name, conversations: 2, pending: 4,
        groups: true, failed: 1, uncertain: 3, last_received: now - 30, last_sent: now,
      }
      if (data.action === 'pause') status = { ...status, state: 'paused' }
      if (data.action === 'resume') status = { ...status, state: 'connected' }
      if (data.action === 'disconnect') status = disconnected
    }
    return Response.json(status)
  })
  vi.stubGlobal('fetch', fetch)
  render(<TwilioSettings sessionID="sess_/encoded" />)

  const name = await screen.findByLabelText('Server config name', { exact: true })
  await user.type(name, '../unsafe')
  expect(screen.getByRole('button', { name: 'Connect Twilio SMS' })).toBeDisabled()
  await user.clear(name)
  await user.type(name, ' my-sms ')
  await user.click(screen.getByRole('button', { name: 'Connect Twilio SMS' }))

  expect(await screen.findByText('my-sms')).toBeVisible()
  expect(screen.getByText('Open to all groups.')).toBeVisible()
  const health = within(screen.getByRole('region', { name: 'Connection health' }))
  for (const [label, value] of [
    ['Conversations', '2'], ['Last received', new Date((now - 30) * 1000).toLocaleString()],
    ['Last sent', new Date(now * 1000).toLocaleString()], ['Pending', '4'], ['Failed', '1'], ['Uncertain', '3'],
  ]) {
    expect(health.getByText(label).nextElementSibling).toHaveTextContent(value)
  }

  await user.click(screen.getByRole('button', { name: 'Pause' }))
  await user.click(await screen.findByRole('button', { name: 'Resume' }))
  await user.click(await screen.findByRole('button', { name: 'Disconnect' }))
  expect(posts).toEqual([{ action: 'connect', name: 'my-sms' }, { action: 'pause' }, { action: 'resume' }])
  await user.click(screen.getByRole('button', { name: 'Keep connection' }))
  expect(screen.queryByRole('button', { name: 'Confirm disconnect' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Disconnect' }))
  await user.click(screen.getByRole('button', { name: 'Confirm disconnect' }))
  expect(await screen.findByRole('button', { name: 'Connect Twilio SMS' })).toBeVisible()
  expect(posts.at(-1)).toEqual({ action: 'disconnect' })
})

test('Twilio load and action errors leave Telegram controls available', async () => {
  const user = userEvent.setup()
  let ready = false
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/telegram')) return Response.json({ state: 'connected', username: 'synthetic_bot' })
    if (!ready) return Response.json({ error: 'Channel unavailable.' }, { status: 503 })
    if (init.method === 'POST') return Response.json({ error: 'Check the server config.' }, { status: 400 })
    return Response.json(disconnected)
  })
  vi.stubGlobal('fetch', fetch)
  render(<ChannelsSettings sessionID="sess_123" />)

  const twilio = within(screen.getByRole('region', { name: 'Twilio SMS' }))
  const telegram = within(screen.getByRole('region', { name: 'Telegram' }))
  expect(await twilio.findByRole('alert')).toHaveTextContent('Could not load Twilio SMS settings. Channel unavailable.')
  expect(telegram.getByRole('combobox', { name: 'Web activity in Telegram' })).toBeEnabled()
  ready = true
  await user.click(twilio.getByRole('button', { name: 'Refresh Twilio SMS status' }))
  await user.type(await twilio.findByLabelText('Server config name'), 'my-sms')
  await user.click(twilio.getByRole('button', { name: 'Connect Twilio SMS' }))
  await waitFor(() => expect(twilio.getByRole('alert')).toHaveTextContent('Could not update Twilio SMS settings. Check the server config.'))
  expect(telegram.queryByRole('alert')).not.toBeInTheDocument()
})

test('refreshes connected Twilio health and stops polling when paused or unmounted', async () => {
  vi.useFakeTimers()
  let state: TwilioStatus['state'] = 'connected'
  const fetch = vi.fn(async () => Response.json({ ...disconnected, state, pending: 5 }))
  vi.stubGlobal('fetch', fetch)
  const view = await act(async () => render(<TwilioSettings sessionID="sess_123" />))
  expect(screen.getByText('connected', { exact: true })).toBeVisible()
  expect(fetch).toHaveBeenCalledTimes(1)

  state = 'paused'
  await act(() => vi.advanceTimersByTimeAsync(10000))
  expect(screen.getByText('paused', { exact: true })).toBeVisible()
  await act(() => vi.advanceTimersByTimeAsync(20000))
  expect(fetch).toHaveBeenCalledTimes(2)

  state = 'connected'
  await act(async () => { screen.getByRole('button', { name: 'Refresh Twilio SMS status' }).click() })
  expect(screen.getByText('connected', { exact: true })).toBeVisible()
  view.unmount()
  await act(() => vi.advanceTimersByTimeAsync(20000))
  expect(fetch).toHaveBeenCalledTimes(3)
})
