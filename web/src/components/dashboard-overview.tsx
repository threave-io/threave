import {
  Bot,
  ChevronRight,
  CircleDollarSign,
  Code2,
  GitCommitHorizontal,
  GitPullRequest,
  LoaderCircle,
  Menu,
  Network,
  Plus,
  RefreshCw,
  TestTube2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import {
  getDashboard,
  listDashboardRuns,
  type DashboardActivityBucket,
  type DashboardBreakdown,
  type DashboardData,
  type DashboardOutcomeKind,
  type DashboardRange,
  type DashboardRun,
  type DashboardRunFilters,
  type DashboardRunPage,
  type DashboardRunStatus,
} from '@/lib/api'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import './dashboard-overview.css'

type Props = {
  refreshKey?: number
  onOpenSession: (sessionID: string) => void
  onOpenSessions: () => void
  onCreate: () => void
}

const rangeOptions: Array<{ value: DashboardRange; label: string }> = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'all', label: 'All time' },
]

const dashboardQueryKeys = ['range', 'status', 'kind', 'agent', 'workspace', 'outcome', 'sort', 'bucket_start', 'bucket_end']

const statusOrder: DashboardRunStatus[] = ['completed', 'failed', 'cancelled', 'running', 'unknown']

export function DashboardOverview({ refreshKey = 0, onOpenSession, onOpenSessions, onCreate }: Props) {
  const initialURLState = useMemo(() => dashboardStateFromURL(), [])
  const [range, setRange] = useState(initialURLState.range)
  const [filters, setFilters] = useState<DashboardRunFilters>(initialURLState.filters)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [runPage, setRunPage] = useState<DashboardRunPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const ledgerHeading = useRef<HTMLHeadingElement>(null)
  const loadRequestRef = useRef(0)
  const loadAbortControllerRef = useRef<AbortController | null>(null)
  const pageAbortControllerRef = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    const requestID = loadRequestRef.current + 1
    loadRequestRef.current = requestID
    loadAbortControllerRef.current?.abort()
    pageAbortControllerRef.current?.abort()
    pageAbortControllerRef.current = null
    setLoadingMore(false)
    const controller = new AbortController()
    loadAbortControllerRef.current = controller
    setLoading(true)
    setError('')
    try {
      const [nextDashboard, nextRuns] = await Promise.all([
        getDashboard(range, controller.signal),
        listDashboardRuns(range, filters, '', 25, controller.signal),
      ])
      if (controller.signal.aborted || loadRequestRef.current !== requestID) return
      setDashboard(nextDashboard)
      setRunPage(nextRuns)
    } catch (loadError) {
      if (controller.signal.aborted || loadRequestRef.current !== requestID) return
      setError(messageFromError(loadError))
    } finally {
      if (loadRequestRef.current === requestID) {
        loadAbortControllerRef.current = null
        setLoading(false)
      }
    }
  }, [filters, range])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  useEffect(() => () => {
    loadAbortControllerRef.current?.abort()
    pageAbortControllerRef.current?.abort()
  }, [])

  useEffect(() => {
    function handlePopState() {
      const next = dashboardStateFromURL()
      setRange(next.range)
      setFilters(next.filters)
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  function updateView(nextRange: DashboardRange, nextFilters: DashboardRunFilters) {
    setRange(nextRange)
    setFilters(nextFilters)
    const url = new URL(window.location.href)
    for (const key of dashboardQueryKeys) url.searchParams.delete(key)
    if (nextRange !== '30d') url.searchParams.set('range', nextRange)
    for (const [key, value] of Object.entries(nextFilters)) if (value) url.searchParams.set(key, value)
    if (url.href !== window.location.href) window.history.pushState(window.history.state, '', url)
  }

  function updateFilters(next: DashboardRunFilters) {
    updateView(range, compactFilters(next))
  }

  function selectBreakdown(kind: 'agent' | 'workspace', value: string) {
    updateFilters({ ...filters, [kind]: filters[kind] === value ? undefined : value })
  }

  function selectOutcome(outcome: DashboardOutcomeKind) {
    updateFilters({ ...filters, outcome: filters.outcome === outcome ? undefined : outcome })
  }

  function selectBucket(bucket: DashboardActivityBucket) {
    const selected = filters.bucket_start === bucket.start && filters.bucket_end === bucket.end
    updateFilters({
      ...filters,
      bucket_start: selected ? undefined : bucket.start,
      bucket_end: selected ? undefined : bucket.end,
    })
  }

  async function loadMore() {
    if (!runPage?.next_cursor || loading || pageAbortControllerRef.current) return
    const controller = new AbortController()
    pageAbortControllerRef.current = controller
    setLoadingMore(true)
    setError('')
    try {
      const next = await listDashboardRuns(range, filters, runPage.next_cursor, 25, controller.signal)
      if (!controller.signal.aborted) setRunPage({ ...next, runs: [...runPage.runs, ...next.runs] })
    } catch (loadError) {
      if (!controller.signal.aborted) setError(messageFromError(loadError))
    } finally {
      if (pageAbortControllerRef.current === controller) {
        pageAbortControllerRef.current = null
        setLoadingMore(false)
      }
    }
  }

  const hasFilters = Object.values(filters).some(Boolean)
  const timeZone = dashboard?.time_zone

  function showRuns() {
    ledgerHeading.current?.focus({ preventScroll: true })
    ledgerHeading.current?.scrollIntoView?.({ block: 'start' })
  }

  return (
    <div className="insights h-full overflow-y-auto bg-background">
      <div className="dashboard-overview-content mx-auto w-full max-w-[1480px] px-4 pb-12 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Open sessions"
              onClick={onOpenSessions}
              className="shrink-0 lg:hidden"
            >
              <Menu />
            </Button>
            <h1 className="self-center text-xl font-semibold tracking-tight">Insights</h1>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="icon" aria-label="Refresh insights" onClick={() => void load()}>
              <RefreshCw className={cn(loading && 'animate-spin')} />
            </Button>
            <Button type="button" onClick={onCreate} className="gap-2">
              <Plus className="size-4" />
              New session
            </Button>
          </div>
        </header>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Date range" className="insights-ranges">
            {rangeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={range === option.value}
                onClick={() => updateView(option.value, filters)}
              >
                {option.label}
              </button>
            ))}
          </div>
          {dashboard ? (
            <p className="text-xs text-muted-foreground">
              Updated {formatRelativeTime(dashboard.generated_at, timeZone)} · {dashboard.time_zone}
            </p>
          ) : null}
        </div>

        {error ? (
          <div role="alert" className="mt-5 flex items-center justify-between gap-3 rounded-md border border-[hsl(var(--danger)/0.3)] bg-[hsl(var(--danger)/0.08)] p-4 text-sm">
            <span>{error}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Try again</Button>
          </div>
        ) : null}

        {loading && !dashboard ? <DashboardSkeleton /> : dashboard ? (
          <>
            <RunSummary
              dashboard={dashboard}
              selected={filters.status}
              onSelectStatus={(status) => updateFilters({ ...filters, status: filters.status === status ? undefined : status })}
            />

            <Panel title="Run activity" className="min-w-0" action={
              <Button type="button" variant="outline" className="insights-control" size="sm" onClick={showRuns}>View runs</Button>
            }>
              <ActivityChart
                activity={dashboard.activity}
                bucketKind={dashboard.bucket}
                timeZone={dashboard.time_zone}
                filters={filters}
                onSelect={selectBucket}
              />
            </Panel>

            <div className="insights-columns">
              <BreakdownPanel
                title="Workspaces"
                icon={<Code2 className="size-4" />}
                count={dashboard.summary.workspaces}
                rows={dashboard.workspaces}
                selected={filters.workspace}
                onSelect={(value) => selectBreakdown('workspace', value)}
              />
              <BreakdownPanel
                title="Agents"
                icon={<Bot className="size-4" />}
                count={dashboard.summary.agents}
                rows={dashboard.agents}
                selected={filters.agent}
                onSelect={(value) => selectBreakdown('agent', value)}
              />
            </div>

            <div className="insights-columns">
              <UsagePanel dashboard={dashboard} />
              <OutcomesPanel dashboard={dashboard} selected={filters.outcome} onSelect={selectOutcome} />
            </div>
          </>
        ) : null}

        <Panel
          title="Runs"
          headingRef={ledgerHeading}
          description={!loading && runPage ? `${formatNumber(runPage.total)} matching ${runPage.total === 1 ? 'run' : 'runs'}` : undefined}
          action={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => updateFilters({ ...filters, sort: filters.sort === 'duration' ? undefined : 'duration' })}
                className={cn(
                  'insights-control rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                  filters.sort === 'duration' ? 'border-primary/30 bg-primary/10 text-foreground' : 'border-border/70 text-muted-foreground hover:text-foreground',
                )}
              >
                {filters.sort === 'duration' ? 'Longest first' : 'Recent first'}
              </button>
              {hasFilters ? (
                <Button type="button" variant="ghost" size="sm" className="insights-control gap-1" onClick={() => updateFilters({})}>
                  <X className="size-3.5" /> Clear
                </Button>
              ) : null}
            </div>
          }
        >
          <ActiveFilters filters={filters} timeZone={timeZone} onChange={updateFilters} />
          {loading ? (
            <div role="status" className="flex min-h-36 items-center justify-center text-sm text-muted-foreground">
              <LoaderCircle className="mr-2 size-4 animate-spin" /> Loading runs…
            </div>
          ) : runPage?.runs.length ? (
            <div className="mt-3 border-y border-border">
              {runPage.runs.map((run) => <RunRow key={run.id} run={run} timeZone={timeZone} onOpen={() => onOpenSession(run.session_id)} />)}
            </div>
          ) : runPage ? <EmptyPanel label="No runs match this view." /> : null}
          {!loading && runPage?.next_cursor ? (
            <div className="mt-4 flex justify-center">
              <Button type="button" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? <LoaderCircle className="mr-2 size-4 animate-spin" /> : null}
                Load more
              </Button>
            </div>
          ) : null}
        </Panel>
      </div>
    </div>
  )
}

