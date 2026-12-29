import { Check, ChevronDown, Pause, Play, Target } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { useSessionGoal } from '@/hooks/use-session-goal'
import { cn } from '@/lib/utils'

const statusLabels = {
  saved: 'Saved',
  active: 'Active',
  paused: 'Paused',
  blocked: 'Blocked',
  completed: 'Completed',
}

export function SessionGoalPanel({ control }: { control: ReturnType<typeof useSessionGoal> }) {
  const { goal, expanded, editing, busy, disabled, running, id, summary, textarea } = control
  if (!goal && !editing && !control.actionError) return null
  const status = editing ? 'saved' : goal?.status
  const primary = status === 'active' ? 'pause'
    : status === 'paused' || status === 'blocked' ? 'resume'
    : status === 'completed' ? 'clear' : 'start'
  const Icon = primary === 'pause' ? Pause : primary === 'clear' ? Check : Play
  const label = { start: 'Start', pause: 'Pause', resume: 'Resume', clear: 'Done' }[primary]
  const launch = primary === 'start' || primary === 'resume'
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {!editing && goal?.status !== 'active' ? (
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => control.openEditor()}>Edit</Button>
      ) : null}
      <Button
        type="button"
        size="sm"
        className="ml-auto"
        disabled={disabled || (launch && running) || (editing && (!control.objective.trim() || goal?.status === 'active'))}
        onClick={() => void control.act(primary)}
      >
        <Icon aria-hidden="true" />
        {label}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={goal ? disabled : busy}
        onClick={() => goal ? void control.act('clear') : control.closeEditor()}
      >
        Cancel
      </Button>
    </div>
  )
  return (
    <section
      id={id}
      aria-label="Session goal"
      aria-busy={busy}
      className="session-goal relative z-10 overflow-hidden rounded-t-xl border border-b-0 border-emerald-600/35 bg-surface dark:border-emerald-400/35"
    >
      <button
        ref={summary}
        type="button"
        aria-expanded={expanded}
        aria-controls={`${id}-details`}
        onClick={control.togglePanel}
        className="flex min-h-9 w-full items-center gap-2 bg-emerald-500/8 px-3 text-left text-xs font-semibold goal-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600 pointer-coarse:min-h-11"
      >
        <Target className="size-4 shrink-0" aria-hidden="true" />
        <span>Goal</span>
        {goal ? <span role="status" className={cn('shrink-0 rounded-full px-2 py-0.5', goal.status === 'blocked' ? 'bg-amber-400/25 text-foreground' : 'bg-emerald-500/12')}>{statusLabels[goal.status]}</span> : null}
        {!expanded && goal ? <span className="min-w-0 truncate font-normal text-foreground/75">{goal.objective}</span> : null}
        <ChevronDown className={cn('ml-auto size-4 shrink-0', expanded && 'rotate-180')} aria-hidden="true" />
      </button>
      <div id={`${id}-details`} hidden={!expanded} className="space-y-2 px-3 py-2">
        {editing ? (
          <div
            className="space-y-2"
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing || busy) return
              event.preventDefault()
              event.stopPropagation()
              control.closeEditor()
            }}
          >
            <label htmlFor={`${id}-objective`} className="text-xs font-medium">Objective</label>
            <Textarea
              ref={textarea}
              id={`${id}-objective`}
              rows={3}
              placeholder="What should the agent accomplish?"
              value={control.objective}
              readOnly={busy}
              onChange={(event) => control.changeObjective(event.target.value)}
              className="max-h-[24dvh] min-h-16 resize-y text-base sm:text-sm"
            />
            {goal && goal.objective !== control.objective ? (
              <p className="line-clamp-2 text-xs text-muted-foreground" title={goal.objective}>Saved objective · {goal.objective}</p>
            ) : null}
            {actions}
          </div>
        ) : goal ? (
          <>
            <p className="max-h-[20dvh] overflow-auto whitespace-pre-wrap break-words text-sm">{goal.objective}</p>
            {goal.blocked_reason ? <p className="max-h-[12dvh] overflow-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{goal.blocked_reason}</p> : null}
            {actions}
          </>
        ) : null}
        {control.offline ? <p className="text-xs text-muted-foreground">Goal changes are available when you reconnect.</p> : null}
        {control.loadError && !control.offline ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-destructive">
            <p role="alert">Couldn’t load the goal. {control.loadError}</p>
            <Button size="sm" variant="outline" onClick={control.retry}>Retry</Button>
          </div>
        ) : null}
      </div>
      {control.actionError ? <p role="alert" className="px-3 py-2 text-xs text-destructive">{control.actionError}</p> : null}
    </section>
  )
}
