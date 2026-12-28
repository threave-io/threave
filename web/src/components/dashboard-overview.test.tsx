import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DashboardOverview } from '@/components/dashboard-overview'

beforeEach(() => {
  window.history.replaceState({}, '', '/')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

test('dashboard renders reliable metrics, coverage, outcomes, and the run ledger', async () => {
  const onOpenSession = vi.fn()
  const onOpenSessions = vi.fn()
  const onCreate = vi.fn()
  vi.stubGlobal('fetch', dashboardFetch())

  render(
    <DashboardOverview
      onOpenSession={onOpenSession}
      onOpenSessions={onOpenSessions}
      onCreate={onCreate}
    />,
  )

  expect(await screen.findByRole('heading', { name: 'Insights' })).toBeInTheDocument()
  const openSessions = screen.getByRole('button', { name: 'Open sessions' })
  expect(openSessions.closest('.dashboard-overview-content')).not.toBeNull()
  await userEvent.click(openSessions)
  expect(onOpenSessions).toHaveBeenCalledOnce()
  await userEvent.click(screen.getByRole('button', { name: 'New session' }))
  expect(onCreate).toHaveBeenCalledOnce()

  expect(await screen.findByText('Run completion rate')).toBeInTheDocument()
  expect(screen.getByText('75%')).toBeInTheDocument()
  expect(screen.getByText('3 of 4 completed or failed runs')).toBeInTheDocument()
  const statuses = within(screen.getByRole('group', { name: 'Filter runs by status' }))
  expect(statuses.getByRole('button', { name: 'Cancelled 1' })).toBeInTheDocument()
  expect(statuses.getByRole('button', { name: 'Unknown 1' })).toBeInTheDocument()
  expect(statuses.getByRole('button', { name: 'Running 1' })).toBeInTheDocument()
  expect(screen.getAllByText('Tool calls', { exact: true })).toHaveLength(1)
  expect(screen.getAllByText('Agent runtime', { exact: true })).toHaveLength(1)
  expect(screen.getByText('42')).toBeInTheDocument()
  expect(screen.getByText(new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(12_345))).toBeInTheDocument()
  expect(screen.getByText('$1.25')).toBeInTheDocument()
  expect(screen.getByText('Reported for 1 of 7 runs')).toBeInTheDocument()
  expect(screen.getAllByText('Not reported')).toHaveLength(2)
  expect(screen.getByRole('heading', { name: 'Observed outcomes' })).toBeInTheDocument()
  expect(screen.getByText('1 commit')).toBeInTheDocument()
  expect(screen.getByText('3 test runs · 3 passed')).toBeInTheDocument()
  expect(screen.getByText('Implemented the dashboard')).toBeInTheDocument()

  await userEvent.click(screen.getByText('Implemented the dashboard'))
  expect(onOpenSession).toHaveBeenCalledWith('sess_1')
})

test('dashboard drilldowns update the URL and refetch the ledger', async () => {
  window.history.replaceState({ previous: true }, '', '/insights?view=insights#top')
  const user = userEvent.setup()
  const fetch = dashboardFetch()
  vi.stubGlobal('fetch', fetch)

  render(
    <DashboardOverview
      onOpenSession={vi.fn()}
      onOpenSessions={vi.fn()}
      onCreate={vi.fn()}
    />,
  )

  await screen.findByRole('heading', { name: 'Workspaces' })
  await user.click(screen.getByRole('button', { name: /gorchestra.*75% completed.*1 cancelled.*1 unknown.*2h 0m runtime/i }))

  await waitFor(() => expect(window.location.search).toContain('workspace=%2Frepo%2Fgorchestra'))
  await waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/api/dashboard/runs?') && String(url).includes('workspace=%2Frepo%2Fgorchestra'))).toBe(true),
  )

  await user.click(screen.getByRole('button', { name: /Codex.*75% completed/i }))
  expect(new URLSearchParams(window.location.search).get('agent')).toBe('codex')
  await user.click(screen.getByRole('button', { name: /3.*Test runs/ }))
  expect(new URLSearchParams(window.location.search).get('outcome')).toBe('test')

  await user.click(screen.getByRole('button', { name: '7 days' }))
  await waitFor(() => expect(window.location.search).toContain('range=7d'))
  expect(window.location.pathname).toBe('/insights')
  expect(window.location.hash).toBe('#top')
  expect(window.location.search).toContain('view=insights')
  expect(window.history.state).toEqual({ previous: true })
  await waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/api/dashboard?') && String(url).includes('range=7d'))).toBe(true),
  )
})

