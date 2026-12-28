import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SpotlightSearch } from '@/components/spotlight-search'

const apiMocks = vi.hoisted(() => ({
  searchSpotlight: vi.fn(),
}))

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchSpotlight: apiMocks.searchSpotlight,
}))

beforeEach(() => {
  apiMocks.searchSpotlight.mockReset()
})

test('searches globally and locally, labels result kinds, and selects with the keyboard', async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  apiMocks.searchSpotlight.mockResolvedValue({
    query: 'deploy',
    results: [
      {
        id: 'tool:sess-1:12',
        kind: 'tool_call',
        scope: 'global',
        title: 'exec_command',
        snippet: 'deploy canary',
        session_id: 'sess-1',
        session_title: 'Release work',
        event_seq: 12,
      },
      {
        id: 'instruction:sess-1:AGENTS.md',
        kind: 'agent_instruction',
        scope: 'local',
        title: 'docs/AGENTS.md',
        snippet: 'Deployment instructions',
        session_id: 'sess-1',
        session_title: 'Release work',
        path: 'docs/AGENTS.md',
        line_number: 8,
      },
    ],
  })

  render(
    <SpotlightSearch open sessionID="sess-1" onOpenChange={() => undefined} onSelect={onSelect} />,
  )

  const input = screen.getByRole('textbox', { name: 'Search Threave' })
  await user.type(input, 'deploy')
  expect(await screen.findByText('Tool call')).toBeInTheDocument()
  expect(screen.getByText('Agent instruction')).toBeInTheDocument()
  await waitFor(() =>
    expect(apiMocks.searchSpotlight).toHaveBeenCalledWith(
      'deploy',
      'sess-1',
      expect.any(AbortSignal),
      expect.any(Function),
    ),
  )

  expect(screen.getByRole('button', { name: 'All 2' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Tools 1' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Instructions 1' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Tools 1' }))
  expect(screen.getByRole('option', { name: /exec_command/ })).toBeInTheDocument()
  expect(screen.queryByRole('option', { name: /docs\/AGENTS.md/ })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'All 2' }))

  await user.keyboard('{ArrowDown}{Enter}')
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ kind: 'agent_instruction', line_number: 8 }))
})

test('shows matching session names as spotlight results', async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  apiMocks.searchSpotlight.mockResolvedValue({
    query: 'release',
    results: [
      {
        id: 'session:sess-1:0',
        kind: 'session',
        scope: 'global',
        title: 'Release work',
        session_id: 'sess-1',
        session_title: 'Release work',
      },
    ],
  })

  render(<SpotlightSearch open sessionID="current" onOpenChange={() => undefined} onSelect={onSelect} />)

  const input = screen.getByRole('textbox', { name: 'Search Threave' })
  expect(input).toHaveAttribute('placeholder', 'Search sessions, history, tools, and current files…')
  await user.type(input, 'release')

  expect(await screen.findByRole('option', { name: /Release work/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Sessions 1' })).toBeInTheDocument()
  await waitFor(() =>
    expect(apiMocks.searchSpotlight).toHaveBeenCalledWith(
      'release',
      'current',
      expect.any(AbortSignal),
      expect.any(Function),
    ),
  )
  await user.keyboard('{Enter}')
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ kind: 'session', session_id: 'sess-1' }))
})

test('renders a streamed session batch before search completion', async () => {
  const user = userEvent.setup()
  let finishSearch: ((value: unknown) => void) | undefined
  apiMocks.searchSpotlight.mockImplementation(
    (_query, _sessionID, _signal, onUpdate: (response: unknown) => void) =>
      new Promise((resolve) => {
        finishSearch = resolve
        onUpdate({
          query: 'release',
          results: [{
            id: 'session:sess-1:0',
            kind: 'session',
            scope: 'global',
            title: 'Release work',
            session_id: 'sess-1',
            session_title: 'Release work',
          }],
        })
      }),
  )

  render(<SpotlightSearch open sessionID="current" onOpenChange={() => undefined} onSelect={() => undefined} />)
  await user.type(screen.getByRole('textbox', { name: 'Search Threave' }), 'release')

  expect(await screen.findByRole('option', { name: /Release work/ })).toBeInTheDocument()
  expect(screen.getByLabelText('Searching')).toBeInTheDocument()

  finishSearch?.({
    query: 'release',
    results: [{
      id: 'session:sess-1:0',
      kind: 'session',
      scope: 'global',
      title: 'Release work',
      session_id: 'sess-1',
      session_title: 'Release work',
    }],
  })
  await waitFor(() => expect(screen.queryByLabelText('Searching')).not.toBeInTheDocument())
})

