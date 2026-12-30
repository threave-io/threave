import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HostConsole } from '@/components/host-console'
import { killConsole, type Session } from '@/lib/api'

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
  },
}))

const setTheme = vi.hoisted(() => vi.fn())

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options = { set theme(value: unknown) { setTheme(value) } }
    cols = 80
    rows = 24

    loadAddon() {}
    open() {}
    write() {}
    dispose() {}
    onData() {
      return { dispose() {} }
    }
  },
}))

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    consoleWebSocketURL: () => 'ws://localhost/api/sessions/sess_1/console/ws',
    getConsoleStatus: vi.fn(async () => ({ running: true, workspace_path: '/repo' })),
    killConsole: vi.fn(async () => undefined),
  }
})

class FakeWebSocket {
  static OPEN = 1
  readyState = FakeWebSocket.OPEN
  private listeners = new Map<string, Set<(event: Event) => void>>()

  constructor() {
    setTimeout(() => this.dispatch('open', new Event('open')), 0)
  }

  addEventListener(type: string, listener: (event: Event) => void) {
    const listeners = this.listeners.get(type) ?? new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.get(type)?.delete(listener)
  }

  send() {}
  close() {}

  private dispatch(type: string, event: Event) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }
}

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

const baseSession: Session = {
  id: 'sess_1',
  title: 'Inspect repo',
  agent_type: 'fake',
  status: 'idle',
  workspace_path: '/repo',
  event_count: 0,
  tool_count: 0,
  created_at: '2026-06-12T16:00:00Z',
  updated_at: '2026-06-12T16:00:00Z',
  completed_at: null,
  archived_at: null,
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

test('recolors the terminal when switching between dark palettes', () => {
  const { rerender } = render(<HostConsole session={baseSession} resolvedTheme="dark" palette="midnight" />)
  expect(setTheme).toHaveBeenLastCalledWith(expect.objectContaining({ background: '#1d1f23', cursor: '#65cdb2' }))
  rerender(<HostConsole session={baseSession} resolvedTheme="dark" palette="forest" />)
  expect(setTheme).toHaveBeenLastCalledWith(expect.objectContaining({ background: '#070b12' }))
})

test('mobile console body reserves room for the floating header', () => {
  render(
    <HostConsole
      session={baseSession}
      resolvedTheme="dark"
      mobileLeadingAction={<button type="button">Open sessions</button>}
    />,
  )

  expect(screen.getByRole('button', { name: 'Open sessions' }).closest('.mobile-floating-header-shell')).toBeTruthy()
  expect(screen.getByTestId('host-console-frame')).toHaveClass('host-console-frame')
})

test('console shows loading while a routed session resolves', () => {
  render(
    <HostConsole
      session={null}
      resolvingSessionID="sess_1"
      resolvedTheme="dark"
    />,
  )

  expect(screen.getByText('Loading session...')).toBeInTheDocument()
  expect(screen.queryByText('Select a session to open a console.')).not.toBeInTheDocument()
})

test('desktop console actions are inline buttons and mobile leaves actions to the shared menu', async () => {
  const user = userEvent.setup()

  render(
    <HostConsole
      session={baseSession}
      resolvedTheme="dark"
      mobileLeadingAction={<button type="button">Open sessions</button>}
    />,
  )

  const mobileHeader = screen.getByRole('button', { name: 'Open sessions' }).closest('.mobile-floating-header-shell')
  expect(mobileHeader).not.toBeNull()
  expect(within(mobileHeader as HTMLElement).queryByRole('button', { name: 'Session settings' })).not.toBeInTheDocument()

  expect(screen.queryByRole('button', { name: 'Console actions' })).not.toBeInTheDocument()
  expect(within(mobileHeader as HTMLElement).queryByRole('button', { name: 'Restart console' })).not.toBeInTheDocument()
  const restart = screen.getByRole('button', { name: 'Restart console' })
  const stop = screen.getByRole('button', { name: 'Stop console' })
  expect(restart).not.toHaveAttribute('aria-haspopup')
  await user.click(stop)
  expect(killConsole).toHaveBeenCalledWith('sess_1')
  await user.click(restart)
  expect(killConsole).toHaveBeenCalledTimes(2)
})