test('dashboard aborts superseded summary and ledger requests', async () => {
  const signals: AbortSignal[] = []
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url)
    const signal = init?.signal
    if (signal) signals.push(signal)
    if (signals.length <= 2) {
      await new Promise<never>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      })
    }
    if (path.startsWith('/api/dashboard/runs?')) return jsonResponse({ runs: [], total: 0 })
    if (path.startsWith('/api/dashboard?')) return jsonResponse(dashboardResponse())
    throw new Error(`unexpected URL ${path}`)
  })
  vi.stubGlobal('fetch', fetch)

  const { rerender } = render(
    <DashboardOverview
      refreshKey={0}
      onOpenSession={vi.fn()}
      onOpenSessions={vi.fn()}
      onCreate={vi.fn()}
    />,
  )
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))

  rerender(
    <DashboardOverview
      refreshKey={1}
      onOpenSession={vi.fn()}
      onOpenSessions={vi.fn()}
      onCreate={vi.fn()}
    />,
  )

  await screen.findByRole('heading', { name: 'Workspaces' })
  expect(signals.slice(0, 2).every((signal) => signal.aborted)).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(4)
})

test('chart dates use the dashboard time zone and keyboard selection filters runs', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', dashboardFetch())
  render(<DashboardOverview onOpenSession={vi.fn()} onOpenSessions={vi.fn()} onCreate={vi.fn()} />)

  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'Asia/Tokyo' })
    .format(new Date('2026-08-25T00:00:00+09:00'))
  const bucket = await screen.findByRole('button', { name: `${date}, 3 runs: 2 completed, 1 failed, 0 cancelled, 0 running, 0 unknown` })
  expect(bucket).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByRole('list', { name: 'Run status legend' })).toBeInTheDocument()

  bucket.focus()
  await user.keyboard('{Enter}')
  expect(bucket).toHaveFocus()
  expect(bucket).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText(`${date} · 2 completed · 1 failed · 0 cancelled · 0 running · 0 unknown`)).toBeInTheDocument()
  expect(new URLSearchParams(window.location.search).get('bucket_start')).toBe('2026-08-24T15:00:00Z')
  expect(new URLSearchParams(window.location.search).get('bucket_end')).toBe('2026-08-25T15:00:00Z')

  await user.click(screen.getByRole('button', { name: 'View runs' }))
  expect(screen.getByRole('heading', { name: 'Runs', exact: true })).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'Failed 1' }))
  expect(new URLSearchParams(window.location.search).get('status')).toBe('failed')

  window.history.replaceState({}, '', '/?range=all&status=unknown')
  fireEvent.popState(window)
  expect(screen.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Unknown 1' })).toHaveAttribute('aria-pressed', 'true')
  expect(bucket).toHaveAttribute('aria-pressed', 'false')
  await screen.findByText('1 matching run')
})

test('a range change cancels older ledger pagination', async () => {
  const user = userEvent.setup()
  const initialFetch = dashboardFetch()
  let pageSignal: AbortSignal | null | undefined
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url)
    const params = new URL(path, window.location.origin).searchParams
    if (!path.startsWith('/api/dashboard/runs?')) return initialFetch(url)
    if (params.has('cursor')) {
      pageSignal = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        pageSignal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      })
    }
    if (params.get('range') === '7d') return jsonResponse({ runs: [], total: 0 })
    const firstPage = await (await initialFetch(url)).json()
    return jsonResponse({ ...firstPage, next_cursor: 'page-2' })
  }))
  render(<DashboardOverview onOpenSession={vi.fn()} onOpenSessions={vi.fn()} onCreate={vi.fn()} />)

  await user.click(await screen.findByRole('button', { name: 'Load more' }))
  expect(pageSignal?.aborted).toBe(false)
  await user.click(screen.getByRole('button', { name: '7 days' }))
  expect(await screen.findByText('No runs match this view.')).toBeInTheDocument()
  expect(pageSignal?.aborted).toBe(true)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('Insights distinguishes a failed load and an empty range without inventing rates or usage', async () => {
  let offline = true
  const response = dashboardResponse()
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
    if (offline) throw new Error('Disconnected')
    if (String(url).startsWith('/api/dashboard/runs?')) return jsonResponse({ runs: [], total: 0 })
    return jsonResponse({
      ...response,
      summary: { ...response.summary, runs: 0, completed_runs: 0, failed_runs: 0, cancelled_runs: 0, running_runs: 0, unknown_runs: 0, success_rate: null },
      activity: response.activity.map((bucket) => ({ ...bucket, completed: 0, failed: 0, cancelled: 0, running: 0, unknown: 0 })),
      workspaces: [],
      agents: [],
      usage: { tokens: 0, token_runs: 0, costs: [], cost_runs: 0, eligible_runs: 0 },
    })
  }))
  render(<DashboardOverview onOpenSession={vi.fn()} onOpenSessions={vi.fn()} onCreate={vi.fn()} />)

  expect(await screen.findByRole('alert')).toHaveTextContent('Disconnected')
  expect(screen.queryByText('No runs match this view.')).not.toBeInTheDocument()
  offline = false
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('No runs match this view.')).toBeInTheDocument()
  expect(screen.getByText('No activity in this range.')).toBeInTheDocument()
  expect(screen.getByText('No completed or failed runs')).toBeInTheDocument()
  expect(screen.getByText('—')).toBeInTheDocument()
  expect(screen.getAllByText('No runs in range')).toHaveLength(2)
})

