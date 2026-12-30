import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  Bell, BellOff, ChevronRight, CircleX, Inbox, MessageCircleQuestion, ShieldQuestion, Volume2, VolumeX,
} from 'lucide-react'
import { useId, type ComponentType, type SVGProps } from 'react'
import type { NotificationStatus } from '@/hooks/use-push-notifications'
import { agentLabels, type Session } from '@/lib/api'
import type { InboxRequest } from '@/lib/inbox'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  notifications: Session[]
  requests?: InboxRequest[]
  offline?: boolean
  supported: boolean
  status: NotificationStatus
  error: string
  soundEnabled: boolean
  dismissing: boolean
  onSelectSession: (sessionID: string) => void
  onDismissAll: (outcomes: Session[]) => Promise<void> | void
  onEnable: () => void
  onDisable: () => void
  onSoundEnabledChange: (enabled: boolean) => void
}

const settingItemClass =
  'flex min-h-11 cursor-default select-none items-center gap-3 rounded-md px-2.5 py-2 text-sm outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'

export function NotificationsPopover({
  open, onOpenChange,
  notifications,
  requests = [],
  offline = false,
  supported,
  status,
  error,
  soundEnabled,
  dismissing,
  onSelectSession,
  onDismissAll,
  onEnable,
  onDisable,
  onSoundEnabledChange,
}: Props) {
  const triggerLabel = [
    'Inbox',
    requests.length > 0 && `${requests.length} ${requests.length === 1 ? 'session' : 'sessions'} waiting for you`,
    notifications.length > 0 && `${notifications.length} unread ${notifications.length === 1 ? 'outcome' : 'outcomes'}`,
  ].filter(Boolean).join(', ')
  const hasOutcomes = notifications.length > 0
  const enabled = status === 'enabled'
  const enabling = status === 'enabling'
  const denied = status === 'denied'
  const notificationToggleDisabled = !supported || denied || enabling

  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          aria-label={triggerLabel}
          size="sm"
          variant="ghost"
          className="inbox-trigger gap-1.5 px-1.5 text-muted-foreground"
        >
          <Inbox aria-hidden="true" /><span className="inbox-label">Inbox</span>
          {requests.length > 0 && <InboxCount count={requests.length} kind="requests" />}
          {hasOutcomes && <InboxCount count={notifications.length} kind="outcomes" />}
        </Button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
        >
          <p className="px-2.5 pb-1 pt-2 text-sm font-semibold">Inbox</p>
          {offline && (
            <p role="status" className="px-2.5 pb-2 text-xs text-muted-foreground">
              Offline · Showing last known activity
            </p>
          )}

          <DropdownMenu.Group aria-label="Waiting for you">
            <DropdownMenu.Label className={sectionLabelClass}>Waiting for you</DropdownMenu.Label>
            {requests.length === 0 && (
              <p className={emptyClass}>{offline ? 'No cached requests' : 'No pending requests'}</p>
            )}
            {requests.map(({ session, label, approvals }) => (
              <InboxItem
                key={session.id}
                session={session}
                label={label}
                icon={approvals ? ShieldQuestion : MessageCircleQuestion}
                tone="request"
                time={session.last_activity_at}
                timeLabel="Last activity"
                onSelect={onSelectSession}
              />
            ))}
          </DropdownMenu.Group>

          <DropdownMenu.Separator className={separatorClass} />
          <DropdownMenu.Group aria-label="Unread outcomes">
            <DropdownMenu.Label className={sectionLabelClass}>Unread outcomes</DropdownMenu.Label>
            {!hasOutcomes && (
              <p className={emptyClass}>{offline ? 'No cached unread outcomes' : 'No unread outcomes'}</p>
            )}
            {notifications.map(session => (
              <InboxItem
                key={session.id}
                session={session}
                label={notificationSummary(session)}
                icon={session.status === 'failed' ? CircleX : Inbox}
                tone={session.status === 'failed' ? 'failed' : 'outcome'}
                time={session.completed_at ?? session.last_activity_at ?? session.updated_at}
                timeLabel={session.completed_at ? 'Completion' : session.last_activity_at ? 'Last activity' : 'Session updated'}
                onSelect={onSelectSession}
              />
            ))}
            {hasOutcomes && (
              <DropdownMenu.Item
                disabled={dismissing || offline}
                onSelect={() => void onDismissAll(notifications)}
                className={settingItemClass}
              >
                <BellOff className="size-4 text-muted-foreground" aria-hidden="true" />
                {dismissing ? 'Dismissing outcomes…' : 'Dismiss unread outcomes'}
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Group>

          <DropdownMenu.Separator className={separatorClass} />
          <DropdownMenu.Label className={sectionLabelClass}>Settings</DropdownMenu.Label>

          <DropdownMenu.CheckboxItem
            checked={enabled}
            disabled={notificationToggleDisabled}
            onCheckedChange={() => (enabled ? onDisable() : onEnable())}
            onSelect={(event) => event.preventDefault()}
            className={settingItemClass}
          >
            {enabled ? (
              <Bell className="size-4 text-muted-foreground" aria-hidden="true" />
            ) : (
              <BellOff className="size-4 text-muted-foreground" aria-hidden="true" />
            )}
            <span className="flex-1">Browser alerts</span>
            <Badge
              variant={enabled ? 'success' : status === 'error' ? 'destructive' : 'secondary'}
              className="min-h-5 px-1.5 py-0 text-[0.68rem]"
            >
              {notificationStatusLabel(status)}
            </Badge>
            <SwitchIndicator active={enabled} />
          </DropdownMenu.CheckboxItem>

          <DropdownMenu.CheckboxItem
            checked={soundEnabled}
            onCheckedChange={(checked) => onSoundEnabledChange(checked === true)}
            onSelect={(event) => event.preventDefault()}
            className={settingItemClass}
          >
            {soundEnabled ? (
              <Volume2 className="size-4 text-muted-foreground" aria-hidden="true" />
            ) : (
              <VolumeX className="size-4 text-muted-foreground" aria-hidden="true" />
            )}
            <span className="flex-1">Sound</span>
            <SwitchIndicator active={soundEnabled} />
          </DropdownMenu.CheckboxItem>

          <p
            className={cn(
              'mx-2.5 mb-2 mt-1 text-xs leading-4 text-muted-foreground',
              error && 'rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-destructive',
            )}
          >
            {error || notificationMessage(status, supported)}
          </p>
          <p className="mx-2.5 mb-2 text-xs leading-4 text-muted-foreground">
            Muted sessions are hidden here. Open the session to review its requests.
          </p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function SwitchIndicator({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        'relative inline-flex h-4 w-7 shrink-0 rounded-full border transition-colors',
        active ? 'border-primary/50 bg-primary' : 'border-border/80 bg-surface-muted',
      )}
      aria-hidden="true"
    >
      <span
        className={cn(
          'absolute top-1/2 size-3 -translate-y-1/2 rounded-full bg-background shadow-sm transition-transform',
          active ? 'translate-x-3.5' : 'translate-x-0.5',
        )}
      />
    </span>
  )
}

const sectionLabelClass = 'px-2.5 pb-1 pt-2 text-xs font-semibold'
const emptyClass = 'px-2.5 pb-2 text-xs text-muted-foreground'
const separatorClass = 'my-1 h-px bg-border'

const inboxTones = {
  request: 'text-[hsl(var(--warning))]',
  outcome: 'text-muted-foreground',
  failed: 'text-destructive',
}

function InboxCount({ count, kind }: { count: number; kind: 'requests' | 'outcomes' }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'min-w-4 rounded px-1 py-0.5 text-center text-[0.6875rem] leading-none tabular-nums',
        kind === 'requests'
          ? 'bg-[hsl(var(--warning)/.12)] text-[hsl(var(--warning))]'
          : 'unread-count',
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

function InboxItem({ session, label, icon: Icon, tone, time, timeLabel, onSelect }: {
  session: Session
  label: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  tone: keyof typeof inboxTones
  time?: string | null
  timeLabel: string
  onSelect: (sessionID: string) => void
}) {
  const sourceID = useId()
  const title = session.title.trim() || 'Untitled session'
  const date = time ? new Date(time) : null
  const validDate = date && Number.isFinite(date.getTime()) ? date : null
  return (
    <DropdownMenu.Item
      aria-label={`${title} · ${label}`}
      aria-describedby={sourceID}
      textValue={title}
      onSelect={() => onSelect(session.id)}
      className="flex min-h-11 cursor-pointer select-none items-start gap-2 rounded-md px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
    >
      <Icon className={cn('mt-0.5 size-4 shrink-0', tone === 'outcome' ? 'unread-icon' : inboxTones[tone])} aria-hidden="true" />
      <span className="min-w-0 flex-1 wrap-anywhere">
        <span className="block font-medium">{title}</span>
        <span className={cn('block text-xs', inboxTones[tone])}>{label}</span>
        <span id={sourceID} className="mt-0.5 block text-xs text-muted-foreground">
          {agentLabels[session.agent_type] || 'Unknown agent'} · {validDate ? (
            <time dateTime={validDate.toISOString()}>{timeLabel} {notificationTime.format(validDate)}</time>
          ) : `${timeLabel} time unavailable`}
        </span>
      </span>
      <ChevronRight className="size-3.5 shrink-0 self-center text-muted-foreground" aria-hidden="true" />
    </DropdownMenu.Item>
  )
}

function notificationSummary(session: Session) {
  if (session.status === 'failed') return 'Run failed'
  return session.completed_at ? 'Run ended' : 'Session idle'
}

const notificationTime = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

function notificationStatusLabel(status: NotificationStatus) {
  switch (status) {
    case 'enabled':
      return 'On'
    case 'enabling':
      return 'Enabling'
    case 'unsupported':
      return 'Unavailable'
    case 'denied':
      return 'Blocked'
    case 'error':
      return 'Error'
    default:
      return 'Off'
  }
}

function notificationMessage(status: NotificationStatus, supported: boolean) {
  if (!supported || status === 'unsupported') {
    return 'This browser cannot receive Threave push notifications.'
  }
  if (status === 'denied') {
    return 'Browser permission is blocked. Update site permissions to enable alerts.'
  }
  if (status === 'enabled') {
    return 'This browser will alert you when a running session stops.'
  }
  if (status === 'error') {
    return 'Notifications need attention before they can be enabled.'
  }
  return 'Enable alerts for completed, failed, and cancelled sessions.'
}
