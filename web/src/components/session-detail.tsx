import { SessionPermissions } from './permission-policy-control'
import { SubagentControls } from './subagent-controls'
import { ArrowLeft, WifiOff } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type {
  AgentEvent,
  MessageAttachment,
  Session,
  SessionAgentOptions,
  SessionRuntimeAgentOptions,
  SkillReference,
  SubmitAgentOptions,
  SubmitMessageResponse,
  UpdateSessionRuntimeAgentOptionsResponse,
  UserInputAnswers,
} from '@/lib/api'
import type { StreamState } from '@/hooks/use-session-events'
import { SessionGoalPanel, SessionGoalSummary } from '@/components/session-goal'
import { useSessionGoal } from '@/hooks/use-session-goal'
import { ActivityIndicatorRow, ChatTranscript } from '@/components/chat-transcript'
import { PromptComposer, type PromptInsertion } from '@/components/prompt-composer'
import { PermissionQueue } from '@/components/permission-queue'
import { SessionTitle } from '@/components/session-title-editor'
import type { InputDrafts } from '@/hooks/use-input-response'
import {
  activeRunActivity,
  messageSkills,
  payloadText,
  steeringRunIDForEvents,
  activeStreamingResponse,
  activeThinking,
  activeToolLabel,
  latestTerminalEvent,
  lastSeq,
  isGoalEvent,
  pendingUserInputRequests,
  inputTranscriptEvents,
  pendingPermissionRequests,
  type ChatTranscriptMessage,
  type TranscriptSequenceRange,
} from '@/lib/events'
import { cn } from '@/lib/utils'
import { agentLabels, getMessageSubmissionStatus, listEventTurnsBefore } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { PanelState } from '@/components/ui/panel-state'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { pendingSubmissionsChanged, readPendingSubmissions, removePendingSubmission, savePendingSubmission, type PendingSubmission, type SubmissionStatus } from '@/lib/pending-submissions'

type Props = {
  session: Session | null
  resolvingSessionID?: string | null
  events: AgentEvent[]
  liveEvents?: AgentEvent[]
  inputDrafts?: InputDrafts
  goalRevision?: number
  streamState: StreamState
  hasOlderEvents?: boolean
  hasNewerEvents?: boolean
  loadingOlderEvents?: boolean
  loadingNewerEvents?: boolean
  olderHistoryUnavailable?: boolean
  errorMessage?: string
  showDebugEvents: boolean
  onLoadOlderEvents?: () => Promise<void> | void
  onLoadNewerEvents?: () => Promise<void> | void
  onJumpToLatest?: () => Promise<void> | void
  onFollowingTailChange?: (following: boolean) => void
  onSubmitPrompt: (
    content: string,
    agentOptions?: SubmitAgentOptions,
    attachments?: MessageAttachment[],
    queue?: boolean,
    skills?: SkillReference[],
    clientSubmissionID?: string,
    steerRunID?: string,
  ) => Promise<SubmitMessageResponse | void>
  onUpdateAgentOptions?: (options: SessionAgentOptions) => Promise<void>
  onUpdateRuntimeAgentOptions?: (
    sessionID: string,
    options: SessionRuntimeAgentOptions,
    initializeIfAbsent?: boolean,
  ) => Promise<UpdateSessionRuntimeAgentOptionsResponse>
  onAnswerUserInput: (requestID: string, answers: UserInputAnswers) => Promise<void>
  onResolvePermission?: (requestID: string, optionID: string) => Promise<void>
  onCancel: () => Promise<void>
  onOpenFilePath?: (path: string) => Promise<void> | void
  onComposerFocus?: () => void
  composerFocusRequest?: number
  onErrorMessageChange?: (message: string) => void
  headerActions?: ReactNode
  mobileLeadingAction?: ReactNode
  focusedEventSeq?: number
  focusedEventRequest?: number
  onVisibleSequenceRangeChange?: (range: TranscriptSequenceRange | null) => void
  offline?: boolean
  focusPendingRequest?: boolean
  onRequestFocused?: () => void
  externalInsertion?: PromptInsertion | null
  onExternalInserted?: (insertion: PromptInsertion, error?: string) => void
  onSelectParent?: (sessionID: string) => void
}

export function SessionDetail(props: Props) {
  return <SessionDetailContent key={props.session?.id} {...props} />
}

