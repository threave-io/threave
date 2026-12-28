import { useLayoutEffect, useRef, useState } from 'react'
import type { AgentEvent, Session } from '@/lib/api'
import { sessionProjection } from '@/lib/session-projection'
import { latestWorkReport, type ReportStage } from '@/lib/work-report'
import './session-work.css'

type SessionWorkProps = {
  session: Session
  sessions: Session[]
  events: AgentEvent[]
  read: Record<string, number>
  offline: boolean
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
    return {
      board: saved.board === true,
      stage: stages.includes(saved.stage) ? String(saved.stage) : '',
      execution: executions.includes(saved.execution) ? String(saved.execution) : '',
      scroll: Number.isFinite(saved.scroll) ? Math.max(0, saved.scroll) : 0,
    }
  } catch {
    return { board: false, stage: '', execution: '', scroll: 0 }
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

function Time({ value }: { value?: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value))) return <>Unknown time</>
  return <time dateTime={value} title={value}>{new Date(value).toLocaleString()}</time>
}

export function SessionWork(props: SessionWorkProps) {
  return <WorkView key={props.session.id} {...props} />
}

function WorkView({ session, sessions, events, read, offline, onOpenChild, onOpenSource }: SessionWorkProps) {
  const key = 'threave:work:' + session.id
  const [view, setView] = useState(() => loadView(key))
  const [query, setQuery] = useState(() => recentSearch?.key === key ? recentSearch.query : '')
  const scroll = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = loadView(key).scroll
  }, [key])

  function updateView(changes: Partial<typeof view>) {
    const next = { ...view, scroll: scroll.current?.scrollTop ?? 0, ...changes }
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
  const reported = rows.filter(row => row.stage !== 'Unknown').length
  const candidates = rows.filter(row => row.claim?.stage === 'Deployed' && row.claim.advice === 'Archive').length

  function renderRow({ child, claim, projection, stage, execution }: typeof rows[number]) {
    const approvals = projection.pendingPermissionCount ?? 0
    const hasRequest = approvals > 0 || projection.pendingInput === true
    return (
      <li className="session-work-row" key={child.id}>
        <div>
          <button type="button" className="session-work-link" onClick={() => {
            saveView(key, { ...view, scroll: scroll.current?.scrollTop ?? 0 })
            onOpenChild(child.id)
          }}>{child.title || child.id}</button>
          {claim?.label && claim.label !== child.id && <small className="session-work-id">{claim.label}</small>}
          <small className="session-work-id">{child.id}</small>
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
    <section className="session-work" aria-label="Session work" ref={scroll}
      onScroll={event => saveView(key, { ...view, scroll: event.currentTarget.scrollTop })}>
      <header>
        <h2>Work</h2>
        {offline && <p role="status">Offline. Showing the last loaded session data.</p>}
        <p>{children.length} loaded · {reported} with a reported stage · {rows.length - reported} unknown · {candidates} reported archive {candidates === 1 ? 'candidate' : 'candidates'}</p>
        {report ? <p>Parent report · <Time value={report.event.created_at} /> · <button type="button" className="session-work-link"
          onClick={() => onOpenSource(report.event.seq)}>Open source #{report.event.seq}</button></p> : <p>No parent work report in the loaded conversation.</p>}
      </header>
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
    </section>
  )
}
