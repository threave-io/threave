import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { clearSessionGoal, getSessionGoal, saveSessionGoal, transitionSessionGoal, type Session } from '@/lib/api'
import type { StreamState } from '@/hooks/use-session-events'

type Draft = { objective: string; base: string; fromPlan: boolean }
type GoalAction = 'start' | 'pause' | 'resume' | 'clear'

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
  const [draft, setDraft] = useState<Draft | null>(null)
  const [goal, setGoal] = useState(session?.goal ?? null)
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [retryKey, setRetryKey] = useState(0)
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
    if (editing && expanded) textarea.current?.focus()
  }, [editing, expanded])

  const savedObjective = goal?.objective ?? ''
  const objective = draft?.objective ?? savedObjective

  function openEditor(prefill?: string, fromPlan = false) {
    if (mutation.current || session?.archived_at) return false
    if (prefill) {
      if (editing && !fromPlan && objective.trim()) {
        setDraft({ objective: `${objective}\n\n${prefill}`, base: draft?.base ?? savedObjective, fromPlan: draft?.fromPlan ?? false })
      } else {
        setDraft({ objective: prefill, base: savedObjective, fromPlan })
      }
    }
    setActionError('')
    setExpanded(true)
    setEditing(true)
    textarea.current?.focus()
    return true
  }

  function closeEditor() {
    setDraft(null)
    setActionError('')
    setEditing(false)
    if (!goal) setExpanded(false)
    if (goal) summary.current?.focus()
    else toggle.current?.focus()
  }

  function togglePanel() {
    if (expanded) {
      setExpanded(false)
    } else if (goal || editing) {
      setExpanded(true)
    } else {
      openEditor()
    }
  }

  const running = session?.status === 'running'
  const disabled = offline || busy || !ready || Boolean(session?.archived_at)

  async function act(action: GoalAction) {
    if (!sessionID || disabled || mutation.current) return
    if ((action === 'start' || action === 'resume') && running) return
    const text = objective.trim()
    if (action === 'start' && !text) return
    if (action === 'start' && draft && draft.base !== savedObjective) {
      setDraft({ ...draft, base: savedObjective })
      setActionError('The objective changed. Review your draft before starting again.')
      return
    }
    mutation.current = true
    request.current?.abort()
    setBusy(true)
    setActionError('')
    try {
      let next = goal
      if (action === 'clear') {
        if (next) await clearSessionGoal(sessionID, next.revision)
        next = null
      } else {
        if (action !== 'pause') await prepareRun(Boolean(draft?.fromPlan))
        if (action === 'start' && (!next || text !== next.objective)) {
          next = await saveSessionGoal(sessionID, text, next?.revision ?? 0)
          setGoal(next)
          if (next && draft) setDraft({ ...draft, base: next.objective })
        }
        if (!next) throw new Error('Could not load the goal.')
        const resume = action === 'start' && (next.status === 'paused' || next.status === 'blocked')
        next = await transitionSessionGoal(sessionID, resume ? 'resume' : action, next.revision)
      }
      setGoal(next)
      setDraft(null)
      setEditing(false)
      setExpanded(false)
      if (next) summary.current?.focus()
      else toggle.current?.focus()
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      mutation.current = false
      setBusy(false)
    }
  }

  return {
    canCreate: ready && !goal,
    collapse: () => setExpanded(false),
    goal, expanded, editing, busy, disabled, running,
    objective, offline, loadError, actionError, textarea, toggle, summary, id,
    openEditor, closeEditor, togglePanel, act,
    retry: () => setRetryKey((current) => current + 1),
    changeObjective: (value: string) => setDraft({ objective: value, base: draft?.base ?? savedObjective, fromPlan: draft?.fromPlan ?? false }),
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unable to update the goal.'
}