function SessionDetailContent({
  session,
  resolvingSessionID = null,
  events,
  liveEvents,
  inputDrafts,
  goalRevision = 0,
  streamState,
  hasOlderEvents = false,
  hasNewerEvents = false,
  loadingOlderEvents = false,
  loadingNewerEvents = false,
  olderHistoryUnavailable = false,
  errorMessage = '',
  showDebugEvents,
  onLoadOlderEvents,
  onLoadNewerEvents,
  onJumpToLatest,
  onFollowingTailChange,
  onSubmitPrompt,
  onUpdateAgentOptions,
  onUpdateRuntimeAgentOptions,
  onAnswerUserInput,
  onResolvePermission = async () => undefined,
  onCancel,
  onOpenFilePath,
  onComposerFocus,
  composerFocusRequest = 0,
  onErrorMessageChange,
  headerActions,
  mobileLeadingAction,
  focusedEventSeq = 0,
  focusedEventRequest = 0,
  onVisibleSequenceRangeChange,
  offline = false,
  focusPendingRequest,
  onRequestFocused,
  externalInsertion,
  onExternalInserted,
  onSelectParent,
}: Props) {
  const bottomInsetRef = useRef<HTMLDivElement>(null)
  const [bottomInsetHeight, setBottomInsetHeight] = useState(0)
  const [promptInsertion, setPromptInsertion] = useState<PromptInsertion | null>(null)
  const followUpSessionID = session?.id
  const prepareGoalRun = useRef<((fromPlan: boolean) => Promise<void>) | null>(null)
  const latestGoalEvent = lastSeq((liveEvents ?? events).filter(isGoalEvent))
  const goalControl = useSessionGoal({
    session,
    refreshKey: `${goalRevision}:${latestGoalEvent}`,
    streamState,
    offline,
    prepareRun: async (fromPlan) => { await prepareGoalRun.current?.(fromPlan) },
  })
  const handleFollowUp = useCallback((prompt: string) => {
    if (followUpSessionID) setPromptInsertion({ sessionID: followUpSessionID, prompt })
  }, [followUpSessionID])
  const [optimisticUserMessages, setOptimisticUserMessages] = useState<ChatTranscriptMessage[]>([])
  const [pendingSubmissions, setPendingSubmissions] = useState<PendingSubmission[]>([])
  const [pendingLoaded, setPendingLoaded] = useState(false)
  const [pendingError, setPendingError] = useState('')
  const [checkingSubmission, setCheckingSubmission] = useState(false)
  const [sendingSubmissionID, setSendingSubmissionID] = useState<string | null>(null)
  const [submissionStates, setSubmissionStates] = useState<Record<string, SubmissionStatus['state']>>({})
  const [endedSubmissionRuns, setEndedSubmissionRuns] = useState<Record<string, boolean>>({})
  const [dismissSubmission, setDismissSubmission] = useState<PendingSubmission | null>(null)
  const handlePromptInserted = useCallback((insertion: PromptInsertion, error?: string) => {
    setPromptInsertion((current) => current === insertion ? null : current)
    if (insertion.recovery) {
      if (error) {
        setPendingError(error)
        setCheckingSubmission(false)
      } else {
        void removePendingSubmission(insertion.recovery.submissionID)
          .then(() => setPendingError(''))
          .catch(() => setPendingError('The draft was restored, but the pending record could not be cleared.'))
          .finally(() => setCheckingSubmission(false))
      }
    }
  }, [])
  const submitInFlightRef = useRef(false)
  const statusEvents = useMemo(() => offline ? [] : (liveEvents ?? events), [events, liveEvents, offline])
  const persistedClientSubmissionIDs = useMemo(() => clientSubmissionIDs(events), [events])
  const acceptedSubmissionIDs = useMemo(() => new Set([...persistedClientSubmissionIDs, ...clientSubmissionIDs(liveEvents ?? [])]), [persistedClientSubmissionIDs, liveEvents])
  const acceptedSubmissionIDsRef = useRef(new Set<string>())
  useLayoutEffect(() => { acceptedSubmissionIDsRef.current = acceptedSubmissionIDs }, [acceptedSubmissionIDs])
  const visibleOptimisticUserMessages = useMemo(
    () => optimisticUserMessages.filter((message) => !persistedClientSubmissionIDs.has(message.id)),
    [optimisticUserMessages, persistedClientSubmissionIDs],
  )
  const requests = useMemo(
    () => (session?.status === 'running' ? pendingUserInputRequests(statusEvents) : []),
    [session?.status, statusEvents],
  )
  const userInputRequest = requests[0]
  const transcriptEvents = useMemo(() => inputTranscriptEvents(events, requests), [events, requests])
  const permissionRequests = useMemo(
    () => (session?.status === 'running' ? pendingPermissionRequests(statusEvents) : []),
    [session?.status, statusEvents],
  )
  const controlsDisabled = offline || streamState !== 'connected'
  const missingApproval = !offline && session?.status === 'running' && streamState === 'connected' &&
    (session.pending_permission_count ?? 0) > permissionRequests.length
  const missingQuestion = !offline && session?.status === 'running' && streamState === 'connected' &&
    session.pending_input && !userInputRequest
  const blockingUserInput = requests.some(item => item.delivery !== 'async')
  const thinking = useMemo(
    () => session?.status === 'running' && !blockingUserInput && activeThinking(statusEvents),
    [session?.status, statusEvents, blockingUserInput],
  )
  const runActivity = useMemo(
    () => (session?.status === 'running' && !blockingUserInput ? activeRunActivity(statusEvents) : null),
    [session?.status, statusEvents, blockingUserInput],
  )
  const streamingResponse = useMemo(
    () => session?.status === 'running' && !blockingUserInput && activeStreamingResponse(statusEvents),
    [session?.status, statusEvents, blockingUserInput],
  )
  const activeTool = useMemo(
    () => session?.status === 'running' && !blockingUserInput && activeToolLabel(statusEvents),
    [session?.status, statusEvents, blockingUserInput],
  )
  const activityStatus = runActivity?.compactingSince
    ? ({ kind: 'compacting', since: runActivity.compactingSince } as const)
    : thinking
      ? ({ kind: 'thinking' } as const)
      : runActivity && !streamingResponse && !activeTool
        ? ({ kind: 'working', since: runActivity.lastVisibleActivityAt } as const)
        : null
  const latestTerminal = useMemo(() => latestTerminalEvent(statusEvents), [statusEvents])
  const queueEvents = useMemo(() => queuedMessageEvents(statusEvents), [statusEvents])
  const steeringRunID = useMemo(() => steeringRunIDForEvents(statusEvents), [statusEvents])

  useEffect(() => {
    let closed = false
    let version = 0
    setPendingLoaded(false)
    setPendingSubmissions([])
    setPendingError('')
    setSubmissionStates({})
    setEndedSubmissionRuns({})
    setDismissSubmission(null)
    const sessionID = session?.id
    if (!sessionID) return
    async function refresh() {
      const current = ++version
      try {
        const pending = await readPendingSubmissions(sessionID!)
        if (!closed && current === version) {
          setPendingSubmissions(pending)
          setPendingLoaded(true)
          if (pending.length === 0) setPendingError('')
        }
      } catch {
        if (!closed) setPendingError('Unable to read pending-message storage. Reload after freeing storage; sending is paused to avoid duplicates.')
      }
    }
    void refresh()
    window.addEventListener(pendingSubmissionsChanged, refresh)
    return () => { closed = true; window.removeEventListener(pendingSubmissionsChanged, refresh) }
  }, [session?.id])

  useEffect(() => {
    for (const pending of pendingSubmissions) {
      if (acceptedSubmissionIDsRef.current.has(pending.id)) {
        void removePendingSubmission(pending.id).catch(() => setPendingError('Message accepted, but local recovery storage could not be cleared. Check delivery before retrying.'))
      }
    }
  }, [events, liveEvents, pendingSubmissions])

  useEffect(() => {
    if (offline || submitInFlightRef.current || checkingSubmission) return
    let closed = false
    for (const pending of pendingSubmissions) {
      void getMessageSubmissionStatus(pending.sessionID, pending.id).then(async (status) => {
        if (closed) return
        if (status.state === 'accepted') await removePendingSubmission(pending.id)
        else {
          setSubmissionStates((current) => ({ ...current, [pending.id]: status.state }))
          setEndedSubmissionRuns((current) => ({ ...current, [pending.id]: Boolean(status.run_ended) }))
        }
      }).catch(() => { /* Keep the durable record and explicit Check delivery action. */ })
    }
    return () => { closed = true }
  }, [offline, pendingSubmissions, checkingSubmission, session?.status, steeringRunID, latestTerminal?.seq, sendingSubmissionID])

  useEffect(() => {
    setOptimisticUserMessages([])
  }, [session?.id])

  useEffect(() => {
    if (persistedClientSubmissionIDs.size === 0) return
    setOptimisticUserMessages((current) => {
      const next = current.filter((message) => !persistedClientSubmissionIDs.has(message.id))
      return next.length === current.length ? current : next
    })
  }, [persistedClientSubmissionIDs])

  const handleSubmitPrompt = useCallback(async (
    content: string,
    agentOptions?: SubmitAgentOptions,
    attachments: MessageAttachment[] = [],
    queue = false,
    skills: SkillReference[] = [],
    onPrepared?: () => void,
    steerRunID?: string,
  ) => {
    if (!session || submitInFlightRef.current) throw new Error('A submission is already in progress.')
    submitInFlightRef.current = true
    try {
      if ((await readPendingSubmissions(session.id)).length > 0) {
        throw new Error('Check the pending message below before sending another message.')
      }
      const clientSubmissionID = newClientSubmissionID()
      setSendingSubmissionID(clientSubmissionID)
      const submittedAt = new Date().toISOString()
      await savePendingSubmission({ id: clientSubmissionID, sessionID: session.id, content, options: agentOptions, attachments, queue, skills, createdAt: submittedAt, ...(steerRunID ? { steerRunID } : {}) })
      onPrepared?.()
      const optimisticMessage: ChatTranscriptMessage = {
        id: clientSubmissionID,
        role: 'user',
        label: 'You',
        variant: 'default',
        text: content,
        attachments: attachments.map((attachment) => ({
          name: attachment.name,
          mediaType: attachment.media_type,
          dataURL: attachment.data_url,
          sourceURL: attachment.data_url,
          sizeBytes: attachment.size_bytes,
        })),
        skills,
        status: 'pending',
        createdAt: submittedAt,
        completedAt: '',
        durationMs: null,
        tools: [],
        streaming: false,
        startSeq: 0,
        endSeq: 0,
      }
      const standaloneAction = attachments.length === 0 && skills.length === 0 &&
        ['/clear', '/compact'].includes(content.trim())
      if (!queue && !standaloneAction) setOptimisticUserMessages((current) => [...current, optimisticMessage])

      try {
        const response = await onSubmitPrompt(
          content,
          agentOptions,
          attachments,
          queue,
          skills,
          clientSubmissionID,
          ...(steerRunID ? [steerRunID] : []),
        )
        if (response?.accepted_as === 'queued' || response?.accepted_as === 'action') {
          setOptimisticUserMessages((current) => current.filter((message) => message.id !== clientSubmissionID))
        }
        await removePendingSubmission(clientSubmissionID)
        setPendingSubmissions((current) => current.filter((pending) => pending.id !== clientSubmissionID))
        setPendingError('')
        return response
      } catch (error) {
        setOptimisticUserMessages((current) => current.filter((message) => message.id !== clientSubmissionID))
        if (acceptedSubmissionIDsRef.current.has(clientSubmissionID)) {
          await removePendingSubmission(clientSubmissionID)
          return
        }
        // Keep the exact request, including attachments/options and identity.
        // Do not put an uncertain send back into the ordinary composer as a new send.
        setPendingError(error instanceof Error ? error.message : 'Message delivery is uncertain.')
        return
      }
    } finally { submitInFlightRef.current = false; setSendingSubmissionID(null) }
  }, [onSubmitPrompt, session])

  async function checkSubmission(pending: PendingSubmission, retry = false) {
    if (checkingSubmission || offline) return
    setCheckingSubmission(true)
    setPendingError('')
    try {
      const status = await getMessageSubmissionStatus(pending.sessionID, pending.id)
      setSubmissionStates((current) => ({ ...current, [pending.id]: status.state }))
      setEndedSubmissionRuns((current) => ({ ...current, [pending.id]: Boolean(status.run_ended) }))
      if (status.state === 'accepted') {
        await removePendingSubmission(pending.id)
      } else if (status.state === 'not_received' && retry) {
        setSubmissionStates((current) => ({ ...current, [pending.id]: 'unknown' }))
        await onSubmitPrompt(pending.content, pending.options, pending.attachments, pending.queue, pending.skills, pending.id, ...(pending.steerRunID ? [pending.steerRunID] : []))
        await removePendingSubmission(pending.id)
      } else {
        setPendingError(status.state === 'not_received'
          ? 'The server has not received this message. Retry safely resends it, or dismiss it to send a different message.'
          : status.state === 'rejected'
            ? 'The server rejected this message. Copy the text below, then dismiss this record to edit and send a new message.'
            : 'Delivery is still uncertain. Your message is preserved; check history before taking further action.')
      }
    } catch (error) {
      setPendingError(error instanceof Error ? error.message : 'Unable to check delivery.')
    } finally { setCheckingSubmission(false) }
  }

  useEffect(() => {
    if (!focusPendingRequest) return
    const target = bottomInsetRef.current?.querySelector<HTMLElement>('[data-request-target]')
    if (!target) return
    const frame = requestAnimationFrame(() => {
      target.focus({ preventScroll: true })
      onRequestFocused?.()
    })
    return () => cancelAnimationFrame(frame)
  }, [focusPendingRequest, onRequestFocused, permissionRequests.length, userInputRequest, missingApproval, missingQuestion])

  useLayoutEffect(() => {
    const element = bottomInsetRef.current
    if (!element) {
      return
    }
    const target = element

    function updateHeight() {
      const nextHeight = measureBottomStackHeight(target)
      if (nextHeight < 1) {
        return
      }
      setBottomInsetHeight((current) => (current === nextHeight ? current : nextHeight))
    }

    updateHeight()

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateHeight)
      return () => window.removeEventListener('resize', updateHeight)
    }

    const observer = new ResizeObserver(() => updateHeight())
    observer.observe(target)
    return () => observer.disconnect()
  }, [offline, session?.id, userInputRequest, permissionRequests.length, missingApproval, missingQuestion])

  if (!session && resolvingSessionID && offline) {
    return (
      <PanelState kind="offline" title="Session unavailable offline">
        This session has not been saved on this device yet. It will load when the server reconnects.
      </PanelState>
    )
  }

  if (resolvingSessionID && (!session || (streamState === 'loading' && events.length === 0))) {
    return (
      <PanelState kind="loading" title="Loading session...">
        Loading session details and chat history.
      </PanelState>
    )
  }

  if (!session) {
    return (
      <PanelState kind={errorMessage ? 'error' : 'empty'} title="No session selected">
        {errorMessage || 'Create or select a session to monitor agent work.'}
      </PanelState>
    )
  }

  const composerDisabled = session.status === 'running'
  const disabledReason = session.status === 'running' ? 'This session is running.' : ''
  const recoverableSubmissions = pendingSubmissions.filter((pending) => pending.id !== sendingSubmissionID && !acceptedSubmissionIDs.has(pending.id))

  return (
    <section className="relative h-full w-full min-h-0 overflow-hidden bg-transparent">
      <div className="absolute inset-0 overflow-hidden">
        <div className="session-transcript-area">
        <ChatTranscript
          agentLabel={agentLabels[session.agent_type]}
          roleLabel={session.parent_session_id ? 'Child' : (session.child_count ?? 0) > 0 ? 'Lead' : undefined}
          key={session.id}
          events={transcriptEvents}
          optimisticUserMessages={visibleOptimisticUserMessages}
          loading={!offline && streamState === 'loading'}
          error={errorMessage}
          emptyMessage={activityStatus ? '' : offline ? "This session's history hasn't been saved on this device yet." : undefined}
          bottomInsetHeight={bottomInsetHeight}
          pinToLatestOnMount
          autoScroll={!offline && session.status === 'running' && !blockingUserInput}
          showDebugEvents={showDebugEvents}
          hasOlderEvents={hasOlderEvents && !olderHistoryUnavailable}
          olderHistoryUnavailable={olderHistoryUnavailable}
          hasNewerEvents={hasNewerEvents}
          loadingOlderEvents={loadingOlderEvents}
          loadingNewerEvents={loadingNewerEvents}
          onLoadOlderEvents={onLoadOlderEvents}
          onLoadNewerEvents={onLoadNewerEvents}
          onJumpToLatest={onJumpToLatest}
          onFollowingTailChange={onFollowingTailChange}
          onOpenFilePath={onOpenFilePath}
          onFollowUp={handleFollowUp}
          onImplementGoal={session.archived_at ? undefined : (plan) => goalControl.openEditor(`Implement the following plan:\n\n${plan}`, true)}
          focusSeq={focusedEventSeq}
          focusRequest={focusedEventRequest}
          onVisibleSequenceRangeChange={onVisibleSequenceRangeChange}
        />
        </div>
        <div
          data-testid="mobile-floating-session-header"
          className="mobile-floating-header-shell pointer-events-none absolute inset-x-0 z-20 p-3 lg:hidden"
        >
          <ChatSessionHeader
            session={session}
            headerActions={headerActions}
            leadingAction={mobileLeadingAction}
            onSelectParent={onSelectParent}
          />
        </div>
        <div
          data-testid="floating-session-header"
          className="session-toolbar pointer-events-none absolute inset-x-0 top-0 z-20 hidden p-3 lg:block"
        >
          <ChatSessionHeader
            session={session}
            headerActions={headerActions}
            onSelectParent={onSelectParent}
          />
        </div>
      </div>
      <div
        ref={bottomInsetRef}
        className="session-bottom-safe-area pointer-events-none absolute inset-x-0 bottom-0 z-20"
      >
        <div data-testid="session-bottom-stack" className="pointer-events-auto relative flex flex-col gap-3 pt-2">
          {offline ? (
            <div
              role="status"
              data-testid="offline-session-status"
              className="mx-2 flex items-center justify-center gap-2 rounded-lg border border-border/80 bg-background/92 px-3 py-2 text-xs text-muted-foreground shadow-sm sm:mx-3"
            >
              <WifiOff className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Offline · Showing saved history. Drafts stay on this device.</span>
            </div>
          ) : null}
          {(missingApproval || missingQuestion) && (
            <p role="status" data-request-target tabIndex={-1} className="mx-3 rounded-md border border-border bg-card px-3 py-2 text-sm text-warning">
              {missingApproval && 'An approval is pending. The full request is unavailable here.'}
              {missingQuestion && ' A question is pending. Its details are unavailable here.'}
            </p>
          )}
          <PermissionQueue key={permissionRequests[0]?.seq} requests={permissionRequests} disabled={controlsDisabled} onResolve={onResolvePermission} />
          {recoverableSubmissions.length > 0 || pendingError ? (
            <section aria-label="Pending message recovery" className="mx-3 max-h-64 overflow-auto rounded-lg border border-border bg-background p-3 text-xs">
              <p role="status">Message awaiting confirmation. It is saved on this device; nothing is automatically resent.</p>
              {pendingError ? <p role="alert" className="my-2 text-destructive">{pendingError}</p> : null}
              {recoverableSubmissions.map((pending) => (
                <div key={pending.id} className="mt-2">
                  <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words">{pending.content}</pre>
                  {submissionStates[pending.id] === 'not_received' ? <p className="mt-1 text-muted-foreground">The server has not received this message. You can retry it or dismiss it to send another message.</p> : null}
                  {endedSubmissionRuns[pending.id] && submissionStates[pending.id] === 'unknown' ? <p className="mt-1 text-muted-foreground">The target run has ended. Delivery is still uncertain; you can dismiss this record and restore its text as a draft. Sending it again may duplicate work.</p> : null}
                  {pending.attachments.length > 0 ? <p>{pending.attachments.length} image attachment(s) preserved</p> : null}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={offline || checkingSubmission} onClick={() => void checkSubmission(pending)}>Check delivery</Button>
                    <Button size="sm" variant="outline" disabled={offline || checkingSubmission} onClick={() => void checkSubmission(pending, true)}>Retry safely</Button>
                    {['rejected', 'not_received'].includes(submissionStates[pending.id]) ? <Button size="sm" variant="outline" disabled={checkingSubmission} onClick={() => {
                      void removePendingSubmission(pending.id).then(() => setPendingError('')).catch(() => setPendingError('Unable to clear the pending record.'))
                    }}>{submissionStates[pending.id] === 'rejected' ? 'Dismiss rejected message' : 'Dismiss unsent message'}</Button> : null}
                    {(submissionStates[pending.id] ?? 'unknown') === 'unknown' ? <Button size="sm" variant="outline" disabled={checkingSubmission} onClick={() => setDismissSubmission(pending)}>Dismiss uncertain message</Button> : null}
                  </div>
                </div>
              ))}
            </section>
          ) : null}
          <Dialog open={Boolean(dismissSubmission)} onOpenChange={(open) => { if (!open) setDismissSubmission(null) }}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Dismiss uncertain message?</DialogTitle>
                <DialogDescription>The provider may already have received this message. Sending it again could duplicate work. Dismissing restores its text to your draft and removes the local sending block. Nothing will be sent automatically.</DialogDescription>
              </DialogHeader>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={() => setDismissSubmission(null)}>Cancel</Button>
                <Button onClick={() => {
                  if (!dismissSubmission) return
                  setCheckingSubmission(true)
                  setPromptInsertion({ sessionID: dismissSubmission.sessionID, prompt: dismissSubmission.content, recovery: { submissionID: dismissSubmission.id, skills: dismissSubmission.skills, attachments: dismissSubmission.attachments } })
                  setDismissSubmission(null)
                }}>Dismiss and restore draft</Button>
              </div>
            </DialogContent>
          </Dialog>
          <PromptComposer
            input={{ requests, drafts: inputDrafts, disabled: controlsDisabled, onAnswer: onAnswerUserInput }}
            activity={blockingUserInput || missingQuestion ? 'Waiting for input'
              : permissionRequests.length || missingApproval ? 'Waiting for approval'
              : activityStatus ? <ActivityIndicatorRow compact status={activityStatus} />
              : activeTool || (streamingResponse ? 'Responding' : undefined)}
            goalSummary={goalControl.goal || goalControl.editing || goalControl.actionError || (goalControl.loadError && !offline)
              ? <SessionGoalSummary control={goalControl} /> : null}
            goalExpanded={goalControl.expanded}
            collapseGoal={goalControl.collapse}
            preferences={onUpdateAgentOptions && !session.archived_at && session.agent_type !== 'direct'
              ? <SessionPreferences session={session} offline={offline} update={onUpdateAgentOptions} />
              : null}
            goalPanel={<SessionGoalPanel control={goalControl} />}
            key={session.id}
            sessionID={session.id}
            agentType={session.agent_type}
            sessionAgentOptions={session.agent_options}
            sessionAgentOptionsSeq={session.last_event_seq}
            hasProviderSession={Boolean(session.provider_session_id)}
            sessionStatus={session.status}
            steeringRunID={steeringRunID}
            loadOlderPrompts={async (before) => {
              const result = await listEventTurnsBefore(session.id, before)
              return promptHistoryPage(session.id, result.events, result.page?.has_older ?? true)
            }}
            getPromptHistory={() => {
              // When viewing an older page, start at the live tail and page across the gap.
              const source = hasNewerEvents && liveEvents?.length && !offline
                ? liveEvents : [...events, ...(liveEvents ?? [])]
              return promptHistoryPage(session.id, source, !offline && (hasOlderEvents || hasNewerEvents))
            }}
            hasPendingUserInput={blockingUserInput}
            latestTerminalEvent={latestTerminal}
            queueEvents={queueEvents}
            queueRefreshKey={lastSeq(statusEvents.filter((event) => event.type.startsWith('schedule.occurrence.')))}
            disabled={composerDisabled}
            disabledReason={disabledReason}
            onSubmit={handleSubmitPrompt}
            onUpdateRuntimeAgentOptions={onUpdateRuntimeAgentOptions}
            onCancel={session.status === 'running' ? onCancel : undefined}
            onError={onErrorMessageChange}
            onFocus={onComposerFocus}
            focusRequest={composerFocusRequest}
            promptInsertion={promptInsertion ?? externalInsertion}
            onPromptInserted={promptInsertion ? handlePromptInserted : onExternalInserted}
            offline={offline}
            submissionBlocked={!pendingLoaded || pendingSubmissions.length > 0}
            goalControl={session.archived_at ? undefined : {
              canCreate: goalControl.canCreate,
              showCreate: !goalControl.goal,
              toggleRef: goalControl.toggle,
              onToggle: goalControl.togglePanel,
              onShortcut: goalControl.openEditor,
              prepareRunRef: prepareGoalRun,
            }}
            prepareBeforeClear
          />
        </div>
      </div>
    </section>
  )
}

