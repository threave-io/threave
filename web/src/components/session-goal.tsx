import { ChevronDown, Play, Save, Target } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { clearSessionGoal, getSessionGoal, saveSessionGoal, transitionSessionGoal, type Session } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { StreamState } from '@/hooks/use-session-events'

type Draft = { objective: string; base: string; fromPlan: boolean }
type GoalAction = 'save' | 'save-start' | 'start' | 'pause' | 'resume' | 'clear'

const statusLabels = {
  saved: 'Saved',
  active: 'Active',
  paused: 'Paused',
  blocked: 'Blocked',
  completed: 'Completed',
}

export function useSessionGoal({
  session,
  refreshKey,
  streamState,
  offline,
  prepareRun,
}: {
  session: Session | null
  refreshKey: string
  streamState: StreamState
  offline: boolean
  prepareRun: (fromPlan: boolean) => Promise<void>
}) {
  const sessionID = session?.id
  const draftKey = `gorchestra.goal-draft.${sessionID}`
  const [draft, setDraft] = useState<Draft | null>(() => readDraft(draftKey))
  const [goal, setGoal] = useState(session?.goal ?? null)
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [retryKey, setRetryKey] = useState(0)
  const [confirmClear, setConfirmClear] = useState(false)
  const request = useRef<AbortController | null>(null)
  const mutation = useRef(false)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const summary = useRef<HTMLButtonElement>(null)
  const id = useId()
  const connected = streamState === 'connected'

  useEffect(() => {
    if (!sessionID || offline || busy) return
    const controller = new AbortController()
    request.current = controller
    setReady(false)
    setLoadError('')
    void getSessionGoal(sessionID, controller.signal).then((next) => {
      if (controller.signal.aborted) return
      setGoal(next)
      setReady(true)
    }).catch((error) => {
      if (!controller.signal.aborted) setLoadError(errorMessage(error))
    })
    return () => controller.abort()
  }, [sessionID, refreshKey, connected, offline, busy, retryKey])

  useLayoutEffect(() => {
    if (editing) textarea.current?.focus()
  }, [editing])

  function writeDraft(next: Draft | null) {
    setDraft(next)
    try {
      if (next) sessionStorage.setItem(draftKey, JSON.stringify(next))
      else sessionStorage.removeItem(draftKey)
    } catch {
      // The draft can still be edited in memory when storage is unavailable.
    }
  }

  const savedObjective = goal?.objective ?? ''
  const objective = draft?.objective ?? savedObjective

  function openEditor(prefill?: string, fromPlan = false) {
    if (mutation.current || session?.archived_at) return
    if (prefill) writeDraft({ objective: prefill, base: savedObjective, fromPlan })
    setConfirmClear(false)
    setActionError('')
    setExpanded(true)
    setEditing(true)
    textarea.current?.focus()
  }

  function closeEditor() {
    setEditing(false)
    if (!goal) setExpanded(false)
    if (goal) summary.current?.focus()
    else toggle.current?.focus()
  }

  function togglePanel() {
    if (expanded) {
      setExpanded(false)
      setEditing(false)
      setConfirmClear(false)
    } else if (goal) {
      setExpanded(true)
    } else {
      openEditor()
    }
  }

  const running = session?.status === 'running'
  const disabled = offline || busy || !ready || Boolean(session?.archived_at)

  async function act(action: GoalAction) {
    if (!sessionID || disabled || mutation.current) return
    if (['start', 'save-start', 'resume'].includes(action) && running) return
    const saving = action === 'save' || action === 'save-start'
    const text = objective.trim()
    if (saving && !text) return
    if (saving && draft && draft.base !== savedObjective) {
      writeDraft({ ...draft, base: savedObjective })
      setActionError('The saved objective changed. Review your draft before saving it again.')
      return
    }
    mutation.current = true
    request.current?.abort()
    setBusy(true)
    setActionError('')
    try {
      let next = goal
      if (action === 'clear' && next) {
        await clearSessionGoal(sessionID, next.revision)
        next = null
        writeDraft(null)
        setConfirmClear(false)
        setExpanded(false)
        toggle.current?.focus()
      }
      if (saving) {
        if (draft?.fromPlan || action === 'save-start') await prepareRun(Boolean(draft?.fromPlan))
        if (!next || text !== next.objective) {
          next = await saveSessionGoal(sessionID, text, next?.revision ?? 0)
          setGoal(next)
          if (next && draft) writeDraft({ ...draft, base: next.objective })
        }
        if (action === 'save-start' && next && next.status !== 'active') {
          const transition = next.status === 'paused' || next.status === 'blocked' ? 'resume' : 'start'
          next = await transitionSessionGoal(sessionID, transition, next.revision)
        }
        writeDraft(null)
        setEditing(false)
      }
      if (next && (action === 'start' || action === 'pause' || action === 'resume')) {
        if (action !== 'pause') await prepareRun(false)
        next = await transitionSessionGoal(sessionID, action, next.revision)
      }
      setGoal(next)
      if (action === 'start' || action === 'save-start') {
        setExpanded(false)
        setConfirmClear(false)
      }
      if (saving || action === 'start') summary.current?.focus()
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      mutation.current = false
      setBusy(false)
    }
  }

  return {
    goal, expanded, editing, busy, disabled, running, confirmClear, setConfirmClear,
    objective, offline, loadError, actionError, textarea, toggle, summary, id,
    openEditor, closeEditor, togglePanel, act,
    retry: () => setRetryKey((current) => current + 1),
    changeObjective: (value: string) => writeDraft({ objective: value, base: draft?.base ?? savedObjective, fromPlan: draft?.fromPlan ?? false }),
  }
}

