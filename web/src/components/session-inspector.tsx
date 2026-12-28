import {
  ArrowUpRight, ChevronRight, CircleCheck, CircleX, FileCode2, Folder, MessageCircleQuestion,
  MessageSquare, ShieldQuestion, SquareTerminal,
} from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentEvent, Session, WorkspaceGitChange, WorkspaceGitSummary } from '@/lib/api'
import { appendEvents, groupEvents, isTransientEvent } from '@/lib/events'
import { pendingSessionRequests, recentSessionActivity, type SessionActivityItem } from '@/lib/session-projection'
import { splitSessionTitle } from '@/lib/session-title'
import { toolSummary } from '@/lib/tool-summary'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import './session-inspector.css'

export type InspectorContext = {
  sessions: Session[]
  read: Record<string, number>
  git: WorkspaceGitSummary | null
  onOpenRequest: (id: string) => void
  onOpenPath: (path: string) => void
  onShowFiles: () => void
}

type Props = {
  session: Session
  events: AgentEvent[]
  visibleEvents: AgentEvent[]
  context: InspectorContext
  offline: boolean
  onSelectSeq?: (seq: number) => void
  actions: ReactNode
}

export function SessionInspector({ session, events, visibleEvents, context, offline, onSelectSeq, actions }: Props) {
  const requests = useMemo(() => {
    const related = context.sessions.filter(item => item.id === session.id || item.parent_session_id === session.id)
    return pendingSessionRequests(related, context.read)
  }, [context.sessions, context.read, session.id])
  const activity = useMemo(() => recentSessionActivity(session, events, 6), [session, events])
  const recent = activity.items.filter((item, index, items) =>
    !(item.event.type === 'agent.message.completed' && items[index - 1]?.event.type === 'agent.run.completed')
  ).slice(0, 5)

  return (
    <>
      {requests.length > 0 && (
        <section aria-label="Waiting for you" className="inspector-section">
          <h3>Waiting for you <span className="request-count">{requests.length}</span></h3>
          {offline && <p className="inspector-note">Last known requests · offline</p>}
          <div className="request-list">
            {requests.map(({ session: item, label, approvals }) => {
              const { ticket, label: name } = splitSessionTitle(item.title)
              const Icon = approvals ? ShieldQuestion : MessageCircleQuestion
              return (
                <button key={item.id} type="button" title={item.title} disabled={offline}
                  aria-label={label + ' · ' + item.title} onClick={() => context.onOpenRequest(item.id)}>
                  <Icon/>
                  <span>
                    <span className="truncate block">{ticket && ticket + ' · '}{name}</span>
                    <small>{label}</small>
                  </span>
                  <ChevronRight/>
                </button>
              )
            })}
          </div>
        </section>
      )}
      <RecentActivity session={session} items={recent} events={events} visibleEvents={visibleEvents}
        onSelectSeq={onSelectSeq} lagging={activity.lagging === true} actions={actions} />
      <ChangedFiles session={session} context={context} events={events} offline={offline}/>
    </>
  )
}

