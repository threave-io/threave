import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { AgentEvent, Session } from '@/lib/api'
import { sessionProjection } from '@/lib/session-projection'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { latestWorkReport, reportInstructions, type ReportStage } from '@/lib/work-report'
import './session-work.css'

type SessionWorkProps = {
  session: Session
  sessions: Session[]
  events: AgentEvent[]
  read: Record<string, number>
  offline: boolean
  returnFocusChildId?: string
  onOpenChild: (id: string) => void
  onOpenSource: (seq: number) => void
  onDraft: (text: string) => void
  onArchive: (id: string, seq: number) => Promise<void>
  onRefresh: () => Promise<void>
}

const stages: ReportStage[] = ['Deployed', 'Needs QA', 'In review', 'Blocked', 'Failed', 'Unknown']
const executions = ['Running', 'Idle', 'Failed', 'Archived']
const stageTone: Record<ReportStage, string> = {
  Deployed: 'success', 'Needs QA': 'warning', 'In review': 'info', Blocked: 'warning',
  Failed: 'danger', Unknown: 'muted',
}

function loadView(key: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? '{}')
    const ids: unknown[] = Array.isArray(saved.selected) ? saved.selected : []
    return {
      selected: ids.filter((id): id is string => typeof id === 'string'),
      board: saved.board === true,
      stage: stages.includes(saved.stage) ? String(saved.stage) : '',
      execution: executions.includes(saved.execution) ? String(saved.execution) : '',
      scroll: Number.isFinite(saved.scroll) ? Math.max(0, saved.scroll) : 0,
    }
  } catch {
    return { selected: [] as string[], board: false, stage: '', execution: '', scroll: 0 }
  }
}

function saveView(key: string, view: ReturnType<typeof loadView>) {
  try {
    sessionStorage.setItem(key, JSON.stringify(view))
  } catch {
    // Storage can be blocked. The mounted view still works.
  }
}

// Search text stays in memory for the most recently used Work view.
let recentSearch: { key: string; query: string } | undefined

type Receipt = { id: string; title: string; seq: number }
type ArchiveResult = { id: string; title: string; state: string; error?: string }
type Preview =
  | { kind: 'draft'; ids: string[]; text: string }
  | { kind: 'archive'; receipts: Receipt[]; gate: ArchiveGate }

function archiveIssue(child: Session, parentsWithChildren: Set<string>) {
  if (child.archived_at) return 'Already archived'
  if (child.status === 'running') return 'Running'
  if (child.pending_input || (child.pending_permission_count ?? 0) > 0) return 'Has a pending request'
  if (child.child_count !== 0 || parentsWithChildren.has(child.id)) return 'Descendants present or lineage unavailable'
  if (child.pending_input !== false || child.pending_permission_count !== 0
    || child.last_event_seq === undefined || !Number.isSafeInteger(child.last_event_seq) || child.last_event_seq < 0
    || (child.status !== 'idle' && child.status !== 'failed')) return 'Current session state unavailable'
  return null
}

type ArchiveStatus = 'ready' | 'archiving' | 'refreshing' | 'needs-refresh'
type ArchiveGate = { status: ArchiveStatus; notice?: string }

const readyGate: ArchiveGate = { status: 'ready' }
const storedRefreshGate: ArchiveGate = { status: 'needs-refresh' }
const archiveGates = new Map<string, ArchiveGate>()
const archiveListeners = new Set<() => void>()

function subscribeArchive(listener: () => void) {
  archiveListeners.add(listener)
  return () => { archiveListeners.delete(listener) }
}

function getArchiveGate(key: string): ArchiveGate {
  const gate = archiveGates.get(key)
  if (gate) return gate
  try {
    if (sessionStorage.getItem(key) === '1') return storedRefreshGate
  } catch {
    // The in-memory gate remains authoritative when storage is blocked.
  }
  return readyGate
}

function setArchiveGate(key: string, status: ArchiveStatus, notice?: string) {
  // Snapshots also identify the review cycle so a concurrent operation invalidates old previews.
  archiveGates.set(key, { status, notice })
  try {
    if (status === 'ready') sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, '1')
  } catch {
    // Preserve the gate across mounts even if the storage write fails.
  }
  for (const listener of archiveListeners) listener()
}