function dashboardFetch() {
  return vi.fn(async (url: RequestInfo | URL) => {
    const path = String(url)
    if (path.startsWith('/api/dashboard/runs?')) {
      return jsonResponse({
        runs: [
          {
            id: 'run_1',
            session_id: 'sess_1',
            session_title: 'Dashboard session',
            kind: 'message',
            agent_type: 'codex',
            workspace_path: '/repo/gorchestra',
            status: 'completed',
            start_seq: 1,
            terminal_seq: 9,
            started_at: '2026-08-25T14:00:00Z',
            completed_at: '2026-08-25T14:10:00Z',
            duration_ms: 600_000,
            summary: 'Implemented the dashboard',
            error: '',
            tool_count: 8,
            file_count: 4,
            input_request_count: 0,
            permission_request_count: 1,
            token_count: 12_345,
            has_token_usage: true,
            cost_amount: 1.25,
            cost_currency: 'USD',
            has_cost_usage: true,
            archived: false,
            outcomes: { commits: 1, pull_requests: 0, tests: 3, tests_passed: 3, tests_failed: 0, delegations: 0 },
          },
        ],
        total: 1,
      })
    }
    if (path.startsWith('/api/dashboard?')) return jsonResponse(dashboardResponse())
    throw new Error(`unexpected URL ${path}`)
  })
}

function dashboardResponse() {
  return {
    generated_at: '2026-08-26T16:00:00Z',
    range: '30d',
    range_start: '2026-07-28T00:00:00Z',
    range_end: '2026-08-26T16:00:00Z',
    time_zone: 'Asia/Tokyo',
    bucket: 'day',
    summary: {
      runs: 7,
      completed_runs: 3,
      failed_runs: 1,
      cancelled_runs: 1,
      running_runs: 1,
      unknown_runs: 1,
      active_now: 2,
      success_rate: 0.75,
      agent_runtime_ms: 9_000_000,
      tool_calls: 42,
      files_changed: 12,
      input_requests: 2,
      permission_requests: 3,
      workspaces: 1,
      agents: 2,
    },
    activity: [
      { start: '2026-08-24T15:00:00Z', end: '2026-08-25T15:00:00Z', completed: 2, failed: 1, cancelled: 0, running: 0, unknown: 0 },
      { start: '2026-08-25T15:00:00Z', end: '2026-08-26T15:00:00Z', completed: 1, failed: 0, cancelled: 1, running: 1, unknown: 1 },
    ],
    workspaces: [{ key: '/repo/gorchestra', label: 'gorchestra', runs: 7, completed_runs: 3, failed_runs: 1, cancelled_runs: 1, running_runs: 1, success_rate: 0.75, agent_runtime_ms: 7_200_000 }],
    agents: [{ key: 'codex', label: 'Codex', runs: 7, completed_runs: 3, failed_runs: 1, cancelled_runs: 1, running_runs: 1, success_rate: 0.75, agent_runtime_ms: 7_200_000 }],
    usage: {
      tokens: 12_345,
      token_runs: 3,
      cost_runs: 1,
      eligible_runs: 4,
      costs: [{ amount: 1.25, currency: 'USD', runs: 1 }],
    },
    outcomes: [
      { kind: 'commit', count: 1, passed: 0, failed: 0, reported: true },
      { kind: 'pull_request', count: 0, passed: 0, failed: 0, reported: false },
      { kind: 'test', count: 3, passed: 3, failed: 0, reported: true },
      { kind: 'delegation', count: 0, passed: 0, failed: 0, reported: false },
    ],
  }
}

function jsonResponse(value: unknown) {
  return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
}
