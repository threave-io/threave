import * as ContextMenu from '@radix-ui/react-context-menu'
import { Archive, Bell, BellOff, BookOpen, CheckCheck, ChevronDown, ChevronRight, ChevronsDownUp, FolderInput, GitBranch, LayoutDashboard, MessageSquare, Pin, Plus, RotateCcw, Search, SquarePen } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useSessionGroupPreference } from '@/hooks/use-session-group-preference'
import { agentLabels, type Session } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { StatusBadge } from '@/components/status-badge'
import { sessionProjection } from '@/lib/session-projection'
import { splitSessionTitle } from '@/lib/session-title'
import { cn } from '@/lib/utils'
import './session-list.css'

export type SubagentAction = 'read' | 'archive'

type Props = {
  sessions: Session[]
  selectedSessionID: string | null
  errorSessionIDs?: ReadonlySet<string>
  lastSeenSeqBySession?: Record<string, number>
  loading?: boolean
  onSelect: (sessionID: string) => void
  mutingSessionIDs?: ReadonlySet<string>
  onMuteChange?: (sessionID: string, muted: boolean) => void
  pinningSessionIDs?: ReadonlySet<string>
  onPinChange?: (sessionID: string, pinned: boolean) => void
  creatingChildSessionIDs?: ReadonlySet<string>
  onCreateChild?: (sessionID: string) => void
  onMove?: (sessionID: string) => void
  archivingSessionID?: string | null
  onSubagents?: (parent: Session, action: SubagentAction) => void
  onArchive?: (sessionID: string) => void
  overviewSelected?: boolean
  onOverview?: () => void
  userSkillsSelected?: boolean
  onUserSkills?: () => void
  onSearch?: () => void
  onCreate: () => void
  createDisabled?: boolean
  notificationAction?: ReactNode
  appMenuAction?: ReactNode
  variant?: 'full' | 'embedded' | 'integrated'
}