function Time({ value }: { value?: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value))) return <>Unknown time</>
  return <time dateTime={value} title={value}>{new Date(value).toLocaleString()}</time>
}

export function SessionWork(props: SessionWorkProps) {
  return <WorkView key={props.session.id} {...props} />
}

function WorkView({ session, sessions, events, read, offline, returnFocusChildId, onOpenChild, onOpenSource, onDraft, onArchive, onRefresh }: SessionWorkProps) {
  const key = 'threave:work:' + session.id
  const [view, setView] = useState(() => loadView(key))
  const [query, setQuery] = useState(() => recentSearch?.key === key ? recentSearch.query : '')
  const scroll = useRef<HTMLElement>(null)
  const returnButton = useRef<HTMLButtonElement>(null)
  const focusedChild = useRef<string | undefined>(undefined)
  const viewRef = useRef(view)
  const mounted = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [results, setResults] = useState<ArchiveResult[]>([])
  const [notice, setNotice] = useState('')
  const refreshKey = key + ':refresh'
  const archiveGate = useSyncExternalStore(subscribeArchive, () => getArchiveGate(refreshKey))
  const busy = archiveGate.status === 'archiving' || archiveGate.status === 'refreshing'
  const needsRefresh = archiveGate.status === 'needs-refresh'

  useLayoutEffect(() => {
    mounted.current = true
    if (scroll.current) scroll.current.scrollTop = loadView(key).scroll
    return () => { mounted.current = false }
  }, [key])

  useLayoutEffect(() => {
    if (returnFocusChildId === undefined) focusedChild.current = undefined
    else if (focusedChild.current !== returnFocusChildId && returnButton.current) {
      returnButton.current.focus({ preventScroll: true })
      focusedChild.current = returnFocusChildId
    }
  })

  function updateView(changes: Partial<typeof view>) {
    const next = { ...viewRef.current, scroll: scroll.current?.scrollTop ?? 0, ...changes }
    viewRef.current = next
    setView(next)
    saveView(key, next)
  }

  const children = sessions.filter(child => child.parent_session_id === session.id && child.id !== session.id)
  const report = latestWorkReport(session.id, children, events)
  const rows = children.map(child => {
    const claim = report?.rows.get(child.id)
    const projection = sessionProjection(child, read)
    const execution = child.archived_at ? 'Archived' : executions.find(state => state.toLowerCase() === projection.execution)
    const stage = claim?.stage ?? 'Unknown'
    return { child, claim, projection, stage, execution }
  })
  const needle = query.trim().toLowerCase()
  const shown = rows.filter(({ child, claim, stage, execution }) =>
    (!view.stage || stage === view.stage) && (!view.execution || execution === view.execution) &&
    [child.id, child.title, claim?.label].some(value => value?.toLowerCase().includes(needle)),
  )
  const parentsWithChildren = new Set(sessions.map(child => child.parent_session_id).filter(id => id !== undefined))
  const selected = new Set(view.selected)
  const scoped = shown.filter(({ child }) => selected.has(child.id) && !child.archived_at)
    .sort((a, b) => a.child.id.localeCompare(b.child.id))
  const eligible = new Map<string, Receipt>()
  for (const { child } of scoped) {
    if (!archiveIssue(child, parentsWithChildren) && child.last_event_seq !== undefined) {
      eligible.set(child.id, { id: child.id, title: child.title || child.id, seq: child.last_event_seq })
    }
  }
  const canConfirm = preview?.kind === 'archive' && !offline &&
    archiveGate.status === 'ready' && preview.gate === archiveGate &&
    preview.receipts.every(receipt => eligible.get(receipt.id)?.seq === receipt.seq)
  const latestArchive = useRef({ offline, eligible })
  useLayoutEffect(() => {
    latestArchive.current = { offline, eligible }
  })

  function changeSelection(id: string, checked: boolean) {
    const next = viewRef.current.selected.filter(value => value !== id)
    if (checked) next.push(id)
    updateView({ selected: next })
  }

  async function refresh() {
    try {
      await onRefresh()
    } catch {
      setArchiveGate(refreshKey, 'needs-refresh', 'Refresh failed.')
      return
    }
    setNotice('Session data refreshed. Review the current scope before archiving.')
    setArchiveGate(refreshKey, 'ready')
  }

  async function recover() {
    if (offline || getArchiveGate(refreshKey).status !== 'needs-refresh') return
    setArchiveGate(refreshKey, 'refreshing')
    await refresh()
  }

  function isCurrent(receipt: Receipt) {
    return mounted.current && !latestArchive.current.offline && latestArchive.current.eligible.get(receipt.id)?.seq === receipt.seq
  }

  async function archive({ receipts, gate }: Extract<Preview, { kind: 'archive' }>) {
    if (gate.status !== 'ready' || getArchiveGate(refreshKey) !== gate) return
    if (!receipts.every(isCurrent)) {
      setNotice('The reviewed scope or session state changed. Review the current selection again.')
      setPreview(null)
      return
    }
    setArchiveGate(refreshKey, 'archiving')
    setPreview(null)
    setNotice('')
    setResults(receipts.map(({ id, title }) => ({ id, title, state: 'Waiting' })))

    function result(id: string, state: string, error?: string) {
      setResults(previous => previous.map(item => item.id === id ? { ...item, state, error } : item))
    }

    try {
      for (const receipt of receipts) {
        if (!isCurrent(receipt)) {
          result(receipt.id, 'Skipped', 'Session state or connection changed after review.')
          continue
        }
        result(receipt.id, 'Archiving')
        try {
          await onArchive(receipt.id, receipt.seq)
          result(receipt.id, 'Archived')
          if (mounted.current) changeSelection(receipt.id, false)
        } catch (error) {
          result(receipt.id, 'Archive reported an error', error instanceof Error ? error.message : 'Archive request failed.')
        }
      }
    } finally {
      await refresh()
    }
  }

  function draftPreview() {
    const ids = scoped.map(({ child }) => child.id)
    return { kind: 'draft' as const, ids, text: [
      'For these direct child sessions only, what is each current work stage, what evidence supports it, and what should happen next?',
      ...ids.map(id => '- ' + id),
      '',
      reportInstructions,
    ].join('\n') }
  }

  const reported = rows.filter(row => row.stage !== 'Unknown').length
  const candidates = rows.filter(row => row.claim?.stage === 'Deployed' && row.claim.advice === 'Archive').length

  function renderRow({ child, claim, projection, stage, execution }: typeof rows[number]) {
    const approvals = projection.pendingPermissionCount ?? 0
    const hasRequest = approvals > 0 || projection.pendingInput === true
    return (
      <li className="session-work-row" key={child.id}>
        <div className="session-work-child">
          {!child.archived_at && <label className="session-work-check">
            <input type="checkbox" aria-label={'Select ' + (child.title || child.id) + ' (' + child.id + ')'}
              disabled={busy} checked={selected.has(child.id)} onChange={event => changeSelection(child.id, event.target.checked)} />
          </label>}
          <div>
            <button type="button" className="session-work-link"
              ref={child.id === returnFocusChildId ? returnButton : undefined} onClick={() => {
              saveView(key, { ...viewRef.current, scroll: scroll.current?.scrollTop ?? 0 })
              onOpenChild(child.id)
            }}>{child.title || child.id}</button>
            {claim?.label && claim.label !== child.id && !child.title?.includes(claim.label) && <small className="session-work-id">{claim.label}</small>}
            <details className="session-work-identity">
              <summary>Session ID</summary>
              <small className="session-work-id">{child.id}</small>
            </details>
          </div>
        </div>
        <div>
          <span data-tone={execution === 'Failed' ? 'danger' : execution === 'Running' ? 'success' : undefined}>{execution ?? 'Unknown execution'}</span>
          {approvals > 0 && <small data-tone="warning">{approvals > 1 ? approvals + ' approvals' : 'Needs approval'}</small>}
          {projection.pendingInput === true && <small data-tone="warning">Needs input</small>}
          {!hasRequest && (projection.pendingInput === null || projection.pendingPermissionCount === null) && <small>Request state unknown</small>}
          {child.muted && <small>Muted</small>}
          {projection.unread && <small>Unread</small>}
          <small><Time value={projection.lastActivityAt} /></small>
        </div>
        <div>
          <span data-tone={stageTone[stage]}>{stage === 'Failed' ? 'Reported failed' : stage}</span>
          {claim && <small>{claim.advice === 'Archive' ? 'Archive recommendation' : 'Hold recommendation'}</small>}
        </div>
        <div>
          {claim?.evidence ?? 'No reported evidence'}
          {claim && report && <small><button type="button" className="session-work-link" onClick={() => onOpenSource(report.event.seq)}>Source #{report.event.seq}</button></small>}
        </div>
      </li>
    )
  }

  return (
    <section className="session-work" aria-label="Session work" ref={scroll} tabIndex={-1}
      onScroll={event => saveView(key, { ...viewRef.current, scroll: event.currentTarget.scrollTop })}>
      <header>
        <h2>Work</h2>
        {offline && <p role="status">Offline. Showing the last loaded session data.</p>}
        <p>{children.length} loaded · {reported} with a reported stage · {rows.length - reported} unknown · {candidates} reported archive {candidates === 1 ? 'candidate' : 'candidates'}</p>
        {report ? <p>Parent report · <Time value={report.event.created_at} /> · <button type="button" className="session-work-link"
          onClick={() => onOpenSource(report.event.seq)}>Open source #{report.event.seq}</button></p> : <p>No parent work report in the loaded conversation.</p>}
      </header>
      {(results.length > 0 || notice || archiveGate.status !== 'ready') && <div className="session-work-recovery">
        <h3>Archive result</h3>
        <div role="status">
          {results.length > 0 && <ul className="session-work-selection-details">
            {results.map(({ id, title, state, error }) => <li key={id}>
              <strong>{title}</strong> · {state}
              {error && <small data-tone="danger">{error}</small>}
            </li>)}
          </ul>}
          {archiveGate.status === 'ready' && notice && <p>{notice}</p>}
          {archiveGate.notice && <p>{archiveGate.notice}</p>}
          {archiveGate.status === 'archiving' && <p>Archive in progress.</p>}
          {archiveGate.status === 'refreshing' && <p>Refreshing session data.</p>}
          {needsRefresh && <p>Refresh to check the current state. An archive error can occur after a child has been archived.</p>}
        </div>
        {needsRefresh && <button type="button" className="session-work-retry" disabled={offline}
          onClick={() => void recover()}>Refresh session data</button>}
      </div>}
      {children.length === 0 && <p>No child sessions loaded.</p>}
      {children.length > 0 && <>
        <div className="session-work-controls">
          <label>Search children
            <input type="search" value={query} onChange={event => {
              setQuery(event.target.value)
              recentSearch = { key, query: event.target.value }
            }} />
          </label>
          <label>Reported stage
            <select value={view.stage} onChange={event => updateView({ stage: event.target.value })}>
              <option value="">All stages</option>
              {stages.map(stage => <option key={stage}>{stage}</option>)}
            </select>
          </label>
          <label>Execution
            <select value={view.execution} onChange={event => updateView({ execution: event.target.value })}>
              <option value="">All execution states</option>
              {executions.map(execution => <option key={execution}>{execution}</option>)}
            </select>
          </label>
          <div className="session-work-toggle" role="group" aria-label="Work layout">
            <button type="button" aria-pressed={!view.board} onClick={() => updateView({ board: false })}>List</button>
            <button type="button" aria-pressed={view.board} onClick={() => updateView({ board: true })}>Board</button>
          </div>
        </div>
        <p role="status">{shown.length} of {children.length} shown</p>
        {selected.size > 0 && <div className="session-work-actions" aria-label="Selected children">
          <p>{scoped.length} selected in view · {selected.size - scoped.length} hidden or unavailable · {eligible.size} eligible for archive</p>
          <div className="session-work-action-buttons">
            <button type="button" disabled={!scoped.length} aria-expanded={summaryOpen}
              onClick={() => setSummaryOpen(open => !open)}>Selected summary</button>
            <button type="button" disabled={!scoped.length || busy} onClick={event => {
              trigger.current = event.currentTarget
              setPreview(draftPreview())
            }}>Preview questions</button>
            <button type="button" disabled={!eligible.size || offline || busy || needsRefresh}
              onClick={event => {
                const gate = getArchiveGate(refreshKey)
                if (gate.status !== 'ready' || gate !== archiveGate) return
                trigger.current = event.currentTarget
                setPreview({ kind: 'archive', receipts: [...eligible.values()], gate })
              }}>Review archive</button>
            <button type="button" disabled={busy} onClick={() => updateView({ selected: [] })}>Clear selection</button>
          </div>
          {summaryOpen && scoped.length > 0 && <ul className="session-work-selection-details" aria-label="Selected summary">
            {scoped.map(({ child, stage, execution, claim }) => <li key={child.id}>
              <strong>{child.title || child.id}</strong> · {execution} · {stage === 'Unknown' ? 'Stage unknown' : 'Reported ' + stage}
              <small>{claim?.evidence ?? 'No reported evidence'} {claim && report && <button type="button" className="session-work-link"
                onClick={() => onOpenSource(report.event.seq)}>Source #{report.event.seq}</button>}</small>
              <small>{archiveIssue(child, parentsWithChildren) ?? 'Eligible for archive review'}</small>
            </li>)}
          </ul>}
        </div>}
        {shown.length === 0 ? <p>No children match these filters.</p> : view.board ? (
          <div className="session-work-board">
            {stages.map(stage => {
              const lane = shown.filter(row => row.stage === stage)
              return <section key={stage} aria-label={stage}>
                <h3 data-tone={stageTone[stage]}>{stage} <small>{lane.length}</small></h3>
                <ul>{lane.map(renderRow)}</ul>
              </section>
            })}
          </div>
        ) : (
          <div className="session-work-list">
            <div className="session-work-columns" aria-hidden="true">
              <span>Session</span><span>Execution · Last activity</span><span>Reported stage</span><span>Evidence</span>
            </div>
            <ul aria-label="Child sessions">{shown.map(renderRow)}</ul>
          </div>
        )}
      </>}
      <Dialog open={preview !== null} onOpenChange={open => { if (!open) setPreview(null) }}>
        <DialogContent className="session-work-dialog" onCloseAutoFocus={event => {
          event.preventDefault()
          if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus({ preventScroll: true })
          else scroll.current?.focus({ preventScroll: true })
        }}>
          <DialogTitle>{preview?.kind === 'archive' ? 'Confirm selected archive' : 'Preview questions for the parent'}</DialogTitle>
          {preview?.kind === 'archive' ? <>
            <DialogDescription>
              Archive these {preview.receipts.length} direct {preview.receipts.length === 1 ? 'child' : 'children'}.
              Archiving clears pins, pauses schedules, cancels queued scheduled work, and stops hosted previews where present.
            </DialogDescription>
            <ul className="session-work-selection-details">
              {preview.receipts.map(({ id, title, seq }) => <li key={id}>
                <strong>{title}</strong><small>{id} · Reviewed event sequence {seq}</small>
              </li>)}
            </ul>
            {selected.size > preview.receipts.length && <p>{selected.size - preview.receipts.length} selections are outside this archive scope. Selected summary shows eligibility for visible children.</p>}
            {!canConfirm && <p role="status">Session state changed. Close this preview and review again.</p>}
            <div className="session-work-action-buttons">
              <button type="button" onClick={() => setPreview(null)}>Cancel</button>
              <button type="button" data-tone="danger" disabled={!canConfirm}
                onClick={() => void archive(preview)}>Archive {preview.receipts.length} {preview.receipts.length === 1 ? 'child' : 'children'}</button>
            </div>
          </> : preview?.kind === 'draft' && <>
            <DialogDescription>Preview for {session.title || session.id}. This opens an editable draft for the parent.</DialogDescription>
            <pre>{preview.text}</pre>
            <div className="session-work-action-buttons">
              <button type="button" onClick={() => setPreview(null)}>Cancel</button>
              <button type="button" disabled={preview.ids.join(' ') !== scoped.map(row => row.child.id).join(' ')}
                onClick={() => { setPreview(null); onDraft(preview.text) }}>Open parent draft</button>
            </div>
          </>}
        </DialogContent>
      </Dialog>
    </section>
  )
}
