import { Activity, ArrowRight, ChevronRight, CircleX, Inbox, Layers, MessageCircleQuestion, Plus, ShieldQuestion } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import type { Session } from '@/lib/api'
import { inboxProjection } from '@/lib/inbox'
import { sessionPath } from '@/lib/routes'
import { sessionProjection, type SessionProjection } from '@/lib/session-projection'
import './workspace-home.css'

type WorkspaceHomeProps = {
  mobileNavigation?: ReactNode
  guide?: ReactNode
  guideAction?: ReactNode
  sessions: Session[]
  read: Record<string, number>
  offline: boolean
  loading: boolean
  onOpenSession: (id: string) => void
  onOpenWork: (id: string) => void
  onNewSession: () => void
  onOpenInsights: () => void
}

type HomeSession = {
  session: Session
  projection: SessionProjection
  activity: number | null
  created: number | null
}

const previewLimit = 5
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

function timestamp(value: string | null | undefined) {
  if (!value) return null
  const date = Date.parse(value)
  return Number.isFinite(date) ? date : null
}

function compareByCreation(a: HomeSession, b: HomeSession) {
  return (b.created ?? -Infinity) - (a.created ?? -Infinity) || a.session.id.localeCompare(b.session.id)
}

function title(session: Session) {
  return session.title.trim() || 'Untitled session'
}