function formatTime(iso: string) {
  const when = new Date(iso)
  if (!Number.isFinite(when.getTime())) return '—'
  return when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

type Disclosure = { sources: AgentEvent[], index: number }

function RecentActivity({ session, items, events, visibleEvents, onSelectSeq, lagging, actions }:
  Pick<Props, 'session' | 'events' | 'visibleEvents' | 'onSelectSeq' | 'actions'> &
  { items: SessionActivityItem[], lagging: boolean }) {
  // Hold the exact source clicked even as new events arrive or the tail evicts
  // old entries. This component is keyed by the selected session.
  const [disclosure, setDisclosure] = useState<Disclosure | null>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  function show(button: HTMLButtonElement, sources: AgentEvent[]) {
    if (!sources.length) return
    opener.current = button
    setDisclosure({ sources, index: sources.length - 1 })
  }
  const current = disclosure?.sources[disclosure.index]
  return (
    <section className="inspector-section" aria-label="Recent activity">
      <div className="inspector-heading"><h3>Recent activity</h3>{actions}</div>
      {lagging && <p className="inspector-note">Showing the last loaded activity</p>}
      {!items.length && <p className="inspector-note">No recent activity</p>}
      <div className="recent-activity">
        {items.map(item => {
          const { event, label, failed } = item
          const tool = event.type.startsWith('tool.call.')
          const Icon = failed ? CircleX : tool ? SquareTerminal : event.type === 'agent.run.completed' ? CircleCheck : MessageSquare
          const text = tool && !failed && event.type === 'tool.call.completed' ? toolSummary(label) : label
          return (
            <button key={event.seq} type="button" data-failed={failed || undefined} title={label}
              onClick={e => show(e.currentTarget, item.sources ?? [event])}>
              <Icon/><span className="truncate">{failed && tool ? 'Failed · ' : ''}{text}</span>
              <time dateTime={event.created_at}>{formatTime(event.created_at)}</time>
            </button>
          )
        })}
      </div>
      {(events.length > 0 || visibleEvents.length > 0) &&
        <button type="button" className="inspector-link" onClick={e => {
          const raw = appendEvents(visibleEvents, events).filter(item => item.session_id === session.id && !isTransientEvent(item))
          show(e.currentTarget, raw)
        }}>View raw activity <ArrowUpRight/></button>}
      <Dialog open={!!current} onOpenChange={open => { if (!open) setDisclosure(null) }}>
        <DialogContent className="flex max-h-[85dvh] min-w-0 max-w-3xl flex-col overflow-hidden"
          onCloseAutoFocus={event => {
            if (opener.current?.isConnected) {
              event.preventDefault()
              opener.current.focus()
            }
          }}>
          <DialogHeader className="pr-6 text-left">
            <DialogTitle>Raw activity</DialogTitle>
            <DialogDescription className="break-words">{session.title} · Loaded session events</DialogDescription>
          </DialogHeader>
          {current && disclosure && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" disabled={disclosure.index === 0}
                  onClick={() => setDisclosure({ ...disclosure, index: disclosure.index - 1 })}>Previous</Button>
                <Button size="sm" variant="outline" disabled={disclosure.index >= disclosure.sources.length - 1}
                  onClick={() => setDisclosure({ ...disclosure, index: disclosure.index + 1 })}>Next</Button>
                <span role="status" className="text-xs tabular-nums text-muted-foreground">{disclosure.index + 1} of {disclosure.sources.length}</span>
              </div>
              <div className="break-all font-mono text-sm">#{current.seq} · {current.type}</div>
              <pre key={current.seq} tabIndex={0} className="min-h-0 overflow-auto rounded-md border bg-muted p-3 font-mono text-[length:var(--text-code)] leading-relaxed whitespace-pre-wrap break-all select-text">
                {JSON.stringify(current, null, 2)}
              </pre>
              {onSelectSeq && <Button className="self-start" onClick={() => {
                setDisclosure(null)
                onSelectSeq(current.seq)
              }}>Open in conversation <ArrowUpRight/></Button>}
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

const statusMarks: Record<string, string> = {
  modified: 'M', untracked: '?', added: 'A', deleted: 'D', renamed: 'R', copied: 'C', conflicted: '!',
}

function ChangedFiles({ session, context, events, offline }: Pick<Props, 'session' | 'context' | 'events' | 'offline'>) {
  const { git, onOpenPath, onShowFiles } = context
  const [expanded, setExpanded] = useState(false)
  const known = !offline && git && !git.status_unavailable
  const count = known ? git.added + git.modified + git.deleted : null
  // An older API only carries totals. A past edit is never a Git status.
  const edits = useMemo(() => {
    if (!known || git.changes || count === 0) return []
    const latest = groupEvents(events.filter(event => event.session_id === session.id)).filter(group => group.kind === 'file-change' && group.status === 'completed').at(-1)
    return latest?.paths.map(path => ({ path, status: 'edited' })) ?? []
  }, [known, git, count, events, session.id])
  const paths: WorkspaceGitChange[] = (known && git.changes) || edits
  const visible = expanded ? paths : paths.slice(0, 5)
  return (
    <section className="inspector-section" aria-label="Workspace changes">
      <h3>Changed files {count !== null && <span className="file-count">{count}</span>}</h3>
      {offline ? <p className="inspector-note">Git unavailable offline</p>
        : !known ? <p className="inspector-note">Git status unavailable</p>
          : !count ? <p className="inspector-note">Working tree clean</p>
            : !git.changes && <p className="inspector-note">{edits.length ? 'Recent session edits · Git paths unavailable' : 'Git paths unavailable'}</p>}
      <div className="inspector-files">
        {visible.map(({ path, status, directory }) => {
          const name = path === '.' ? 'Workspace' : path.split('/').at(-1)
          const Icon = directory ? Folder : FileCode2
          const canOpen = !directory && status !== 'deleted' && path.trim() === path && !/[\\]|:\d+(?::\d+)?$/.test(path)
          return <button key={path} type="button" disabled={!canOpen || offline}
            aria-label={path + ' · ' + status} title={path + ' · ' + status} onClick={() => onOpenPath(path)}>
            <Icon/><span className="truncate">{name}</span>
            <b data-status={status}>{statusMarks[status]}</b>
          </button>
        })}
      </div>
      {paths.length > 5 && <button className="inspector-link" type="button" onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show fewer' : 'Show all ' + paths.length + ' listed changes'}</button>}
      {known && git.changes_truncated && <p className="inspector-note">Showing the first {paths.length} changes</p>}
      {known && !paths.length && count !== 0 && <button className="inspector-link" type="button" onClick={onShowFiles}>Browse files <ArrowUpRight/></button>}
    </section>
  )
}