export function SessionGoalPanel({ control }: { control: ReturnType<typeof useSessionGoal> }) {
  const { goal, expanded, editing, busy, disabled, running, id } = control
  if (!goal && !editing && !control.actionError) return null
  return (
    <section
      id={id}
      aria-label="Session goal"
      aria-busy={busy}
      className="mx-3 shrink-0 overflow-hidden rounded-xl border border-emerald-600/35 bg-surface shadow-sm dark:border-emerald-400/35"
    >
      <button
        ref={control.summary}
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
          <form
            className="space-y-2"
            onSubmit={(event) => { event.preventDefault(); void control.act('save') }}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing || busy) return
              event.preventDefault()
              event.stopPropagation()
              control.closeEditor()
            }}
          >
            <label htmlFor={`${id}-objective`} className="text-xs font-medium">Objective</label>
            <Textarea
              ref={control.textarea}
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
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" variant="outline" disabled={disabled || !control.objective.trim()}>
                <Save aria-hidden="true" />
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={control.closeEditor}>Cancel</Button>
              <Button type="button" size="sm" className="ml-auto" disabled={disabled || running || goal?.status === 'active' || !control.objective.trim()} onClick={() => void control.act('save-start')}>
                <Play aria-hidden="true" />
                Start goal
              </Button>
            </div>
          </form>
        ) : goal ? (
          <>
            <p className="max-h-[20dvh] overflow-auto whitespace-pre-wrap break-words text-sm">{goal.objective}</p>
            {goal.blocked_reason ? <p className="max-h-[12dvh] overflow-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{goal.blocked_reason}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => control.openEditor()}>Edit</Button>
              {goal.status === 'active' ? <Button size="sm" variant="outline" disabled={disabled} onClick={() => void control.act('pause')}>Pause</Button> : null}
              {goal.status === 'paused' || goal.status === 'blocked' ? <Button size="sm" variant="outline" disabled={disabled || running} onClick={() => void control.act('resume')}>Resume</Button> : null}
              {control.confirmClear ? (
                <>
                  <Button size="sm" variant="destructive" disabled={disabled} onClick={() => void control.act('clear')}>Clear goal</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => control.setConfirmClear(false)}>Cancel</Button>
                </>
              ) : <Button size="sm" variant="ghost" disabled={disabled} onClick={() => control.setConfirmClear(true)}>Clear</Button>}
              {goal.status === 'saved' || goal.status === 'completed' ? (
                <Button size="sm" className="ml-auto" disabled={disabled || running} onClick={() => void control.act('start')}>
                  <Play aria-hidden="true" />
                  {goal.status === 'completed' ? 'Reopen' : 'Start goal'}
                </Button>
              ) : null}
            </div>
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

function readDraft(key: string): Draft | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    return typeof value?.objective === 'string' && typeof value.base === 'string' ? value : null
  } catch {
    return null
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unable to update the goal.'
}