export function WorkspaceHome({ mobileNavigation, guide, guideAction,
  sessions, read, offline, loading, onOpenSession, onOpenWork, onNewSession, onOpenInsights,
}: WorkspaceHomeProps) {
  const heading = useId()
  const { requests, outcomes } = inboxProjection(sessions, read)
  const active = [...new Map(sessions.map(session => [session.id, session])).values()]
    .filter(session => !session.archived_at)
  const rows = active.map(session => {
    const projection = sessionProjection(session, read)
    return { session, projection, activity: timestamp(projection.lastActivityAt), created: timestamp(session.created_at) }
  }).sort(compareByCreation)
  const byID = new Map(rows.map(row => [row.session.id, row]))
  const parentIDs = new Set(active.map(session => session.parent_session_id))
  const requestByID = new Map(requests.map(request => [request.session.id, request]))
  const outcomeIDs = new Set(outcomes.map(session => session.id))
  const running = rows.filter(row => row.projection.execution === 'running')
  const recent = rows.filter(row => row.activity !== null)
    .sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0) || compareByCreation(a, b))
  const continuing = [...recent, ...rows.filter(row => row.activity === null)]
    .filter(({ session, projection }) => projection.execution !== 'running' &&
      !requestByID.has(session.id) && !outcomeIDs.has(session.id))
    .slice(0, previewLimit)

  function row(item: HomeSession, label: string, tone: 'request' | 'failed' | 'running' | 'neutral',
    { time = item.activity, timeLabel = 'Last activity', work = true, icon: Icon }:
    { time?: number | null; timeLabel?: string; work?: boolean; icon?: typeof Inbox } = {}) {
    const { session } = item
    const parent = session.parent_session_id ? byID.get(session.parent_session_id)?.session : undefined
    const displayTime = time === null ? null : dateFormat.format(time)
    const canOpenWork = work && ((session.child_count ?? 0) > 0 || parentIDs.has(session.id))
    return (
      <li key={session.id} className="workspace-home-row">
        <a
          className="workspace-home-session"
          href={sessionPath(session.id)}
          onClick={event => {
            if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            onOpenSession(session.id)
          }}
        >
          {Icon && <Icon className={Icon === Inbox ? 'unread-icon' : undefined} data-tone={tone} aria-hidden="true" />}
          <span className="workspace-home-session-text">
            <span className="workspace-home-title">{title(session)}</span>
            <span className="workspace-home-meta">
              <span data-tone={tone}>{label}</span>
              {session.parent_session_id && <span>{parent ? `Child of ${title(parent)}` : 'Child session'}</span>}
            </span>
          </span>
          {time !== null && <time dateTime={new Date(time).toISOString()} aria-label={`${timeLabel} · ${displayTime}`}>
            {displayTime}
          </time>}
          <ChevronRight aria-hidden="true" />
        </a>
        {canOpenWork && (
          <Button type="button" variant="ghost" aria-label={`Open Work for ${title(session)}`} onClick={() => onOpenWork(session.id)}>
            <Layers aria-hidden="true" /> Work
          </Button>
        )}
      </li>
    )
  }

  const waitingRows = rows.flatMap(item => {
    const request = requestByID.get(item.session.id)
    if (!request) return []
    return row(item, request.label, 'request', {
      icon: request.approvals ? ShieldQuestion : MessageCircleQuestion,
    })
  })
  const outcomeRows = rows.filter(({ session }) => outcomeIDs.has(session.id)).map(item => {
    const failed = item.projection.execution === 'failed'
    const completed = timestamp(item.session.completed_at)
    return row(item, failed ? 'Run failed' : completed !== null ? 'Run ended' : 'Session idle',
      failed ? 'failed' : 'neutral', {
        time: completed ?? item.activity,
        timeLabel: completed !== null ? 'Completion' : 'Last activity',
        icon: failed ? CircleX : Inbox,
      })
  })
  const runningRows = running.map(item => row(item, 'Running', 'running', { icon: Activity }))

  return (
    <section className="workspace-home" aria-labelledby={heading}>
      <div className="workspace-home-content">
        <header className="workspace-home-header">
          <div className="flex items-center gap-2">{mobileNavigation}<h1 id={heading}>Home</h1></div>
          <div className="workspace-home-actions">
            {guideAction}
            <Button type="button" variant="ghost" disabled={offline} onClick={onOpenInsights}>
              <Activity aria-hidden="true" /> Insights
            </Button>
            <Button type="button" disabled={offline} onClick={onNewSession}>
              <Plus aria-hidden="true" /> New session
            </Button>
          </div>
        </header>

        {offline ? (
          <p role="status" className="workspace-home-status">
            {rows.length ? 'Offline · Showing last known activity' : 'Offline · No saved sessions available'}
          </p>
        ) : loading ? (
          <p role="status" className="workspace-home-status">Loading sessions…</p>
        ) : null}

        {guide}
        {rows.length > 0 ? (
          <>
            <HomeSection label="Waiting for you" count={requests.length}
              empty={offline ? 'No cached requests' : loading ? undefined : 'No pending requests'}>
              {waitingRows}
            </HomeSection>
            <HomeSection label="Running work" count={running.length}
              empty={offline ? 'No cached running sessions' : loading ? undefined : 'No sessions running'}>
              {runningRows}
            </HomeSection>
            <HomeSection label="Unread outcomes" unread count={outcomes.length}
              empty={offline ? 'No cached unread outcomes' : loading ? undefined : 'No unread outcomes'}>
              {outcomeRows}
            </HomeSection>
            <HomeSection label="Continue working" empty={loading && !offline ? undefined : 'No other sessions to continue'}>
              {continuing.map(item => {
                const failed = item.projection.execution === 'failed'
                return row(item, failed ? 'Run failed' : 'Idle', failed ? 'failed' : 'neutral')
              })}
            </HomeSection>
            <HomeSection label="Recent activity" empty={loading && !offline ? undefined : 'No recent activity available'}>
              {recent.slice(0, previewLimit).map(item => row(item, 'Last activity', 'neutral', { work: false }))}
            </HomeSection>
          </>
        ) : !offline && !loading && !guide ? (
          <div className="workspace-home-empty">
            <Inbox aria-hidden="true" />
            <h2>No sessions yet</h2>
            <p>Start a session to give an agent a task.</p>
            <Button type="button" variant="outline" onClick={onNewSession}>
              Start a session <ArrowRight aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  )
}

function HomeSection({ label, count, empty, children, unread }: {
  unread?: boolean
  label: string
  count?: number
  empty?: string
  children: ReactNode[]
}) {
  const id = useId()
  if (!children.length && !empty) return null
  return (
    <section className="workspace-home-section" aria-labelledby={id}>
      <h2>
        <span id={id}>{label}</span>
        {!!count && <span className={unread ? 'workspace-home-count unread-count' : 'workspace-home-count'}>{count}</span>}
      </h2>
      {children.length ? <ul>{children}</ul> : <p>{empty}</p>}
    </section>
  )
}