function RunSummary({ dashboard, selected, onSelectStatus }: { dashboard: DashboardData; selected?: DashboardRunStatus; onSelectStatus: (status: DashboardRunStatus) => void }) {
  const summary = dashboard.summary
  const counts: Record<DashboardRunStatus, number> = {
    completed: summary.completed_runs,
    failed: summary.failed_runs,
    cancelled: summary.cancelled_runs,
    running: summary.running_runs,
    unknown: summary.unknown_runs,
  }
  const denominator = counts.completed + counts.failed
  return (
    <Panel title="Run summary">
      <dl className="insights-metrics">
        <Metric label="Runs started" value={formatNumber(summary.runs)} detail={`${formatNumber(summary.active_now)} active now across all time`} />
        <Metric
          label="Run completion rate"
          value={summary.success_rate === null ? '—' : formatPercent(summary.success_rate)}
          detail={denominator ? `${formatNumber(counts.completed)} of ${formatNumber(denominator)} completed or failed runs` : 'No completed or failed runs'}
        />
        <Metric label="Agent runtime" value={formatDuration(summary.agent_runtime_ms)} detail="Elapsed time summed across runs" />
        <Metric label="Tool calls" value={formatNumber(summary.tool_calls)} detail={`Recorded starts · ${formatNumber(summary.files_changed)} files changed, counted per run`} />
      </dl>
      <div role="group" aria-label="Filter runs by status" className="insights-statuses">
        {statusOrder.map((status) => (
          <button key={status} type="button" aria-pressed={selected === status} onClick={() => onSelectStatus(status)}>
            <StatusKey status={status} /> {capitalize(status)} <strong>{formatNumber(counts[status])}</strong>
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Cancelled, running, and unknown runs are excluded from the rate. Run completion alone does not establish task success.</p>
      <p className="mt-2 text-xs text-muted-foreground">
        {formatNumber(summary.input_requests)} input {summary.input_requests === 1 ? 'request' : 'requests'} · {formatNumber(summary.permission_requests)} permission {summary.permission_requests === 1 ? 'request' : 'requests'}
      </p>
    </Panel>
  )
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div>
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
    <dd className="mt-1 text-xs text-muted-foreground">{detail}</dd>
  </div>
}

function StatusKey({ status }: { status: DashboardRunStatus }) {
  return <span aria-hidden="true" className="insights-status-key" data-status={status} />
}

function ActivityChart({ activity, bucketKind, timeZone, filters, onSelect }: {
  activity: DashboardActivityBucket[]
  bucketKind: DashboardData['bucket']
  timeZone: string
  filters: DashboardRunFilters
  onSelect: (bucket: DashboardActivityBucket) => void
}) {
  const maximum = Math.max(0, ...activity.map(bucketTotal))
  if (!maximum) return <EmptyPanel label="No activity in this range." />

  const axisStep = Math.ceil(maximum / 2)
  const axisMax = maximum === 1 ? 1 : axisStep * 2
  const selected = activity.find((bucket) => filters.bucket_start === bucket.start && filters.bucket_end === bucket.end)
  const dateLabel = (date: string) => formatBucketDate(date, timeZone, bucketKind)
  const bucketLabel = (bucket: DashboardActivityBucket) => bucketKind === 'week' ? `Week of ${dateLabel(bucket.start)}` : dateLabel(bucket.start)

  return (
    <div>
      <p className="mb-3 text-xs text-muted-foreground">Runs started per {bucketKind}. Select a date to filter runs.</p>
      <div className="insights-chart">
        <div aria-hidden="true" className="insights-chart-axis">
          <span>{formatNumber(axisMax)}</span>
          {axisMax > 1 ? <span>{formatNumber(axisStep)}</span> : null}
          <span>0</span>
        </div>
        <div className="insights-chart-scroll">
          <div className="insights-chart-periods" style={{ '--insights-periods': activity.length } as CSSProperties}>
            <div aria-hidden="true" className="insights-chart-grid" data-midpoint={axisMax > 1} />
            {activity.map((bucket) => {
              const total = bucketTotal(bucket)
              const counts = statusOrder.map((status) => `${bucket[status]} ${status}`).join(', ')
              return (
                <button
                  key={bucket.start}
                  type="button"
                  aria-label={`${bucketLabel(bucket)}, ${total} ${total === 1 ? 'run' : 'runs'}: ${counts}`}
                  aria-pressed={selected === bucket}
                  onClick={() => onSelect(bucket)}
                  className="insights-period"
                >
                  <span aria-hidden="true" className="insights-period-plot">
                    <span className="insights-period-bar" data-empty={!total} style={{ height: `${(total / axisMax) * 100}%` }}>
                      {statusOrder.map((status) =>
                        bucket[status] ? <span key={status} data-status={status} style={{ flexGrow: bucket[status] }} /> : null,
                      )}
                    </span>
                  </span>
                  <span aria-hidden="true" className="insights-period-label">{compactBucketDate(bucket.start, timeZone, bucketKind)}</span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
      <ul aria-label="Run status legend" className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
        {statusOrder.map((status) => <li key={status} className="inline-flex items-center gap-1.5"><StatusKey status={status} />{capitalize(status)}</li>)}
      </ul>
      {selected ? (
        <p className="mt-3 text-xs" role="status">
          {bucketLabel(selected)} · {statusOrder.map((status) => `${selected[status]} ${status}`).join(' · ')}
        </p>
      ) : null}
    </div>
  )
}

function BreakdownPanel({ title, icon, count, rows, selected, onSelect }: {
  title: string
  icon: ReactNode
  count: number
  rows: DashboardBreakdown[]
  selected?: string
  onSelect: (key: string) => void
}) {
  return (
    <Panel
      title={title}
      description={rows.length > 8 ? 'Top 8 by runs' : undefined}
      action={<span className="inline-flex items-center gap-2 text-xs text-muted-foreground">{icon}{formatNumber(count)}</span>}
    >
      {rows.length ? (
        <ul className="divide-y divide-border border-y border-border">
          {rows.slice(0, 8).map((row) => {
            const denominator = row.completed_runs + row.failed_runs
            const unknown = row.runs - denominator - row.cancelled_runs - row.running_runs
            const content = <>
              <span className="block min-w-0 break-anywhere text-sm font-medium">{row.label}</span>
              <span className="text-right text-sm font-semibold tabular-nums">{formatNumber(row.runs)} runs</span>
              <span className="col-span-2 break-anywhere text-xs text-muted-foreground">
                {row.success_rate === null ? 'No completed or failed runs' : `${formatPercent(row.success_rate)} completed (${formatNumber(row.completed_runs)} of ${formatNumber(denominator)} completed or failed)`}
                {denominator ? ` · ${formatNumber(row.failed_runs)} failed` : ''}
                {' · '}{formatNumber(row.cancelled_runs)} cancelled · {formatNumber(row.running_runs)} running · {formatNumber(unknown)} unknown
              </span>
              <span className="col-span-2 text-xs text-muted-foreground">{formatDuration(row.agent_runtime_ms)} runtime</span>
            </>
            const className = 'insights-table-row grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 text-left'
            // The API interprets an empty workspace or agent key as no filter.
            return <li key={row.key}>
              {row.key ? (
                <button type="button" onClick={() => onSelect(row.key)} aria-pressed={selected === row.key} className={className}>
                  {content}
                </button>
              ) : <div className={className}>{content}</div>}
            </li>
          })}
        </ul>
      ) : <EmptyPanel label={`No ${title.toLowerCase()} in this range.`} />}
    </Panel>
  )
}

function UsagePanel({ dashboard }: { dashboard: DashboardData }) {
  const usage = dashboard.usage
  const total = dashboard.summary.runs
  return (
    <Panel title="Reported usage" action={<CircleDollarSign className="size-4 text-muted-foreground" />}>
      <dl className="insights-metrics">
        <Metric label="Tokens" value={usage.token_runs ? formatNumber(usage.tokens) : 'Not reported'} detail={coverageLabel(usage.token_runs, total)} />
        <Metric label="Cost" value={formatCosts(usage.costs)} detail={coverageLabel(usage.cost_runs, total)} />
      </dl>
    </Panel>
  )
}

function OutcomesPanel({ dashboard, selected, onSelect }: { dashboard: DashboardData; selected?: DashboardOutcomeKind; onSelect: (kind: DashboardOutcomeKind) => void }) {
  const icons: Record<DashboardOutcomeKind, ReactNode> = {
    commit: <GitCommitHorizontal />,
    pull_request: <GitPullRequest />,
    test: <TestTube2 />,
    delegation: <Network />,
  }
  const labels: Record<DashboardOutcomeKind, string> = {
    commit: 'Commits', pull_request: 'Pull requests', test: 'Test runs', delegation: 'Delegations',
  }
  return (
    <Panel title="Observed outcomes">
      <div className="grid grid-cols-2 gap-2">
        {dashboard.outcomes.map((outcome) => (
          <button
            key={outcome.kind}
            type="button"
            disabled={!outcome.reported}
            onClick={() => onSelect(outcome.kind)}
            aria-pressed={selected === outcome.kind}
            className={cn(
              'insights-outcome rounded-md border border-border p-2.5 text-left enabled:hover:bg-muted',
              selected === outcome.kind && 'border-primary/40 bg-primary/5',
              !outcome.reported && 'cursor-default',
            )}
          >
            <span className="flex items-center justify-between text-muted-foreground [&>svg]:size-4">
              {icons[outcome.kind]}
              {outcome.reported ? <ChevronRight className="size-3.5" /> : null}
            </span>
            <p className="mt-3 text-lg font-semibold">{outcome.reported ? formatNumber(outcome.count) : 'Not reported'}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{labels[outcome.kind]}{outcome.kind === 'test' && outcome.reported ? ` · ${outcome.passed} passed · ${outcome.failed} failed` : ''}</p>
          </button>
        ))}
      </div>
    </Panel>
  )
}

function RunRow({ run, timeZone, onOpen }: { run: DashboardRun; timeZone?: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="insights-table-row insights-run w-full border-b border-border text-left last:border-b-0">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 break-anywhere text-sm font-medium">{run.summary || run.session_title || 'Untitled run'}</span>
          {run.archived ? <Badge variant="outline" className="shrink-0">Archived</Badge> : null}
        </span>
        <span className="mt-1 block break-anywhere text-xs text-muted-foreground">
          {workspaceName(run.workspace_path)} · {formatDateTime(run.started_at, timeZone)}
        </span>
        <RunOutcomeChips run={run} />
      </span>
      <span className="insights-run-meta text-xs text-muted-foreground">
        <span className="block capitalize">{run.agent_type || 'Unknown agent'} · {run.kind}</span>
        <span className="mt-1 block">{formatDuration(run.duration_ms)} · {run.tool_count} tool {run.tool_count === 1 ? 'call' : 'calls'} · {run.file_count} {run.file_count === 1 ? 'file' : 'files'}</span>
      </span>
      <span className="insights-run-status flex items-center justify-end gap-2">
        <StatusPill status={run.status} />
        <ChevronRight className="size-4 text-muted-foreground" />
      </span>
    </button>
  )
}

function RunOutcomeChips({ run }: { run: DashboardRun }) {
  const outcomes = run.outcomes
  const chips: Array<{ key: string; label: string; icon: ReactNode; variant: BadgeProps['variant'] }> = []
  if (outcomes.commits) chips.push({
    key: 'commit',
    label: `${outcomes.commits} ${outcomes.commits === 1 ? 'commit' : 'commits'}`,
    icon: <GitCommitHorizontal />,
    variant: 'outline',
  })
  if (outcomes.pull_requests) chips.push({
    key: 'pull_request',
    label: `${outcomes.pull_requests} ${outcomes.pull_requests === 1 ? 'pull request' : 'pull requests'}`,
    icon: <GitPullRequest />,
    variant: 'outline',
  })
  if (outcomes.tests) {
    const details = [
      outcomes.tests_passed ? `${outcomes.tests_passed} passed` : '',
      outcomes.tests_failed ? `${outcomes.tests_failed} failed` : '',
    ].filter(Boolean).join(', ')
    chips.push({
      key: 'test',
      label: `${outcomes.tests} ${outcomes.tests === 1 ? 'test run' : 'test runs'}${details ? ` · ${details}` : ''}`,
      icon: <TestTube2 />,
      variant: outcomes.tests_failed ? 'destructive' : 'success',
    })
  }
  if (outcomes.delegations) chips.push({
    key: 'delegation',
    label: `${outcomes.delegations} ${outcomes.delegations === 1 ? 'delegation' : 'delegations'}`,
    icon: <Network />,
    variant: 'outline',
  })
  if (!chips.length) return null
  return (
    <span
      className="mt-2 flex flex-wrap gap-1.5"
    >
      {chips.map((chip) => (
        <Badge key={chip.key} variant={chip.variant} className="min-h-5 gap-1 px-1.5 py-0 text-xs [&>svg]:size-3">
          {chip.icon}{chip.label}
        </Badge>
      ))}
    </span>
  )
}

function ActiveFilters({ filters, timeZone, onChange }: { filters: DashboardRunFilters; timeZone?: string; onChange: (filters: DashboardRunFilters) => void }) {
  const chips = [
    filters.status && { key: 'status', label: `Status: ${filters.status}` },
    filters.kind && filters.kind !== 'all' && { key: 'kind', label: `Kind: ${filters.kind}` },
    filters.agent && { key: 'agent', label: `Agent: ${filters.agent}` },
    filters.workspace && { key: 'workspace', label: `Workspace: ${workspaceName(filters.workspace)}` },
    filters.outcome && { key: 'outcome', label: `Outcome: ${filters.outcome.replace('_', ' ')}` },
    filters.bucket_start && { key: 'bucket', label: `Activity: ${formatBucketDate(filters.bucket_start, timeZone)}` },
  ].filter(Boolean) as Array<{ key: string; label: string }>
  if (!chips.length) return null
  return <div className="mt-3 flex flex-wrap gap-2">
    {chips.map((chip) => (
      <button
        key={chip.key}
        type="button"
        onClick={() => {
          if (chip.key === 'bucket') onChange({ ...filters, bucket_start: undefined, bucket_end: undefined })
          else onChange({ ...filters, [chip.key]: undefined })
        }}
        className="insights-control inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/5 px-2.5 py-1 text-xs text-foreground hover:bg-primary/10"
      >
        {chip.label}<X className="size-3" />
      </button>
    ))}
  </div>
}

function Panel({ title, description, action, className, headingRef, children }: {
  title: string
  description?: string
  action?: ReactNode
  className?: string
  headingRef?: Ref<HTMLHeadingElement>
  children: ReactNode
}) {
  return <section className={cn('insights-panel', className)}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="text-sm font-semibold">{title}</h2>
        {description ? <p aria-live="polite" className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
    <div className="mt-3">{children}</div>
  </section>
}

function StatusPill({ status }: { status: DashboardRunStatus }) {
  const variants: Record<DashboardRunStatus, BadgeProps['variant']> = {
    completed: 'outline', failed: 'destructive', cancelled: 'warning', running: 'secondary', unknown: 'outline',
  }
  return <Badge variant={variants[status]} className="capitalize">{status}</Badge>
}

function EmptyPanel({ label }: { label: string }) {
  return <div className="flex min-h-28 items-center justify-center rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{label}</div>
}

function DashboardSkeleton() {
  return <div className="mt-5 space-y-5" aria-hidden="true">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((item) => <div key={item} className="h-32 animate-pulse rounded-xl bg-muted" />)}</div>
    <div className="grid gap-5 xl:grid-cols-[1.7fr_0.8fr]"><div className="h-72 animate-pulse rounded-xl bg-muted" /><div className="h-72 animate-pulse rounded-xl bg-muted" /></div>
  </div>
}

function dashboardStateFromURL(): { range: DashboardRange; filters: DashboardRunFilters } {
  if (typeof window === 'undefined') return { range: '30d', filters: {} }
  const params = new URLSearchParams(window.location.search)
  const rawRange = params.get('range')
  const range: DashboardRange = rawRange === '7d' || rawRange === '90d' || rawRange === 'all' ? rawRange : '30d'
  const status = params.get('status')
  const kind = params.get('kind')
  const outcome = params.get('outcome')
  const sort = params.get('sort')
  return {
    range,
    filters: compactFilters({
      status: isRunStatus(status) ? status : undefined,
      kind: kind === 'message' || kind === 'compact' || kind === 'unknown' || kind === 'all' ? kind : undefined,
      agent: params.get('agent') || undefined,
      workspace: params.get('workspace') || undefined,
      outcome: isOutcome(outcome) ? outcome : undefined,
      sort: sort === 'duration' || sort === 'recent' ? sort : undefined,
      bucket_start: params.get('bucket_start') || undefined,
      bucket_end: params.get('bucket_end') || undefined,
    }),
  }
}

function compactFilters(filters: DashboardRunFilters): DashboardRunFilters {
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => Boolean(value))) as DashboardRunFilters
}

function isRunStatus(value: string | null): value is DashboardRunStatus {
  return value !== null && statusOrder.includes(value as DashboardRunStatus)
}

function isOutcome(value: string | null): value is DashboardOutcomeKind {
  return value === 'commit' || value === 'pull_request' || value === 'test' || value === 'delegation'
}

function bucketTotal(bucket: DashboardActivityBucket) {
  return statusOrder.reduce((total, status) => total + bucket[status], 0)
}

function coverageLabel(covered: number, total: number) {
  return total ? `Reported for ${formatNumber(covered)} of ${formatNumber(total)} runs` : 'No runs in range'
}

function formatCosts(costs: DashboardData['usage']['costs']) {
  if (!costs.length) return 'Not reported'
  return costs.map((cost) => formatCurrency(cost.amount, cost.currency)).join(' + ')
}

function formatCurrency(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount)
  } catch {
    return `${formatNumber(amount)} ${currency}`.trim()
  }
}

function formatDuration(milliseconds: number) {
  if (milliseconds < 1000) return milliseconds ? '<1s' : '0s'
  const seconds = Math.round(milliseconds / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h`
}

function formatPercent(value: number) {
  return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 }).format(value)
}

function formatNumber(value: number) {
  return new Intl.NumberFormat(undefined, { notation: value >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value)
}

function formatDateTime(value: string, timeZone?: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value))
}

function formatBucketDate(value: string, timeZone?: string, kind?: DashboardData['bucket']) {
  const options: Intl.DateTimeFormatOptions = kind === 'month' ? { month: 'long', year: 'numeric' } : { dateStyle: 'medium' }
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(new Date(value))
}

function compactBucketDate(value: string, timeZone: string, kind: DashboardData['bucket']) {
  const options: Intl.DateTimeFormatOptions = kind === 'month' ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' }
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(new Date(value))
}

function formatRelativeTime(value: string, timeZone?: string) {
  const delta = Date.now() - new Date(value).getTime()
  if (delta < 60_000) return 'just now'
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`
  return formatDateTime(value, timeZone)
}

function workspaceName(path: string) {
  if (!path) return 'No workspace'
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path
}

function capitalize(value: string) {
  return value ? value[0].toUpperCase() + value.slice(1) : value
}

function messageFromError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