function promptHistoryPage(sessionID: string, events: AgentEvent[], hasOlder: boolean) {
  const messages = new Map<number, AgentEvent>()
  let first = Infinity
  for (const event of events) {
    if (event.session_id !== sessionID || event.seq <= 0 || event.transient) continue
    first = Math.min(first, event.seq)
    if (event.type === 'user.message.completed') messages.set(event.seq, event)
  }
  const entries = [...messages.values()]
    .sort((a, b) => b.seq - a.seq)
    .map(({ payload }) => ({ text: payloadText(payload), skills: messageSkills(payload) }))
    .filter(({ text, skills }) => text.trim() || skills.length)
  return { entries, before: hasOlder && Number.isFinite(first) && first > 1 ? first : undefined }
}

function measureBottomStackHeight(element: HTMLElement) {
  return Math.ceil(element.getBoundingClientRect().height)
}

let clientSubmissionSequence = 0

function newClientSubmissionID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  clientSubmissionSequence += 1
  return `client-${Date.now()}-${clientSubmissionSequence}`
}

function clientSubmissionIDs(events: AgentEvent[]) {
  const ids = new Set<string>()
  for (const event of events) {
    if (!['user.message.completed', 'user.message.queued', 'session.action.completed', 'session.action.failed'].includes(event.type) || typeof event.payload !== 'object' || event.payload === null) {
      continue
    }
    const value = (event.payload as Record<string, unknown>).client_submission_id
    if (typeof value === 'string' && value) ids.add(value)
  }
  return ids
}