test('stays compact before a query and reports empty results after search', async () => {
  const user = userEvent.setup()
  apiMocks.searchSpotlight.mockResolvedValue({ query: 'missing', results: [] })
  render(<SpotlightSearch open sessionID={null} onOpenChange={() => undefined} onSelect={() => undefined} />)

  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  await user.type(screen.getByRole('textbox', { name: 'Search Threave' }), 'missing')
  expect(await screen.findByText('No results for “missing”')).toBeInTheDocument()
  expect(screen.getByRole('listbox')).toBeInTheDocument()
})

test('lists actions on open and executes the keyboard choice after dismissing the palette', async () => {
  const user = userEvent.setup()
  const openInbox = vi.fn()
  const create = vi.fn()
  const onSelect = vi.fn()
  function Palette() {
    const [open, setOpen] = useState(true)
    return <SpotlightSearch open={open} sessionID={null} onOpenChange={setOpen} onSelect={onSelect}
      commands={[
        { id: 'inbox', label: 'Open Inbox', run: openInbox },
        { id: 'create', label: 'New session', shortcut: '⌘ N', run: create },
      ]}
    />
  }

  render(<Palette />)
  const input = screen.getByRole('combobox', { name: 'Search Threave' })
  expect(input).toHaveFocus()
  expect(screen.getByText(/to search actions only/)).toBeVisible()
  await user.keyboard('{ArrowUp}')
  expect(screen.getByRole('option', { name: /New session.*⌘ N/, selected: true })).toBeInTheDocument()
  await user.keyboard('{Enter}')

  await waitFor(() => expect(create).toHaveBeenCalledOnce())
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(apiMocks.searchSpotlight).not.toHaveBeenCalled()
  expect(openInbox).not.toHaveBeenCalled()
  expect(onSelect).not.toHaveBeenCalled()
})

test('discovers matching actions without a prefix while keeping ranked search first', async () => {
  const user = userEvent.setup()
  const run = vi.fn()
  const onOpenChange = vi.fn()
  apiMocks.searchSpotlight.mockResolvedValue({
    query: 'inbox',
    results: [{ id: 'session-1', kind: 'session', scope: 'global', title: 'Inbox review' }],
  })
  render(<SpotlightSearch open sessionID={null} onOpenChange={onOpenChange} onSelect={() => undefined}
    commands={[{ id: 'inbox', label: 'Open Inbox', run }]} />)

  await user.type(screen.getByRole('combobox'), 'inbox')
  expect(await screen.findByRole('option', { name: /Inbox review/, selected: true })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: /Open Inbox/ })).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(onOpenChange).toHaveBeenLastCalledWith(false)
  expect(run).not.toHaveBeenCalled()
})

test('greater-than mode filters actions without querying the search API', async () => {
  const user = userEvent.setup()
  render(<SpotlightSearch open sessionID={null} onOpenChange={() => undefined} onSelect={() => undefined}
    commands={[{ id: 'inbox', label: 'Open Inbox', run: vi.fn() }, { id: 'create', label: 'New session', run: vi.fn() }]} />)

  const input = screen.getByRole('combobox')
  await user.type(input, '> SESSION new')
  expect(screen.getByRole('option', { name: /New session/, selected: true })).toBeInTheDocument()
  expect(screen.queryByRole('option', { name: /Open Inbox/ })).not.toBeInTheDocument()
  await user.type(input, ' missing')
  expect(screen.getByText('No matching actions')).toBeInTheDocument()
  expect(apiMocks.searchSpotlight).not.toHaveBeenCalled()
})