export function SessionList({
  sessions,
  selectedSessionID,
  errorSessionIDs = new Set(),
  lastSeenSeqBySession = {},
  loading = false,
  onSelect,
  mutingSessionIDs = new Set(),
  onMuteChange,
  pinningSessionIDs = new Set(),
  onPinChange,
  creatingChildSessionIDs = new Set(),
  onCreateChild,
  onMove,
  archivingSessionID = null,
  onSubagents,
  onArchive,
  overviewSelected = false,
  onOverview,
  userSkillsSelected = false,
  onUserSkills,
  onSearch,
  onCreate,
  createDisabled = false,
  notificationAction,
  appMenuAction,
  variant = 'full',
}: Props) {
  const showHeader = variant === 'full'
  const { collapsedSessionIDs, toggleSessionGroup, collapseSessionGroups } = useSessionGroupPreference()
  const treeRows = buildSessionTreeRows(sessions, collapsedSessionIDs, errorSessionIDs, lastSeenSeqBySession)

  const shortcuts = new Map(sessions.slice(0, 5).map((session, index) => [session.id, String(index + 1)]))
  const parentIDs = new Set(sessions.map(session => session.parent_session_id))
  const parents = sessions.filter(session => parentIDs.has(session.id)).map(session => session.id)
  const showShortcuts = useShortcutModifier()

  return (
    <aside
      data-shortcuts={showShortcuts || undefined}
      aria-label="Sessions"
      className={cn(
        'session-sidebar flex h-full w-full min-h-0 min-w-0 flex-col',
        variant !== 'embedded' ? 'command-sidebar border-r border-border/70' : 'bg-transparent',
      )}
    >
      {showHeader ? (
        <div className="flex items-center justify-between gap-3 border-b border-border/70 p-4">
          <button
            type="button"
            aria-label="Open home"
            onClick={onOverview}
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src="/icon.svg" alt="Threave" className="sidebar-logo-mark h-9 w-9 shrink-0" />
          </button>
          <div className="flex shrink-0 items-center gap-2">
            {notificationAction}
            {appMenuAction}
            <Button
              aria-label="Create session"
              size="icon"
              disabled={createDisabled}
              onClick={onCreate}
              className="shadow-sm"
            >
              <Plus />
            </Button>
          </div>
        </div>
      ) : null}

      {variant !== 'integrated' && <div className="border-b border-border/70 p-2.5">
        <button
          type="button"
          onClick={onOverview}
          aria-keyshortcuts={navigationShortcuts('O')}
          aria-current={overviewSelected ? 'page' : undefined}
          className={cn(
            'group flex h-10 w-full items-center gap-2.5 rounded-md border border-transparent px-2.5 py-2 text-left text-sm font-medium transition-colors hover:border-border/70 hover:bg-background/54 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            overviewSelected && 'border-primary/30 bg-background/80 shadow-sm',
          )}
        >
          <LayoutDashboard className="size-4 text-muted-foreground" />
          <span className="flex-1">Home</span>
          <ShortcutReveal shortcut="O" />
        </button>
        <button
          type="button"
          onClick={onUserSkills}
          aria-keyshortcuts={navigationShortcuts('S')}
          aria-current={userSkillsSelected ? 'page' : undefined}
          className={cn(
            'group mt-0.5 flex h-10 w-full items-center gap-2.5 rounded-md border border-transparent px-2.5 py-2 text-left text-sm font-medium transition-colors hover:border-border/70 hover:bg-background/54 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            userSkillsSelected && 'border-primary/30 bg-background/80 shadow-sm',
          )}
        >
          <BookOpen className="size-4 text-muted-foreground" />
          <span className="flex-1">User skills</span>
          <ShortcutReveal shortcut="S" />
        </button>
        <button
          type="button"
          aria-keyshortcuts={navigationShortcuts('K')}
          aria-label="Search"
          disabled={!onSearch}
          onClick={onSearch}
          className="group mt-0.5 flex h-10 w-full items-center gap-2.5 rounded-md border border-transparent px-2.5 py-2 text-left text-sm font-medium transition-colors hover:border-border/70 hover:bg-background/54 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        >
          <Search className="size-4 text-muted-foreground" />
          <span className="flex-1">Search</span>
          <ShortcutReveal shortcut="K" />
        </button>
      </div>}

      <div className="flex h-10 shrink-0 items-center gap-1 px-3 text-muted-foreground">
        <h2 className="mr-auto pl-1 text-[11px] font-semibold uppercase tracking-widest">Sessions</h2>
        {parents.length > 0 && (
          <button
            type="button"
            aria-label="Collapse all sessions"
            title="Collapse all sessions"
            className="grid size-7 place-items-center rounded hover:text-foreground disabled:opacity-40"
            disabled={!treeRows.some(row => row.hasChildren && !collapsedSessionIDs.has(row.session.id))}
            onClick={() => collapseSessionGroups(parents)}
          >
            <ChevronsDownUp className="size-4" aria-hidden="true" />
          </button>
        )}
        {variant === 'integrated' && (
          <button type="button" aria-label="Create session" title="New session" disabled={createDisabled} onClick={onCreate}
            className="grid size-7 place-items-center rounded hover:bg-muted hover:text-foreground disabled:opacity-40">
            <SquarePen className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
      <ScrollArea className="flex-1">
        {loading && sessions.length === 0 ? (
          <div className="flex h-full min-h-40 items-center justify-center p-4 text-sm text-muted-foreground">
            Loading sessions...
          </div>
        ) : sessions.length === 0 ? (
          <div className="p-4 text-sm text-muted-foreground">No sessions yet.</div>
        ) : (
          <div className="session-list-rows px-2 pb-2">
            {treeRows.map(({ session, depth, hasChildren, childCount, branches, summary }) => (
              <SessionRow
                key={session.id}
                session={session}
                shortcut={shortcuts.get(session.id)}
                branches={branches}
                summary={summary}
                selected={selectedSessionID === session.id}
                hasError={errorSessionIDs.has(session.id)}
                attention={sessionProjection(session, lastSeenSeqBySession).attention}
                mutePending={mutingSessionIDs.has(session.id)}
                onMuteChange={onMuteChange ? () => onMuteChange(session.id, !session.muted) : undefined}
                pinPending={pinningSessionIDs.has(session.id)}
                childCreatePending={creatingChildSessionIDs.has(session.id)}
                archivePending={archivingSessionID === session.id}
                onSelect={() => onSelect(session.id)}
                onPinChange={onPinChange ? (pinned) => onPinChange(session.id, pinned) : undefined}
                onCreateChild={onCreateChild ? () => onCreateChild(session.id) : undefined}
                onMove={onMove ? () => onMove(session.id) : undefined}
                onSubagents={onSubagents}
                onArchive={onArchive ? () => onArchive(session.id) : undefined}
                depth={depth}
                hasChildren={hasChildren}
                childCount={childCount}
                expanded={!collapsedSessionIDs.has(session.id)}
                onToggle={() => toggleSessionGroup(session.id)}
              />
            ))}
          </div>
        )}
      </ScrollArea>
    </aside>
  )
}

function SessionRow({
  session,
  shortcut,
  selected,
  hasError,
  attention,
  mutePending,
  onMuteChange,
  pinPending,
  childCreatePending,
  archivePending,
  onSelect,
  onPinChange,
  onCreateChild,
  onMove,
  onSubagents,
  onArchive,
  depth,
  branches,
  summary,
  hasChildren,
  childCount,
  expanded,
  onToggle,
}: {
  session: Session
  shortcut?: string
  selected: boolean
  hasError: boolean
  attention: ReturnType<typeof sessionProjection>['attention']
  mutePending: boolean
  onMuteChange?: () => void
  pinPending: boolean
  childCreatePending: boolean
  archivePending: boolean
  onSelect: () => void
  onPinChange?: (pinned: boolean) => void
  onCreateChild?: () => void
  onMove?: () => void
  onSubagents?: Props['onSubagents']
  onArchive?: () => void
  depth: number
  branches: boolean[]
  summary?: ReturnType<typeof summarizeHiddenSessions>
  hasChildren: boolean
  childCount: number
  expanded: boolean
  onToggle: () => void
}) {
  const title = session.title || 'Untitled session'
  const { ticket, label } = splitSessionTitle(title)
  const exception = attention === 'pending-permission' ? 'Needs approval'
    : attention === 'pending-input' ? 'Needs input'
      : session.status === 'failed' ? 'Run failed' : hasError ? 'Session error' : ''
  const pinned = Boolean(session.pinned_at)
  const archived = Boolean(session.archived_at)
  const provider = agentLabels[session.agent_type]
  const timestamp = session.last_activity_at || session.updated_at
  const recency = timestamp && Number.isFinite(Date.parse(timestamp))
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp))
    : ''
  const recencyLabel = session.last_activity_at ? 'Last activity' : 'Last updated'

  function openMenuAtRow(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
    event.preventDefault()
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    event.currentTarget.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: left,
      clientY: bottom,
    }))
  }


  const row = (
    <div
      data-session-id={session.id}
      data-parent-session-id={session.parent_session_id || undefined}
      data-lineage-depth={depth}
      data-pinned={pinned ? 'true' : undefined}
      className="session-row"
      data-archived={archived || undefined}
      data-exception={exception ? (exception.startsWith('Needs') ? 'waiting' : 'error') : undefined}
      style={{ '--depth': depth } as CSSProperties}
    >
      {branches.map((continues, level) => {
        const direct = level === depth - 1
        if (!direct && !continues) return null
        return (
          <span
            key={level}
            aria-hidden="true"
            className={cn('session-guide', direct && 'branch', !continues && 'last')}
            style={{ '--level': level } as CSSProperties}
          />
        )
      })}
      {hasChildren ? (
        <button
          type="button"
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${title}`}
          aria-expanded={expanded}
          title={summary?.label}
          aria-description={summary?.label}
          onClick={onToggle}
          className="session-disclosure"
        >
          <span className="session-chevron" aria-hidden="true">
            {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </span>
        </button>
      ) : null}
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        aria-label={archived ? `${title} archived` : title}
        aria-description={[exception, provider, session.muted && 'Muted', childCount && (childCount + ' children'), 'Session menu: Shift+F10'].filter(Boolean).join(' · ')}
        aria-keyshortcuts={[shortcut && navigationShortcuts(shortcut), 'Shift+F10'].filter(Boolean).join(' ')}
        onKeyDown={openMenuAtRow}
        className="session-select"
        title={[title, provider, recency && `${recencyLabel}: ${recency}`].filter(Boolean).join(' · ')}
      >
        <span className="session-status" title={summary?.label}>
          <StatusBadge className="size-full" status={session.status} attention={attention} hasError={hasError} />
          {summary && <span aria-hidden="true" className="session-child-status" data-state={summary.state} />}
        </span>
        <span className="session-identity">
          {ticket && <span className="session-ticket">{ticket}</span>}
          <span className="session-name">
            <span className="truncate">{label}</span>
            {exception && <span className="session-exception">{exception}</span>}
          </span>
          {childCount > 0 && <span className="session-child-count">{childCount}</span>}
          {session.muted && (
            <span title="Session muted" aria-label="Session muted" role="img" className="shrink-0">
              <BellOff className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </span>
          )}
        </span>
        {shortcut && <ShortcutReveal shortcut={shortcut} />}
      </button>
      {!archived && (pinned || onPinChange) ? (
        <button
          type="button"
          aria-label={onPinChange ? (pinned ? 'Unpin session' : 'Pin session') : 'Pinned session'}
          title={onPinChange ? (pinned ? `Unpin ${title}` : `Pin ${title} to top`) : `${title} is pinned`}
          disabled={pinPending || !onPinChange}
          onClick={() => onPinChange?.(!pinned)}
          aria-pressed={pinned}
          className="session-pin"
        >
          <Pin className={cn('size-4', pinned && 'fill-primary/20')} />
        </button>
      ) : null}
    </div>
  )

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{row}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          collisionPadding={12}
          aria-label="Session menu"
          className="z-50 max-h-(--radix-context-menu-content-available-height) w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
        >
          <ContextMenu.Label className="space-y-0.5 px-2.5 py-2 text-xs text-muted-foreground">
            <div className="wrap-anywhere text-sm font-medium text-popover-foreground">{title}</div>
            <div className="session-host">{provider}{session.muted ? ' · Muted' : ''}</div>
            {recency && <div>{recencyLabel} <time dateTime={timestamp}>{recency}</time></div>}
            {shortcut && <div>Open session <kbd>{isMac() ? '⌘' : 'Ctrl '}{shortcut}</kbd></div>}
          </ContextMenu.Label>
          <ContextMenu.Separator className="my-1 h-px bg-border/70" />
          <ContextMenu.Item onSelect={onSelect} className={contextMenuItemClass}>
            <MessageSquare className="size-4 text-muted-foreground" aria-hidden="true" />
            Open
          </ContextMenu.Item>
          {onCreateChild && <ContextMenu.Item
            disabled={archived || childCreatePending}
            onSelect={onCreateChild}
            className={contextMenuItemClass}
          >
            <GitBranch className="size-4 text-muted-foreground" aria-hidden="true" />
            {childCreatePending ? 'Creating child…' : 'New child session'}
          </ContextMenu.Item>}
          {onMove && <ContextMenu.Item onSelect={onMove} className={contextMenuItemClass}>
            <FolderInput className="size-4 text-muted-foreground" aria-hidden="true" />
            Move under parent…
          </ContextMenu.Item>}
          {onMuteChange && !archived ? (
            <ContextMenu.Item disabled={mutePending} onSelect={onMuteChange} className={contextMenuItemClass}>
              {session.muted
                ? <Bell className="size-4 text-muted-foreground" aria-hidden="true" />
                : <BellOff className="size-4 text-muted-foreground" aria-hidden="true" />}
              {session.muted ? 'Unmute session' : 'Mute session'}
            </ContextMenu.Item>
          ) : null}
          {onPinChange && !archived ? (
            <ContextMenu.Item
              disabled={pinPending}
              onSelect={() => onPinChange(!pinned)}
              className={contextMenuItemClass}
            >
              <Pin className={cn('size-4 text-muted-foreground', pinned && 'fill-current')} aria-hidden="true" />
              {pinPending ? 'Updating pin…' : pinned ? 'Unpin session' : 'Pin session'}
            </ContextMenu.Item>
          ) : null}
          {onSubagents && !archived && (hasChildren || (session.child_count ?? 0) > 0) && (
            <>
              <ContextMenu.Separator className="my-1 h-px bg-border/70" />
              <ContextMenu.Item className={contextMenuItemClass} onSelect={() => onSubagents(session, 'read')}>
                <CheckCheck className="size-4" aria-hidden="true" />
                Mark all subagents as read…
              </ContextMenu.Item>
              <ContextMenu.Item className={cn(contextMenuItemClass, 'text-destructive focus:text-destructive')}
                onSelect={() => onSubagents(session, 'archive')}>
                <Archive className="size-4" aria-hidden="true" />
                Archive all subagents…
              </ContextMenu.Item>
            </>
          )}
          {onArchive ? (
            <>
              <ContextMenu.Separator className="my-1 h-px bg-border/70" />
              <ContextMenu.Item
                disabled={archivePending || (!archived && session.status === 'running')}
                onSelect={onArchive}
                className={cn(contextMenuItemClass, !archived && 'text-destructive focus:text-destructive')}
              >
                {archived ? (
                  <RotateCcw className="size-4 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <Archive className="size-4" aria-hidden="true" />
                )}
                {archivePending ? (archived ? 'Restoring…' : 'Archiving…') : archived ? 'Restore session' : 'Archive session…'}
              </ContextMenu.Item>
            </>
          ) : null}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

const contextMenuItemClass =
  'flex min-h-10 cursor-default select-none items-center gap-3 rounded-md px-2.5 py-2 text-sm outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'

type SessionTreeRow = {
  session: Session
  depth: number
  branches: boolean[]
  summary?: ReturnType<typeof summarizeHiddenSessions>
  hasChildren: boolean
  childCount: number
}

function buildSessionTreeRows(
  sessions: Session[],
  collapsed: ReadonlySet<string>,
  errors: ReadonlySet<string>,
  lastSeen: Record<string, number>,
) {
  const byID = new Map(sessions.map((session) => [session.id, session]))
  const children = new Map<string, Session[]>()
  const roots: Session[] = []
  for (const session of sessions) {
    if (session.parent_session_id && byID.has(session.parent_session_id)) {
      const siblings = children.get(session.parent_session_id) ?? []
      siblings.push(session)
      children.set(session.parent_session_id, siblings)
    } else {
      roots.push(session)
    }
  }
  const rows: SessionTreeRow[] = []
  const visited = new Set<string>()
  const visit = (session: Session, branches: boolean[]) => {
    if (visited.has(session.id)) return
    visited.add(session.id)
    const descendants = children.get(session.id) ?? []
    const summary = collapsed.has(session.id) && descendants.length
      ? summarizeHiddenSessions(descendants, children, errors, lastSeen)
      : undefined
    rows.push({ session, branches, depth: branches.length, hasChildren: descendants.length > 0, childCount: descendants.length, summary })
    if (!collapsed.has(session.id)) {
      descendants.forEach((child, index) => visit(child, [...branches, index < descendants.length - 1]))
    }
  }
  roots.forEach((session) => visit(session, []))
  return rows
}

function summarizeHiddenSessions(
  descendants: Session[],
  children: Map<string, Session[]>,
  errors: ReadonlySet<string>,
  lastSeen: Record<string, number>,
) {
  const counts = { error: 0, waiting: 0, unseen: 0, running: 0 }
  const pending = [...descendants]
  while (pending.length) {
    const child = pending.pop()!
    pending.push(...(children.get(child.id) ?? []))
    if (child.muted || child.archived_at) continue

    const attention = sessionProjection(child, lastSeen).attention
    if (errors.has(child.id) || child.status === 'failed') counts.error++
    else if (attention === 'pending-input' || attention === 'pending-permission') counts.waiting++
    else if (attention === 'unseen-idle') counts.unseen++
    else if (child.status === 'running') counts.running++
  }

  const state = (['error', 'waiting', 'unseen', 'running'] as const).find(key => counts[key])
  if (!state) return
  const details = [
    counts.error && `${counts.error} with errors`,
    counts.waiting && `${counts.waiting} awaiting input or approval`,
    counts.unseen && `${counts.unseen} finished with unseen results`,
    counts.running && `${counts.running} running`,
  ].filter(Boolean).join(' · ')
  return { state, label: `Subsessions: ${details}` }
}

function isMac() {
  return navigator.platform.toLowerCase().includes('mac')
}

function navigationShortcuts(shortcut: string) {
  return `Meta+${shortcut} Control+${shortcut}`
}

function useShortcutModifier() {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const key = isMac() ? 'Meta' : 'Control'
    const update = (event: KeyboardEvent) => {
      if (event.key === key) setHeld(event.type === 'keydown')
    }
    const clear = () => setHeld(false)
    window.addEventListener('keydown', update, true)
    window.addEventListener('keyup', update, true)
    window.addEventListener('blur', clear)
    document.addEventListener('visibilitychange', clear)
    return () => {
      window.removeEventListener('keydown', update, true)
      window.removeEventListener('keyup', update, true)
      window.removeEventListener('blur', clear)
      document.removeEventListener('visibilitychange', clear)
    }
  }, [])
  return held
}

function ShortcutReveal({ shortcut }: { shortcut: string }) {
  return <kbd aria-hidden="true" className="sidebar-shortcut">{isMac() ? '⌘' : 'Ctrl '}{shortcut}</kbd>
}