export function ChatSessionHeader({
  session,
  errorMessage = '',
  headerActions,
  leadingAction,
  onSelectParent,
  showParentSession = true,
}: {
  session: Session
  errorMessage?: string
  headerActions?: ReactNode
  leadingAction?: ReactNode
  onSelectParent?: (sessionID: string) => void
  showParentSession?: boolean
}) {
  return (
    <div className="pointer-events-auto">
      <div
        className={cn(
          'command-chat-header flex min-h-14 items-center justify-between gap-3 border border-border/90 px-3 py-2 shadow-[0_10px_30px_hsl(var(--foreground)/0.10)]',
          errorMessage ? 'rounded-t-xl' : 'rounded-xl',
        )}
      >
        {leadingAction ? <div className="shrink-0">{leadingAction}</div> : null}
        {showParentSession && session.parent_session_id && onSelectParent && (
          <button type="button" className="return-parent" aria-label="Back to parent session" title="Back to parent session"
            onClick={() => onSelectParent(session.parent_session_id!)}>
            <ArrowLeft className="size-4"/><span>Parent</span>
          </button>
        )}
        <div className="min-w-0 flex-1">
          <SessionTitle title={session.title} />
        </div>
        {headerActions}
      </div>
      {errorMessage ? (
        <div
          role="alert"
          className="command-error-banner -mt-px rounded-b-xl border-x border-b border-destructive/40 px-3 py-2 text-sm font-medium text-destructive shadow-[0_10px_30px_hsl(var(--foreground)/0.10)]"
        >
          {errorMessage}
        </div>
      ) : null}
    </div>
  )
}

function queuedMessageEvents(events: AgentEvent[]) {
  return events.filter(
    (event) =>
      event.type === 'user.message.queued' ||
      event.type === 'user.message.queue.removed' ||
      queuedSubmissionCompleted(event),
  )
}

function queuedSubmissionCompleted(event: AgentEvent) {
  if (
    !['user.message.completed', 'session.action.completed', 'session.action.failed'].includes(event.type) ||
    typeof event.payload !== 'object' || event.payload === null
  ) {
    return false
  }
  return 'queue_item_id' in event.payload
}

function SessionPreferences({ session, offline, update }: {
  session: Session
  offline: boolean
  update: (options: SessionAgentOptions) => Promise<void>
}) {
  const saved = session.agent_options?.delegation
  const [draft, setDraft] = useState(saved)
  const [saving, setSaving] = useState(false)
  async function apply(delegation: SessionAgentOptions['delegation']) {
    if (!delegation || saving) return
    setSaving(true)
    try {
      await update({ delegation })
    } finally {
      setSaving(false)
    }
  }
  return (
    <fieldset className="mt-2 min-w-0 space-y-2 text-xs" disabled={offline || saving || session.status === 'running'}
      onKeyDown={event => { if (event.key === 'Enter') event.stopPropagation() }}>
      <legend className="mb-2 text-muted-foreground">
        {session.status === 'running' ? 'Available after this run' : 'Session preferences'}
      </legend>
      {session.agent_type !== 'pi' && <>
        <span>Permissions</span>
        <SessionPermissions session={session} onUpdateAgentOptions={update} />
      </>}
      <SubagentControls sessionOnly value={draft} saved={saved} onChange={setDraft} onSave={apply} />
    </fieldset>
  )
}
