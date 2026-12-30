import type { InputDrafts } from '@/hooks/use-input-response'
import { SessionWork } from '@/components/session-work'
import type { PromptInsertion } from '@/components/prompt-composer'
import { effectivePermissionPolicy } from '@/lib/permission-policy'
import { WorkspaceStatus } from '@/components/workspace-status'
import { useWorkspaceGit, WorkspaceGitReporter } from '@/hooks/use-workspace-git'
import { FileDirectory } from '@/lib/file-references'
import { useReadSync, useSessionReads, withServerReads } from '@/hooks/use-session-reads'
import { Columns3, Folder, PanelRight, Menu, MessageSquare, MoreHorizontal, Plus, RefreshCw, Settings, Square, Terminal, WifiOff, X } from 'lucide-react'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import './App.css'
import type {
  AgentEvent,
  AgentType,
  MessageAttachment,
  Session,
  SessionAgentOptions,
  SessionRuntimeAgentOptions,
  SkillReference,
  SpotlightSearchResult,
  SubmitAgentOptions,
  UpdateSessionRuntimeAgentOptionsResponse,
  UserInputAnswers,
  WorkspaceFileContent,
} from '@/lib/api'
import {
  APIError,
  answerUserInput,
  resolvePermission,
  archiveSession,
  archiveReviewedChild,
  directSessionChildren,
  cancelSession,
  clearSession,
  compactSession,
  createSession,
  getSession,
  getSessionSnapshot,
  getSessionFileContent,
  restoreSession,
  sessionActivityStreamURL,
  submitMessage,
  type SessionContextAction,
  updateSessionAgentOptions,
  updateSessionParent,
  updateSessionPin,
  updateSessionMute,
  updateSessionRuntimeAgentOptions,
  updateSessionTitle,
  updateSessionWorkspace,
  watchSessionActivity,
} from '@/lib/api'
import {
  appendEvent,
  isDebugOnlyEvent,
  isGoalEvent,
  isTransientEvent,
  isCommandCompletion,
  isTerminalEvent,
  knownEventTypes,
  lastSeq,
  latestTokenUsage,
  statusFromEvent,
} from '@/lib/events'
import { invalidateSessionEventTails, useSessionEvents, type StreamState } from '@/hooks/use-session-events'
import { useAppBadge } from '@/hooks/use-app-badge'
import { useFavicon } from '@/hooks/use-favicon'
import { usePushNotifications } from '@/hooks/use-push-notifications'
import { useReleaseUpdate } from '@/hooks/use-release-update'
import { useClientPerformanceTelemetry } from '@/hooks/use-client-performance-telemetry'
import { useWorkspaceLayout } from '@/hooks/use-workspace-layout'
import { PaneResizeHandle } from '@/components/pane-resize-handle'
import { ApplicationHeader, WorkspaceTarget } from '@/components/application-header'
import { useRailContentPreference } from '@/hooks/use-rail-content'
import { useTheme } from '@/hooks/use-theme'
import { useWorkspaceFileRefresh } from '@/hooks/use-workspace-file-refresh'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { AppMenu } from '@/components/app-menu'
import { CreateSessionDialog } from '@/components/create-session-dialog'
import { MoveSessionDialog } from '@/components/move-session-dialog'
import { FirstUse } from '@/components/first-use'
import { WorkspaceHome } from '@/components/workspace-home'
import { DashboardOverview } from '@/components/dashboard-overview'
import { HostConsole, type ConsoleActions } from '@/components/host-console'
import { NotificationsPopover } from '@/components/notifications-popover'
import { RunHealthRail } from '@/components/run-health-rail'
import { ChatSessionHeader, SessionDetail } from '@/components/session-detail'
import { SubagentDialog } from '@/components/subagent-dialog'
import { SessionList, type SubagentAction } from '@/components/session-list'
import { SessionSettingsPage } from '@/components/session-settings-page'
import { useAgentCatalog } from '@/hooks/use-agent-catalog'
import { submitFirstPrompt } from '@/lib/first-prompt'
import { SpotlightSearch } from '@/components/spotlight-search'
import { WorkspaceFilesView } from '@/components/workspace-files'
import { inboxProjection } from '@/lib/inbox'
import { latestSessionOutcomeSeq, latestSessionSeq } from '@/lib/session-attention'
import {
  clearNotificationAttention,
  readNotificationAttentionSeqs,
  writeNotificationAttention,
} from '@/lib/notification-attention'
import type { TranscriptSequenceRange } from '@/lib/events'
import {
  isSessionSettingsView,
  sessionPath,
  sessionRouteFromPathname,
  sessionSlugPath,
  sessionTitleSlug,
  type SessionRoute,
  type SessionRouteView,
} from '@/lib/routes'
import {
  readCachedSessionSnapshot,
  readCachedSessionSnapshotBySlug,
  readCachedSessionSnapshots,
  readCachedSession as readPersistentCachedSession,
  writeCachedSession as writePersistentCachedSession,
  writeCachedSessions as writePersistentCachedSessions,
} from '@/lib/session-cache'
import {
  browserIsOnline,
  isNetworkRequestError,
  serverConnectivityEventName,
  type ServerConnectivityDetail,
} from '@/lib/server-connectivity'
import { cn } from '@/lib/utils'
import { applySessionEvent, isSessionOutcomeEvent } from '@/lib/session-events'
import { preserveSessionActivity, sortSessions } from '@/lib/session-order'
import { readFileDraft } from '@/lib/file-drafts'
import { useAnchoredPopover } from '@/hooks/use-anchored-popover'
import {
  ingestClientEvent,
  publishClientSessionEvent,
  replaceClientLiveEvents,
  replaceClientSessionLiveEvents,
} from '@/lib/client-event-store'
import { ClientDebugPanel } from '@/components/client-debug-panel'
import {
  ClientDebugContext,
  clientDebugEnabled,
  clientDebugURL,
  createClientDebugTransport,
  debugEventMetadata,
  debugEventRange,
  debugTime,
  latestDebugMessage,
  type ClientDebugSnapshot,
} from '@/lib/client-debug'

const RepositorySkills = lazy(() => import('@/components/repository-skills').then((module) => ({ default: module.RepositorySkills })))

type SessionRouteHistoryMode = 'push' | 'replace' | 'none'
type AppView = SessionRouteView
type OpenWorkspaceFile = { workspace: string, file: WorkspaceFileContent }
type WorkspaceFileNotice = 'changed' | 'draft-conflict' | 'deleted'
type PendingSessionAction = {
  action: SessionContextAction
  sessionID: string
}
type InitialSessionState = {
  sessions: Session[]
  selectedSessionID: string | null
  seededCachedSession: boolean
  restoredOfflineSessionAtRoot: boolean
}

const debugStorageKeyPrefix = 'gorchestra.session-debug.'
const sessionSeenSeqStorageKey = 'gorchestra.session-seen-seq.v1'
const lastSelectedSessionStorageKey = 'gorchestra.last-selected-session.v1'
const showArchivedSessionsStorageKey = 'gorchestra.show-archived-sessions.v1'
const dashboardActivityRefreshDelayMs = 750
const maximumActivityReconnectDelayMs = 15_000
const offlineReconnectDelayMs = 5_000
function App() {
  const [inputDrafts] = useState<InputDrafts>(() => new Map())
  const [clientDebug, setClientDebug] = useState(clientDebugEnabled)
  const debugTransportRef = useRef(createClientDebugTransport())
  const toggleClientDebug = useCallback(() => {
    const next = !clientDebug
    window.history.replaceState({}, '', clientDebugURL(window.location.href, next))
    setClientDebug(next)
  }, [clientDebug])
  useEffect(() => {
    const update = () => setClientDebug(clientDebugEnabled())
    window.addEventListener('popstate', update)
    return () => window.removeEventListener('popstate', update)
  }, [])
  const [initialPreferences] = useState(() => ({ showArchivedSessions: loadShowArchivedSessionsPreference() }))
  const initialSessionState = useMemo(
    () => loadInitialSessionStateFromLocation(initialPreferences.showArchivedSessions),
    [initialPreferences],
  )
  const [sessions, setSessions] = useState<Session[]>(initialSessionState.sessions)
  const [selectedSessionID, setSelectedSessionID] = useState<string | null>(initialSessionState.selectedSessionID)
  const [showArchivedSessions, setShowArchivedSessions] = useState(initialPreferences.showArchivedSessions)
  const [createOpen, setCreateOpen] = useState(false)
  const [initialTask, setInitialTask] = useState('')
  const [guideOpen, setGuideOpen] = useState<boolean | null>(() => {
    try { return localStorage.getItem('threave.guide.hidden') === 'true' ? false : null }
    catch { return null }
  })
  const guideButton = useRef<HTMLButtonElement>(null)
  const [createParentSession, setCreateParentSession] = useState<Session | null>(null)
  const [moveSessionID, setMoveSessionID] = useState<string | null>(null)
  const [mobileListOpen, setMobileListOpen] = useState(false)
  const [loadingSessions, setLoadingSessions] = useState(!initialSessionState.seededCachedSession)
  const [refreshingSessions, setRefreshingSessions] = useState(false)
  const [error, setError] = useState('')
  const [erroredSessionIDs, setErroredSessionIDs] = useState<ReadonlySet<string>>(() => new Set())
  const [showDebugEvents, setShowDebugEvents] = useState(false)
  const [subagents, setSubagents] = useState<{ parent: Session; action: SubagentAction } | null>(null)
  const [archivingSessionID, setArchivingSessionID] = useState<string | null>(null)
  const [creatingChildSessionIDs, setCreatingChildSessionIDs] = useState<ReadonlySet<string>>(() => new Set())
  const [mutingSessionIDs, setMutingSessionIDs] = useState<ReadonlySet<string>>(() => new Set())
  const [pinningSessionIDs, setPinningSessionIDs] = useState<ReadonlySet<string>>(() => new Set())
  const [confirmArchiveSessionID, setConfirmArchiveSessionID] = useState<string | null>(null)
  const [confirmSessionAction, setConfirmSessionAction] = useState<PendingSessionAction | null>(null)
  const [pendingSessionAction, setPendingSessionAction] = useState<PendingSessionAction | null>(null)
  const layout = useWorkspaceLayout(selectedSessionID)
  const [newWorkspace, setNewWorkspace] = useState('')
  const drawerOpener = useRef<HTMLButtonElement | null>(null)
  const [openFile, setOpenFile] = useState<OpenWorkspaceFile | null>(null)
  const [workspaceFileNotice, setWorkspaceFileNotice] = useState<WorkspaceFileNotice | null>(null)
  const [workspaceFileDirty, setWorkspaceFileDirty] = useState(false)
  const [eventRefreshKey, setEventRefreshKey] = useState(0)
  const [goalRevision, setGoalRevision] = useState(0)
  const [historySyncKey, setHistorySyncKey] = useState(0)
  const [dashboardRefreshKey, setDashboardRefreshKey] = useState(0)
  const [activityCursorReady, setActivityCursorReady] = useState(false)
  const [activityStreamState, setActivityStreamState] = useState<StreamState>('loading')
  const [serverReachable, setServerReachable] = useState(() => browserIsOnline())
  const pageHiddenRef = useRef(false)
  const [connectivityRetryKey, setConnectivityRetryKey] = useState(0)
  const sessionSyncErrorRef = useRef('')
  const [lastSeenSeqBySession, setLastSeenSeqBySession] = useState<Record<string, number>>(() => loadSessionSeenSeqs())
  const [notificationAttentionSeqBySession, setNotificationAttentionSeqBySession] = useState<Record<string, number>>({})
  const [notificationAttentionRestored, setNotificationAttentionRestored] = useState(false)
  const [dismissingNotifications, setDismissingNotifications] = useState(false)
  const [globalMenu, setGlobalMenu] = useState<'inbox' | 'preferences' | null>(null)
  const [spotlightOpen, setSpotlightOpen] = useState(false)
  const [composerFocusRequest, setComposerFocusRequest] = useState(0)
  const [focusedEventSeq, setFocusedEventSeq] = useState(() => eventSequenceFromLocation())
  const [focusedEventRequest, setFocusedEventRequest] = useState(0)
  const [transcriptVisibleRange, setTranscriptVisibleRange] = useState<TranscriptSequenceRange | null>(null)
  const [focusedFileLine, setFocusedFileLine] = useState(() => fileLineFromLocation())
  const [workReturnFocus, setWorkReturnFocus] = useState<{ parent: string; child: string } | null>(null)
  const [appView, setAppView] = useState<AppView>(() => selectedSessionRouteFromLocation().view)
  const [userSkillsSelected, setUserSkillsSelected] = useState(() => isUserSkillsLocation())
  const [insightsSelected, setInsightsSelected] = useState(isInsightsLocation)
  const [overviewSelected, setOverviewSelected] = useState(
    () => !initialSessionState.restoredOfflineSessionAtRoot && !isSessionLocation() && !isUserSkillsLocation(),
  )
  const showGuide = serverReachable && overviewSelected && !insightsSelected && !loadingSessions &&
    (guideOpen ?? sessions.length === 0)
  const createAgents = useAgentCatalog(createOpen || showGuide)
  function dismissGuide() {
    setGuideOpen(false)
    try { localStorage.setItem('threave.guide.hidden', 'true') } catch { /* In-memory dismissal still works. */ }
    requestAnimationFrame(() => guideButton.current?.focus())
  }
  const selectedSessionIDRef = useRef<string | null>(selectedSessionID)
  const overviewSelectedRef = useRef(overviewSelected)
  const appViewRef = useRef<AppView>(appView)
  const openFileRef = useRef<OpenWorkspaceFile | null>(null)
  const workspaceFileDirtyRef = useRef(false)
  const sessionsRef = useRef<Session[]>(initialSessionState.sessions)
  const showArchivedSessionsRef = useRef(showArchivedSessions)
  const sessionListLoadedRef = useRef(initialSessionState.seededCachedSession)
  const selectedEventsRef = useRef<AgentEvent[]>([])
  const dashboardRefreshTimerRef = useRef<number | null>(null)
  const activityCursorRef = useRef(0)
  const activitySnapshotReadyRef = useRef(false)
  const activityClientIDRef = useRef(createActivityClientID())
  const activityWatchRef = useRef(`${selectedSessionID ?? ''}:false`)
  const showDebugEventsRef = useRef(showDebugEvents)
  const offlineRootSelectionRestoredRef = useRef(initialSessionState.restoredOfflineSessionAtRoot)

  const selectedSession = useMemo(
    () => sessions.find((session) => session.id === selectedSessionID) ?? null,
    [selectedSessionID, sessions],
  )
  const workspaceSessionID = selectedSession?.id
  const workspace = selectedSession ? workspaceIdentity(selectedSession) : ''
  const openWorkspaceFile = openFile?.workspace === workspace ? openFile.file : null
  const openWorkspaceFilePath = openWorkspaceFile?.path
  const railContent = useRailContentPreference()
  const filesVisible = appView === 'files' || (layout.desktop && layout.inspectorVisible && railContent.mode === 'files')
  const { fileRefreshKey, scheduleWorkspaceFileRefresh } = useWorkspaceFileRefresh(
    workspaceSessionID, workspace, serverReachable, selectedSession?.status === 'running',
  )
  const workspaceGit = useWorkspaceGit(selectedSession, fileRefreshKey, serverReachable, filesVisible)

  const setWorkspaceFile = useCallback((next: OpenWorkspaceFile | null) => {
    openFileRef.current = next
    setOpenFile(next)
  }, [])

  const handleWorkspaceFileDirty = useCallback((dirty: boolean) => {
    workspaceFileDirtyRef.current = dirty
    setWorkspaceFileDirty(dirty)
  }, [])

  const showWorkspaceFile = useCallback((sessionID: string, workspace: string, file: WorkspaceFileContent) => {
    const saved = readFileDraft(sessionID, file.path)
    const conflict = saved && saved.base.content !== file.content && saved.draft !== file.content
    handleWorkspaceFileDirty(Boolean(saved && saved.draft !== file.content))
    setWorkspaceFileNotice(conflict ? 'draft-conflict' : null)
    setWorkspaceFile({ workspace, file: conflict ? saved.base : file })
  }, [handleWorkspaceFileDirty, setWorkspaceFile])
  const serverNotificationAttentionSeqBySession = useMemo(
    () => notificationAttentionSeqsFromSessions(sessions),
    [sessions],
  )
  const effectiveNotificationAttentionSeqBySession = useMemo(
    () => mergeNotificationAttentionSeqs(serverNotificationAttentionSeqBySession, notificationAttentionSeqBySession),
    [notificationAttentionSeqBySession, serverNotificationAttentionSeqBySession],
  )
  const { positions, markRead, readThrough, sync } = useSessionReads()
  const effectiveLastSeenSeqBySession = useMemo(
    () => withServerReads(applyNotificationAttentionSeqs(lastSeenSeqBySession, effectiveNotificationAttentionSeqBySession), positions, sessions),
    [effectiveNotificationAttentionSeqBySession, lastSeenSeqBySession, positions, sessions],
  )
  const inbox = useMemo(
    () => inboxProjection(sessions, effectiveLastSeenSeqBySession),
    [sessions, effectiveLastSeenSeqBySession],
  )
  const appBadgeCount = inbox.count
  const hasFaviconAttention = appBadgeCount > 0
  useReadSync(serverReachable && inbox.outcomes.length > 0, sync)
  const theme = useTheme()
  const release = useReleaseUpdate()
  const pushNotifications = usePushNotifications()
  const playSessionStopSound = pushNotifications.playSessionStopSound
  const acknowledgeSessionNotification = pushNotifications.acknowledgeSessionNotification
  useFavicon(hasFaviconAttention)
  useAppBadge(appBadgeCount)
  useClientPerformanceTelemetry(selectedSessionID)

  useEffect(() => {
    function handleConnectivity(event: Event) {
      const detail = (event as CustomEvent<ServerConnectivityDetail>).detail
      if (typeof detail?.reachable === 'boolean') setServerReachable(detail.reachable)
    }

    function handleOffline() {
      setServerReachable(false)
    }

    function handleOnline() {
      setConnectivityRetryKey((current) => current + 1)
    }

    function handleVisible() {
      if (document.visibilityState === 'visible') handleOnline()
    }

    function handlePageHide() {
      pageHiddenRef.current = true
    }

    function handlePageShow(event: PageTransitionEvent) {
      pageHiddenRef.current = false
      if (event.persisted) handleOnline()
    }

    window.addEventListener(serverConnectivityEventName, handleConnectivity)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisible)
    window.addEventListener('pagehide', handlePageHide)
    window.addEventListener('pageshow', handlePageShow)
    return () => {
      window.removeEventListener(serverConnectivityEventName, handleConnectivity)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisible)
      window.removeEventListener('pagehide', handlePageHide)
      window.removeEventListener('pageshow', handlePageShow)
    }
  }, [])

  useEffect(() => {
    if (!serverReachable) {
      setSpotlightOpen(false)
    }
  }, [serverReachable])

  useEffect(() => {
    let cancelled = false
    async function restoreNotificationAttention() {
      const next = await readNotificationAttentionSeqs()
      const routeAttention = notificationAttentionFromLocation()
      if (routeAttention) {
        next[routeAttention.sessionID] = Math.max(next[routeAttention.sessionID] ?? 0, routeAttention.seq)
        void writeNotificationAttention(routeAttention.sessionID, routeAttention.seq)
        clearNotificationAttentionSearchParam()
      }
      if (!cancelled) {
        setNotificationAttentionSeqBySession(next)
        setNotificationAttentionRestored(true)
      }
    }

    void restoreNotificationAttention()
    return () => {
      cancelled = true
    }
  }, [])

  const clearNotificationAttentionForSession = useCallback((sessionID: string | null, acknowledgedThrough?: number) => {
    if (!sessionID) {
      return
    }
    setNotificationAttentionSeqBySession((current) => {
      if (!(sessionID in current) || current[sessionID] > (acknowledgedThrough ?? Infinity)) {
        return current
      }
      const next = { ...current }
      delete next[sessionID]
      return next
    })
    void clearNotificationAttention(sessionID, acknowledgedThrough)
    setSessions((current) => {
      let changed = false
      const next = current.map((session) => {
        if (session.id !== sessionID || !session.notification_attention_seq || session.notification_attention_seq > (acknowledgedThrough ?? Infinity)) {
          return session
        }
        changed = true
        return { ...session, notification_attention_seq: undefined }
      })
      if (!changed) {
        return current
      }
      sessionsRef.current = next
      const clearedSession = next.find((session) => session.id === sessionID)
      if (clearedSession) {
        void writePersistentCachedSession(clearedSession)
      }
      return next
    })
    const session = sessionsRef.current.find(item => item.id === sessionID)
    if (acknowledgedThrough === undefined) markRead(sessionID, latestSessionSeq(session ?? null))
  }, [markRead])

  const applySession = useCallback((session: Session) => {
    setSessions((current) => {
      const existing = current.find((item) => item.id === session.id)
      if (latestSessionSeq(existing ?? null) > latestSessionSeq(session)) return current
      const updated = preserveSessionActivity(session, existing)
      void writePersistentCachedSession(updated)
      let next: Session[]
      if (
        session.archived_at &&
        !showArchivedSessionsRef.current &&
        session.id !== selectedSessionIDRef.current
      ) {
        next = current.filter((item) => item.id !== session.id)
      } else {
        next = sortSessions([updated, ...current.filter((item) => item.id !== session.id)])
      }
      sessionsRef.current = next
      return next
    })
  }, [])

  const selectSession = useCallback((sessionID: string | null, historyMode: SessionRouteHistoryMode = 'push') => {
    setInsightsSelected(!sessionID && historyMode === 'none' && isInsightsLocation())
    const nextOverviewSelected = sessionID === null
    overviewSelectedRef.current = nextOverviewSelected
    setOverviewSelected(nextOverviewSelected)
    setUserSkillsSelected(false)
    selectedSessionIDRef.current = sessionID
    setSelectedSessionID(sessionID)
    if (sessionID) saveLastSelectedSessionID(sessionID)
    if (historyMode !== 'none') {
      setFocusedEventSeq(0)
      setFocusedFileLine(0)
      writeSelectedSessionRoute(sessionID, historyMode, appViewRef.current, sessionsRef.current)
    }
  }, [])

  const selectOverview = useCallback(
    (historyMode: SessionRouteHistoryMode = 'push') => {
      appViewRef.current = 'session'
      setAppView('session')
      selectSession(null, historyMode)
      setMobileListOpen(false)
    },
    [selectSession],
  )

  const selectInsights = useCallback(() => {
    selectOverview('none')
    setInsightsSelected(true)
    if (!isInsightsLocation()) window.history.pushState({}, '', clientDebugURL('/insights'))
  }, [selectOverview])

  const selectUserSkills = useCallback((historyMode: SessionRouteHistoryMode = 'push') => {
    appViewRef.current = 'session'
    setAppView('session')
    overviewSelectedRef.current = false
    setOverviewSelected(false)
    setUserSkillsSelected(true)
    selectedSessionIDRef.current = null
    setSelectedSessionID(null)
    if (historyMode !== 'none' && window.location.pathname !== '/skills') {
      window.history[historyMode === 'replace' ? 'replaceState' : 'pushState']({}, '', clientDebugURL('/skills'))
    }
    setMobileListOpen(false)
  }, [])

  const selectAppView = useCallback(
    (view: AppView, historyMode: Exclude<SessionRouteHistoryMode, 'none'> = 'push', filePath: string | null = null, fromChat = false) => {
      if (view === 'session') {
        setComposerFocusRequest((current) => current + 1)
      }
      setWorkReturnFocus(null)
      appViewRef.current = view
      setAppView(view)
      setFocusedEventSeq(0)
      setFocusedFileLine(0)
      const session = sessionsRef.current.find((item) => item.id === selectedSessionIDRef.current)
      const workspace = session ? workspaceIdentity(session) : ''
      writeSelectedSessionRoute(
        selectedSessionIDRef.current,
        historyMode,
        view,
        sessionsRef.current,
        view === 'files' ? (filePath ?? (openFileRef.current?.workspace === workspace ? openFileRef.current.file.path : null)) : null,
        fromChat,
      )
    },
    [],
  )

  const completeSessionSelection = useCallback(
    (sessionID: string | null, historyMode: SessionRouteHistoryMode = 'push') => {
      if (sessionID && historyMode !== 'none') {
        appViewRef.current = 'session'
        setAppView('session')
        setComposerFocusRequest((current) => current + 1)
      }
      if (appViewRef.current === 'session' && (historyMode !== 'none' || !eventSequenceFromLocation())) clearNotificationAttentionForSession(sessionID)
      selectSession(sessionID, historyMode)
      setMobileListOpen(false)
    },
    [clearNotificationAttentionForSession, selectSession],
  )

  const requestSessionSelection = useCallback(
    (sessionID: string | null, historyMode: SessionRouteHistoryMode = 'push') => {
      if (sessionID === selectedSessionIDRef.current) {
        if (appViewRef.current === 'session' && !eventSequenceFromLocation()) clearNotificationAttentionForSession(sessionID)
        return
      }
      completeSessionSelection(sessionID, historyMode)
    },
    [clearNotificationAttentionForSession, completeSessionSelection],
  )

  const refreshSession = useCallback(
    async (sessionID: string) => {
      const session = await getSession(sessionID)
      applySession(session)
      return session
    },
    [applySession],
  )

  const markSessionSeen = useCallback((sessionID: string, seq: number) => {
    if (!sessionID || seq <= 0) {
      return
    }
    setLastSeenSeqBySession((current) => {
      if ((current[sessionID] ?? 0) >= seq) {
        return current
      }
      const next = { ...current, [sessionID]: seq }
      saveSessionSeenSeqs(next)
      return next
    })
  }, [])

  const handleComposerFocus = useCallback(() => {
    if (document.visibilityState !== 'visible' || !document.hasFocus() || appViewRef.current !== 'session' || eventSequenceFromLocation()) return
    const sessionID = selectedSessionIDRef.current
    if (!sessionID) return

    const session = sessionsRef.current.find((item) => item.id === sessionID) ?? null
    const latestSeq = Math.max(lastSeq(selectedEventsRef.current), latestSessionSeq(session))
    markSessionSeen(sessionID, latestSeq)

    const heldAttentionSeq = Math.max(
      effectiveNotificationAttentionSeqBySession[sessionID] ?? 0,
      session?.notification_attention_seq ?? 0,
    )
    if (heldAttentionSeq > 0) clearNotificationAttentionForSession(sessionID)
  }, [clearNotificationAttentionForSession, effectiveNotificationAttentionSeqBySession, markSessionSeen])

  const markSessionUnseenAfter = useCallback((sessionID: string, seq: number) => {
    if (!sessionID || seq <= 0) {
      return
    }
    setLastSeenSeqBySession((current) => {
      const unseenSeq = Math.max(0, seq - 1)
      if ((current[sessionID] ?? 0) <= unseenSeq) {
        return current
      }
      const next = { ...current }
      if (unseenSeq > 0) {
        next[sessionID] = unseenSeq
      } else {
        delete next[sessionID]
      }
      saveSessionSeenSeqs(next)
      return next
    })
  }, [])

  useEffect(() => {
    selectedSessionIDRef.current = selectedSessionID
    setTranscriptVisibleRange(null)
  }, [selectedSessionID])

  useEffect(() => {
    showDebugEventsRef.current = showDebugEvents
  }, [showDebugEvents])

  useEffect(() => {
    const watchKey = `${selectedSessionID ?? ''}:${showDebugEvents}`
    if (!activityCursorReady || activityWatchRef.current === watchKey) return
    activityWatchRef.current = watchKey
    void watchSessionActivity(
      activityClientIDRef.current,
      selectedSessionID,
      showDebugEvents,
    ).then((snapshot) => {
      if (snapshot.connected && snapshot.session_id && snapshot.events) {
        replaceClientSessionLiveEvents(snapshot.session_id, snapshot.events, snapshot.watermark ?? 0)
      }
    }).catch(() => undefined)
  }, [activityCursorReady, selectedSessionID, showDebugEvents])

  useEffect(() => {
    overviewSelectedRef.current = overviewSelected
  }, [overviewSelected])

  useEffect(() => {
    appViewRef.current = appView
  }, [appView])

  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])

  useEffect(() => {
    showArchivedSessionsRef.current = showArchivedSessions
    saveShowArchivedSessionsPreference(showArchivedSessions)
  }, [showArchivedSessions])

  useEffect(() => {
    function handlePopState() {
      const route = selectedSessionRouteFromLocation()
      setFocusedEventSeq(eventSequenceFromLocation())
      setFocusedEventRequest((current) => current + 1)
      setFocusedFileLine(fileLineFromLocation())
      if (isUserSkillsLocation()) {
        selectUserSkills('none')
        return
      }
      if (!isSessionLocation()) {
        selectOverview('none')
        return
      }
      appViewRef.current = route.view
      setAppView(route.view)
      const next = resolveSessionRouteSessionID(route, sessionsRef.current)
      const child = sessionsRef.current.find(item => item.id === selectedSessionIDRef.current)
      setWorkReturnFocus(route.view === 'work' && next && child?.parent_session_id === next
        ? { parent: next, child: child.id } : null)
      requestSessionSelection(next, 'none')
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [requestSessionSelection, selectOverview, selectUserSkills])

  useEffect(() => {
    function handleNavigationShortcut(event: globalThis.KeyboardEvent) {
      if (
        event.defaultPrevented ||
        (!event.metaKey && !event.ctrlKey) ||
        event.altKey ||
        event.shiftKey
      ) {
        return
      }

      const key = event.key.toLowerCase()
      if (key === 'd' && !event.isComposing) {
        event.preventDefault()
        if (!event.repeat) toggleClientDebug()
        return
      }
      if (key === 'k') {
        event.preventDefault()
        setSpotlightOpen(true)
        return
      }
      if (key === 'o') {
        event.preventDefault()
        selectOverview('push')
        return
      }
      if (key === 's') {
        event.preventDefault()
        selectUserSkills('push')
        return
      }

      if (!/^[1-5]$/.test(key)) {
        return
      }
      const session = sessionsRef.current[Number(key) - 1]
      if (!session) {
        return
      }
      event.preventDefault()
      requestSessionSelection(session.id, 'push')
    }
    window.addEventListener('keydown', handleNavigationShortcut)
    return () => window.removeEventListener('keydown', handleNavigationShortcut)
  }, [requestSessionSelection, selectOverview, selectUserSkills, toggleClientDebug])

  useEffect(() => {
    setShowDebugEvents(loadSessionDebugPreference(selectedSessionID))
  }, [selectedSessionID])

  useEffect(() => {
    if (openFileRef.current && openFileRef.current.workspace !== workspace) {
      setWorkspaceFile(null)
      handleWorkspaceFileDirty(false)
      setWorkspaceFileNotice(null)
    }
  }, [handleWorkspaceFileDirty, setWorkspaceFile, workspace])

  const fileRoute = selectedSessionRouteFromLocation()
  const routeSessionID = resolveSessionRouteSessionID(fileRoute, sessions) ??
    preferredSessionIDForRouteSlug(fileRoute, sessions, selectedSessionID)
  const routeMatchesWorkspace = appView === 'files' && fileRoute.view === 'files' &&
    routeSessionID === workspaceSessionID
  const routeFilePath = routeMatchesWorkspace ? fileRoute.filePath : null

  useEffect(() => {
    if (!routeMatchesWorkspace || !workspaceSessionID) return
    if (!routeFilePath) {
      if (openFileRef.current) {
        setWorkspaceFile(null)
        handleWorkspaceFileDirty(false)
        setWorkspaceFileNotice(null)
      }
      return
    }
    if (openWorkspaceFilePath === routeFilePath) return

    let cancelled = false
    setError('')
    void getSessionFileContent(workspaceSessionID, routeFilePath)
      .then((file) => {
        if (!cancelled) showWorkspaceFile(workspaceSessionID, workspace, file)
      })
      .catch((openError) => {
        if (cancelled) return
        const saved = readFileDraft(workspaceSessionID, routeFilePath)
        if (saved) {
          showWorkspaceFile(workspaceSessionID, workspace, saved.base)
          if (openError instanceof APIError && openError.status === 404) setWorkspaceFileNotice('deleted')
        } else {
          setError(messageFromError(openError))
        }
      })

    return () => { cancelled = true }
  }, [
    fileRefreshKey, handleWorkspaceFileDirty, openWorkspaceFilePath, routeFilePath, routeMatchesWorkspace,
    setWorkspaceFile, showWorkspaceFile, workspace, workspaceSessionID,
  ])

  const previousFileRefreshKey = useRef(fileRefreshKey)
  useEffect(() => {
    if (previousFileRefreshKey.current === fileRefreshKey) return
    previousFileRefreshKey.current = fileRefreshKey
    const current = openFileRef.current
    if (!serverReachable || !workspaceSessionID || !current || current.workspace !== workspace) return

    let cancelled = false
    void getSessionFileContent(workspaceSessionID, current.file.path).then((latest) => {
      if (cancelled || openFileRef.current !== current || selectedSessionIDRef.current !== workspaceSessionID) return
      if (sameWorkspaceFile(latest, current.file)) {
        setWorkspaceFileNotice((notice) => notice === 'changed' ? notice : null)
        return
      }
      if (workspaceFileDirtyRef.current || readFileDraft(workspaceSessionID, current.file.path)) {
        const diskContentChanged = latest.content !== current.file.content ||
          latest.encoding !== current.file.encoding || latest.truncated !== current.file.truncated
        setWorkspaceFileNotice(diskContentChanged ? 'draft-conflict' : null)
        return
      }
      setWorkspaceFile({ workspace, file: latest })
      setWorkspaceFileNotice('changed')
    }).catch((refreshError) => {
      if (cancelled || openFileRef.current !== current || selectedSessionIDRef.current !== workspaceSessionID) return
      if (refreshError instanceof APIError && refreshError.status === 404) setWorkspaceFileNotice('deleted')
    })

    return () => { cancelled = true }
  }, [fileRefreshKey, serverReachable, setWorkspaceFile, workspace, workspaceSessionID])

  useEffect(() => {
    if (workspaceFileNotice === 'draft-conflict' && !workspaceFileDirty) scheduleWorkspaceFileRefresh()
  }, [scheduleWorkspaceFileRefresh, workspaceFileDirty, workspaceFileNotice])

  useEffect(() => {
    if (!selectedSessionID || selectedSession) {
      return
    }

    let cancelled = false
    const sessionID = selectedSessionID
    void readPersistentCachedSession(sessionID).then((cachedSession) => {
      if (
        cancelled ||
        !cachedSession ||
        selectedSessionIDRef.current !== sessionID ||
        sessionsRef.current.some((session) => session.id === sessionID) ||
        (cachedSession.archived_at && cachedSession.id !== selectedSessionIDRef.current)
      ) {
        return
      }
      applySession(cachedSession)
    })

    return () => {
      cancelled = true
    }
  }, [applySession, selectedSession, selectedSessionID])

  const applySessionActivityEvent = useCallback((event: AgentEvent) => {
    const status = statusFromEvent(event)
    if (status && status !== 'failed') {
      setErroredSessionIDs((current) => removeSetValue(current, event.session_id))
    }
    setSessions((current) => {
      let changed = false
      const updated = sortSessions(
        current.map((session) => {
          if (session.id !== event.session_id) {
            return session
          }
          const updatedSession = applySessionEvent(session, event, status)
          if (updatedSession === session) return session
          changed = true
          if (!isTransientEvent(event)) void writePersistentCachedSession(updatedSession)
          return updatedSession
        }),
      )
      const next = updated.filter(
        (session) => showArchivedSessionsRef.current || !session.archived_at,
      )
      if (next.length !== updated.length) changed = true
      if (changed) sessionsRef.current = next
      return changed ? next : current
    })
  }, [])

  const scheduleDashboardRefresh = useCallback((immediate = false) => {
    if (!overviewSelectedRef.current) return

    const refresh = () => {
      dashboardRefreshTimerRef.current = null
      setDashboardRefreshKey((value) => value + 1)
    }
    if (immediate) {
      if (dashboardRefreshTimerRef.current !== null) {
        window.clearTimeout(dashboardRefreshTimerRef.current)
      }
      refresh()
      return
    }
    if (dashboardRefreshTimerRef.current === null) {
      dashboardRefreshTimerRef.current = window.setTimeout(refresh, dashboardActivityRefreshDelayMs)
    }
  }, [])

  useEffect(() => () => {
    if (dashboardRefreshTimerRef.current !== null) {
      window.clearTimeout(dashboardRefreshTimerRef.current)
    }
  }, [])

  // A notification restored at launch stays held until interaction. For a
  // completion arriving in an open chat, checking focus and the tail is enough.
  const liveCompletion = useRef<{ sessionID: string, seq: number } | null>(null)
  const applyIngestedSessionEvent = useCallback(
    (event: AgentEvent) => {
      const knownSession = sessionsRef.current.find((session) => session.id === event.session_id)
      const selected = event.session_id === selectedSessionIDRef.current
      const archivedSelectedSession = selected && event.type === 'session.archived'
      applySessionActivityEvent(event)
      if (selected) selectedEventsRef.current = appendEvent(selectedEventsRef.current, event)
      if (selected && isTerminalEvent(event.type)) liveCompletion.current = { sessionID: event.session_id, seq: event.seq }
      if (selected && document.visibilityState === 'visible' && document.hasFocus() && appViewRef.current === 'session') {
        if (event.type === 'agent.permission.requested') void acknowledgeSessionNotification(event)
      } else if (!knownSession?.muted && event.seq > (knownSession?.mute_seq ?? 0)) {
        playSessionStopSound(event)
      }
      // Reconcile after commands (including read-only git status) without parsing shell syntax.
      if (selected && (isTerminalEvent(event.type) || isCommandCompletion(event))) scheduleWorkspaceFileRefresh()
      const terminalUnselected = isTerminalEvent(event.type) && !selected
      if (terminalUnselected && event.seq >= latestSessionSeq(knownSession ?? null)) {
        markSessionUnseenAfter(event.session_id, event.seq)
      }
      if (!knownSession) {
        window.setTimeout(() => {
          void refreshSession(event.session_id)
        }, 250)
      }
      if (archivedSelectedSession) {
        selectOverview('replace')
      }
      scheduleDashboardRefresh(isTerminalEvent(event.type))
    },
    [
      applySessionActivityEvent,
      markSessionUnseenAfter,
      playSessionStopSound,
      refreshSession,
      scheduleDashboardRefresh,
      scheduleWorkspaceFileRefresh,
      selectOverview,
      acknowledgeSessionNotification,
    ],
  )

  const handleActivityEvent = useCallback(
    (event: AgentEvent) => {
      if (event.session_id === selectedSessionIDRef.current && isGoalEvent(event)) {
        setGoalRevision((current) => current + 1)
      }
      if (isDebugOnlyEvent(event)) {
        publishClientSessionEvent(event)
        applyIngestedSessionEvent(event)
        scheduleDashboardRefresh()
        return
      }
      if (isTransientEvent(event)) {
        if (ingestClientEvent(event)) applySessionActivityEvent(event)
        scheduleDashboardRefresh()
        return
      }
      if (ingestClientEvent(event)) applyIngestedSessionEvent(event)
      else {
        // Transcript history can arrive ahead of the list. Advance only the
        // older summary on replay, without repeating notifications or sounds.
        const summary = sessionsRef.current.find(session => session.id === event.session_id)
        if (summary && (event.seq > latestSessionSeq(summary) ||
          (isSessionOutcomeEvent(event.type) && event.seq > latestSessionOutcomeSeq(summary)))) {
          applySessionActivityEvent(event)
        }
      }
    },
    [applyIngestedSessionEvent, applySessionActivityEvent, scheduleDashboardRefresh],
  )

  const {
    events,
    liveEvents,
    streamState,
    error: streamError,
    hasOlderEvents,
    hasNewerEvents,
    loadingOlderEvents,
    loadingNewerEvents,
    olderHistoryUnavailable,
    loadOlderEvents,
    loadNewerEvents,
    jumpToLatest,
    setFollowingTail,
    readHistoryDebug,
  } = useSessionEvents(selectedSessionID, {
    refreshKey: eventRefreshKey,
    historySyncKey,
    historyReady: activityCursorReady,
    includeDebugEvents: showDebugEvents,
    targetSeq: focusedEventSeq,
    liveStreamState: activityStreamState,
    networkAvailable: serverReachable,
  })

  const contextUsage = useMemo(() => latestTokenUsage(liveEvents), [liveEvents])

  const readDebugSnapshot = useCallback((): ClientDebugSnapshot => {
    const debugTransport = debugTransportRef.current
    const history = readHistoryDebug()
    const lastEvent = debugTransport.lastEvent
    return {
      stream: {
        connection: `${activityStreamState} · source ${debugTransport.sourceState}`,
        network: `${browserIsOnline() ? 'online' : 'offline'} · server ${serverReachable ? 'reachable' : 'unreachable'} · ${document.visibilityState}`,
        cursor: `${activityCursorRef.current} · opened after ${debugTransport.requestedCursor}`,
        attempts: `${debugTransport.attempts} · errors ${debugTransport.errors}`,
        opened: debugTime(debugTransport.openedAt),
        retry: debugTransport.retryAt ? `in ${Math.max(0, Math.ceil((debugTransport.retryAt - Date.now()) / 1000))}s` : 'none',
        lastError: debugTime(debugTransport.errorAt),
        resync: debugTransport.resyncs ? `${debugTransport.resyncs} · ${debugTransport.resyncReason} · ${debugTime(debugTransport.resyncAt)}` : 'none',
        received: `${debugTransport.received} · rejected ${debugTransport.rejected}`,
        lastEvent: lastEvent ? `${lastEvent.type} · ${lastEvent.transient ? 'transient' : 'durable'}` : 'none received this page load',
        eventSession: lastEvent ? `${lastEvent.session} #${lastEvent.seq} · global ${lastEvent.cursor}` : '—',
        eventReceived: lastEvent ? debugTime(lastEvent.receivedAt) : '—',
        eventCreated: lastEvent ? debugTime(lastEvent.createdAt) : '—',
      },
      history: {
        session: selectedSession ? `${selectedSession.title} (${selectedSession.id})` : 'none',
        sync: `${streamState} · boundary ${historySyncKey} · snapshot ${activityCursorReady ? 'ready' : 'pending'}`,
        sequences: `server ${selectedSession ? latestSessionSeq(selectedSession) : 0} · local durable ${history.lastDurableSeq}`,
        tail: `${history.tailHydrated ? 'validated' : 'not validated'} · ${history.followingTail ? 'following' : 'paused'}`,
        loaded: debugEventRange(events),
        live: debugEventRange(liveEvents),
        pages: `older ${hasOlderEvents ? 'yes' : 'no'}${loadingOlderEvents ? ' (loading)' : ''} · newer ${hasNewerEvents ? 'yes' : 'no'}${loadingNewerEvents ? ' (loading)' : ''}`,
        focus: focusedEventSeq > 0 ? `#${focusedEventSeq}` : 'live tail',
        error: streamError || 'none',
      },
      ...latestDebugMessage(events, liveEvents),
    }
  }, [activityCursorReady, activityStreamState, events, focusedEventSeq, hasNewerEvents, hasOlderEvents, historySyncKey, liveEvents, loadingNewerEvents, loadingOlderEvents, readHistoryDebug, selectedSession, serverReachable, streamError, streamState])

  const handleJumpToLatest = useCallback(() => {
    if (focusedEventSeq <= 0) return jumpToLatest()
    setFocusedEventSeq(0)
    const sessionID = selectedSessionIDRef.current
    if (appViewRef.current === 'session') {
      writeSelectedSessionRoute(sessionID, 'replace', 'session', sessionsRef.current)
    }
    return Promise.resolve()
  }, [focusedEventSeq, jumpToLatest])

  useEffect(() => {
    if (serverReachable && error) {
      setErroredSessionIDs((current) => addSetValue(current, selectedSessionIDRef.current))
    }
  }, [error, serverReachable])

  useEffect(() => {
    if (serverReachable && streamError) {
      setErroredSessionIDs((current) => addSetValue(current, selectedSessionIDRef.current))
    }
  }, [serverReachable, streamError])

  useEffect(() => {
    selectedEventsRef.current = liveEvents
  }, [liveEvents])

  const [detachedSession, setDetachedSession] = useState<string | null>(null)
  const handleFollowingTail = useCallback((following: boolean) => {
    setFollowingTail(following)
    setDetachedSession(following ? null : selectedSessionIDRef.current)
  }, [setFollowingTail])

  const latestSeq = Math.max(lastSeq(liveEvents), latestSessionSeq(selectedSession))
  const heldSeq = selectedSessionID ? effectiveNotificationAttentionSeqBySession[selectedSessionID] ?? 0 : 0
  const sharedSeq = Math.max(selectedSession?.read_seq ?? 0, positions[selectedSessionID ?? ''] ?? 0)
  useEffect(() => {
    if (!selectedSessionID || focusedEventSeq > 0 || !notificationAttentionRestored || appView !== 'session' ||
        mobileListOpen || hasNewerEvents || detachedSession === selectedSessionID || !latestSeq) return
    const id = selectedSessionID
    function check() {
      if (document.visibilityState !== 'visible' || !document.hasFocus() ||
          document.querySelector('[role="dialog"][data-state="open"], [aria-modal="true"]')) return
      const live = liveCompletion.current
      if (heldSeq >= latestSeq && sharedSeq < heldSeq && (live?.sessionID !== id || live.seq !== heldSeq)) return
      markSessionSeen(id, latestSeq)
      if (serverReachable && latestSeq > sharedSeq && (selectedSession?.status === 'idle' || selectedSession?.status === 'failed')) markRead(id, latestSeq)
    }
    check()
    window.addEventListener('focus', check)
    window.addEventListener('threave:completion-viewed', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('focus', check)
      window.removeEventListener('threave:completion-viewed', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [appView, detachedSession, focusedEventSeq, hasNewerEvents, heldSeq, latestSeq, markRead, markSessionSeen,
    mobileListOpen, notificationAttentionRestored, selectedSessionID, selectedSession?.status, serverReachable, sharedSeq])

  const loadSessions = useCallback(
    async (options: { showLoading?: boolean; resyncStream?: boolean } = {}) => {
      const showLoading = options.showLoading ?? sessionsRef.current.length === 0
      if (showLoading) {
        setLoadingSessions(true)
        setError('')
      } else {
        setRefreshingSessions(true)
      }
      try {
        const snapshot = await getSessionSnapshot({ include_archived: showArchivedSessions })
        setServerReachable(true)
        const recoveredError = sessionSyncErrorRef.current
        sessionSyncErrorRef.current = ''
        setError((current) => (current === recoveredError || isLikelyNetworkErrorMessage(current) ? '' : current))
        const nextSessions = snapshot.sessions
        // A session-list snapshot is not transcript history. Only advance the
        // replay boundary when all cached tails are also marked for recovery.
        if (!activitySnapshotReadyRef.current || options.resyncStream) {
          activityCursorRef.current = Math.max(activityCursorRef.current, snapshot.eventCursor)
          activitySnapshotReadyRef.current = true
          invalidateSessionEventTails()
          setHistorySyncKey((current) => current + 1)
        }
        const selectedID = selectedSessionIDRef.current
        const mergedSessions = (await includeSelectedSession(nextSessions, selectedID)).filter(
          (session) => showArchivedSessions || !session.archived_at,
        )
        const route = selectedSessionRouteFromLocation()
        const routeSelectedID = resolveSessionRouteSessionID(route, mergedSessions)
        const preferredRouteSelectedID = preferredSessionIDForRouteSlug(route, mergedSessions, selectedID)
        const resolvedRouteSelectedID = routeSelectedID ?? preferredRouteSelectedID
        const preserveSlugRoute = Boolean(route.sessionSlug && routeSelectedID)
        const nextSelectedID =
          overviewSelectedRef.current && !isSessionLocation()
            ? null
            : resolvedRouteSelectedID && mergedSessions.some((session) => session.id === resolvedRouteSelectedID)
              ? resolvedRouteSelectedID
              : !route.sessionSlug && selectedID && mergedSessions.some((session) => session.id === selectedID)
                ? selectedID
                : route.sessionSlug || route.sessionID
                  ? null
                  : (nextSessions[0]?.id ?? mergedSessions[0]?.id ?? null)

        const sortedSessions = sortSessions(preferFresherSessionSnapshots(mergedSessions, sessionsRef.current))
        void writePersistentCachedSessions(sortedSessions)
        sessionsRef.current = sortedSessions
        setSessions(sortedSessions)
        setActivityCursorReady(true)
        if (isUserSkillsLocation()) {
          selectedSessionIDRef.current = null
          setSelectedSessionID(null)
          overviewSelectedRef.current = false
          setOverviewSelected(false)
          setUserSkillsSelected(true)
        } else {
          const preserveDestination = preserveSlugRoute || isInsightsLocation() || eventSequenceFromLocation() > 0 ||
            (!nextSelectedID && Boolean(route.sessionSlug || route.sessionID))
          selectSession(nextSelectedID, preserveDestination ? 'none' : 'replace')
        }
        return true
      } catch (loadError) {
        // An unsuccessful bootstrap has no cursor/stream to trigger recovery.
        // Retry synchronization even for HTTP errors or malformed snapshots.
        setServerReachable(false)
        sessionSyncErrorRef.current = messageFromError(loadError)
        if (isNetworkRequestError(loadError)) {
          if (
            !offlineRootSelectionRestoredRef.current &&
            !isSessionLocation() &&
            !isUserSkillsLocation() && !isInsightsLocation() &&
            sessionsRef.current.length > 0
          ) {
            offlineRootSelectionRestoredRef.current = true
            const offlineSessionID = preferredCachedSessionID(sessionsRef.current)
            if (offlineSessionID) selectSession(offlineSessionID, 'none')
          }
        } else if (showLoading) {
          setError(messageFromError(loadError))
        }
        return false
      } finally {
        sessionListLoadedRef.current = true
        if (showLoading) {
          setLoadingSessions(false)
        } else {
          setRefreshingSessions(false)
        }
      }
    },
    [selectSession, showArchivedSessions],
  )

  const acknowledgeOutcome = useCallback(async (id: string, seq: number) => {
    await readThrough(id, seq)
    markSessionSeen(id, seq)
    clearNotificationAttentionForSession(id, seq)
  }, [clearNotificationAttentionForSession, markSessionSeen, readThrough])

  const handleDismissAllNotifications = useCallback(async (outcomes: Session[]) => {
    if (dismissingNotifications) return
    setDismissingNotifications(true)
    try {
      // Only acknowledge displayed results. A newer run may finish during a write.
      for (const session of outcomes) {
        await acknowledgeOutcome(session.id, latestSessionOutcomeSeq(session))
      }
    } catch (dismissError) {
      setError(messageFromError(dismissError))
    } finally {
      setDismissingNotifications(false)
    }
  }, [acknowledgeOutcome, dismissingNotifications])

  useEffect(() => {
    if (!activityCursorReady || !serverReachable) {
      setActivityStreamState('disconnected')
      return
    }
    const debugTransport = debugTransportRef.current
    let closed = false
    let source: EventSource | null = null
    let reconnectTimer: number | undefined
    let reconnectAttempt = 0
    let resyncing = false

    function closeSource() {
      source?.close()
      source = null
      debugTransport.sourceState = 'closed'
      debugTransport.retryAt = 0
    }

    function handleActivityMessage(message: MessageEvent<string>) {
      if (closed || resyncing) return
      try {
        const event = JSON.parse(message.data) as AgentEvent
        debugTransport.received += 1
        debugTransport.lastEvent = debugEventMetadata(event)
        handleActivityEvent(event)
        if (event.global_seq && event.global_seq > activityCursorRef.current) {
          activityCursorRef.current = event.global_seq
        }
      } catch {
        debugTransport.rejected += 1
        // A malformed sidebar event should not interrupt the selected transcript stream.
      }
    }

    function handleResyncRequired(reason: string) {
      if (closed || resyncing) return
      debugTransport.resyncs += 1
      debugTransport.resyncAt = Date.now()
      debugTransport.resyncReason = reason
      resyncing = true
      setActivityStreamState('loading')
      closeSource()
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer)
        reconnectTimer = undefined
      }
      void loadSessions({ showLoading: false, resyncStream: true }).then((synchronized) => {
        resyncing = false
        if (closed) return
        if (synchronized) {
          connect()
        } else {
          scheduleReconnect()
        }
      })
    }

    function scheduleReconnect() {
      if (closed || reconnectTimer !== undefined) return
      setActivityStreamState('reconnecting')
      const delay = Math.min(1000 * 2 ** reconnectAttempt, maximumActivityReconnectDelayMs)
      reconnectAttempt += 1
      debugTransport.retryAt = Date.now() + delay
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined
        connect()
      }, delay)
    }

    function connect() {
      if (closed || typeof EventSource === 'undefined') {
        if (typeof EventSource === 'undefined') setActivityStreamState('disconnected')
        return
      }
      closeSource()
      debugTransport.attempts += 1
      debugTransport.requestedCursor = activityCursorRef.current
      debugTransport.sourceState = 'connecting'
      const connectedSource = new EventSource(sessionActivityStreamURL(activityCursorRef.current, {
        clientID: activityClientIDRef.current,
        watchSessionID: selectedSessionIDRef.current,
        includeDebug: showDebugEventsRef.current,
        liveScope: 'all',
      }))
      source = connectedSource
      source.onopen = () => {
        if (closed || source !== connectedSource) return
        reconnectAttempt = 0
        debugTransport.sourceState = 'open'
        debugTransport.openedAt = Date.now()
        setServerReachable(true)
        setActivityStreamState('connected')
        setGoalRevision((current) => current + 1)
      }
      source.onerror = () => {
        if (closed || source !== connectedSource) return
        debugTransport.errors += 1
        debugTransport.errorAt = Date.now()
        closeSource()
        if (!browserIsOnline()) setServerReachable(false)
        scheduleReconnect()
      }
      for (const eventType of knownEventTypes) {
        source.addEventListener(eventType, (message) => {
          if (source === connectedSource) handleActivityMessage(message as MessageEvent<string>)
        })
      }
      source.addEventListener('stream.resync.required', () => {
        if (source === connectedSource) handleResyncRequired('stream.resync.required')
      })
      source.addEventListener('session.live.snapshot', (message) => {
        if (closed || source !== connectedSource) return
        try {
          const snapshot = JSON.parse((message as MessageEvent<string>).data) as {
            events?: AgentEvent[]
            watermarks?: Record<string, number>
          }
          replaceClientLiveEvents(snapshot.events ?? [], snapshot.watermarks ?? {})
        } catch {
          debugTransport.rejected += 1
        }
      })
    }

    setActivityStreamState('loading')
    connect()

    // Safari can suspend a page without an offline/error event. On return,
    // replace the potentially half-open stream and reconcile cached history.
    function handleVisible() {
      if (document.visibilityState === 'visible') handleResyncRequired('foreground return')
    }
    function handlePageShow(event: PageTransitionEvent) {
      if (event.persisted) handleResyncRequired('page restored (bfcache)')
    }
    document.addEventListener('visibilitychange', handleVisible)
    window.addEventListener('pageshow', handlePageShow)

    return () => {
      closed = true
      document.removeEventListener('visibilitychange', handleVisible)
      window.removeEventListener('pageshow', handlePageShow)
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer)
      }
      closeSource()
      setActivityStreamState('disconnected')
    }
  }, [activityCursorReady, handleActivityEvent, loadSessions, serverReachable])

  useEffect(() => {
    if (!browserIsOnline()) {
      sessionListLoadedRef.current = true
      setLoadingSessions(false)
      setActivityStreamState('disconnected')
      return
    }
    void loadSessions()
  }, [loadSessions])

  useEffect(() => {
    if (serverReachable || !browserIsOnline()) return

    let cancelled = false
    let retryTimer: number | undefined
    async function retry() {
      // WebKit cancels in-flight requests during navigation. Resume on pageshow.
      if (pageHiddenRef.current) return
      const synchronized = await loadSessions({ showLoading: false })
      if (!cancelled && !synchronized) {
        retryTimer = window.setTimeout(() => void retry(), offlineReconnectDelayMs)
      }
    }

    // Cancellation can precede pagehide. Let navigation settle before probing.
    retryTimer = window.setTimeout(() => void retry(), 100)
    return () => {
      cancelled = true
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
    }
  }, [connectivityRetryKey, loadSessions, serverReachable])

  useEffect(() => {
    if (!serverReachable || !selectedSessionID || selectedSession || loadingSessions || !sessionListLoadedRef.current) {
      return
    }
    void refreshSession(selectedSessionID).catch((refreshError) => {
      setError(messageFromError(refreshError))
    })
  }, [loadingSessions, refreshSession, selectedSession, selectedSessionID, serverReachable])

  async function handleCreate(params: {
    agent_type: AgentType
    title?: string
    workspace_path?: string
    agent_options?: SessionAgentOptions
    parent_session_id?: string
  }) {
    const parentSessionID = params.parent_session_id
    if (parentSessionID) {
      setCreatingChildSessionIDs((current) => addSetValue(current, parentSessionID))
    }
    setError('')
    try {
      const session = await createSession(params)
      applySession(session)
      if (parentSessionID) {
        setMobileListOpen(false)
        appViewRef.current = 'session'
        setAppView('session')
        setComposerFocusRequest((current) => current + 1)
        selectSession(session.id, 'push')
      } else {
        completeSessionSelection(session.id, 'push')
      }
      return session
    } finally {
      if (parentSessionID) {
        setCreatingChildSessionIDs((current) => removeSetValue(current, parentSessionID))
      }
    }
  }

  function openCreateChildSession(parentSessionID: string) {
    const parentSession = sessions.find((session) => session.id === parentSessionID)
    if (!parentSession) return
    setCreateParentSession(parentSession)
    setMobileListOpen(false)
    setCreateOpen(true)
  }

  function handleCreateOpenChange(open: boolean) {
    setCreateOpen(open)
    if (!open) {
      setInitialTask('')
      setCreateParentSession(null)
    }
  }

  async function handleMoveSession(parentSessionID: string | null) {
    if (!moveSessionID) return
    const updated = await updateSessionParent(moveSessionID, parentSessionID)
    applySession(updated)
    await loadSessions({ showLoading: false })
  }

  async function handleSubmitPrompt(
    content: string,
    agentOptions?: SubmitAgentOptions,
    attachments: MessageAttachment[] = [],
    queue = false,
    skills: SkillReference[] = [],
    clientSubmissionID = '',
    steerRunID?: string,
  ) {
    if (!selectedSessionID) {
      throw new Error('Select a session first.')
    }
    const requestSeq = latestSessionSeq(sessionsRef.current.find((session) => session.id === selectedSessionID) ?? null)
    const response = await submitMessage(
      selectedSessionID,
      content,
      agentOptions,
      attachments,
      queue,
      skills,
      clientSubmissionID,
      steerRunID,
    )
    // A steer can be acknowledged just as the run ends. SSE owns its status;
    // never turn an already-completed session back to "running" here.
    if (steerRunID) return response
    if (response.accepted_as !== 'queued') {
      const action = response.accepted_as === 'action' ? response.action : undefined
      applySubmissionAcknowledgement(selectedSessionID, response.status, requestSeq, action)
      if (action === 'clear') {
        void refreshSession(selectedSessionID).catch(() => undefined)
      }
    }
    return response
  }

  function applySubmissionAcknowledgement(
    sessionID: string,
    status: Session['status'],
    requestSeq: number,
    action?: SessionContextAction,
  ) {
    setSessions((current) => {
      const next = current.map((session) => {
        if (session.id !== sessionID || latestSessionSeq(session) > requestSeq) return session
        const updated = {
          ...session,
          status,
          ...(action === 'clear' ? { provider_session_id: undefined } : {}),
          completed_at: status === 'running' || action === 'clear' ? null : session.completed_at,
        }
        void writePersistentCachedSession(updated)
        return updated
      })
      sessionsRef.current = next
      return next
    })
  }

  async function handleCancel() {
    if (!selectedSessionID) {
      return
    }
    try {
      await cancelSession(selectedSessionID)
    } catch (cancelError) {
      setError(messageFromError(cancelError))
      if (cancelError instanceof APIError && cancelError.status === 409) {
        await refreshSession(selectedSessionID)
      }
      // The composer must not dequeue anything when cancellation was rejected.
      throw cancelError
    }
  }

  async function handleAnswerUserInput(requestID: string, answers: UserInputAnswers) {
    if (!selectedSessionID) {
      throw new Error('Select a session first.')
    }
    const sessionID = selectedSessionID
    try {
      await answerUserInput(sessionID, requestID, answers)
    } finally {
      setEventRefreshKey((value) => value + 1)
      void refreshSession(sessionID)
    }
  }

  async function handleResolvePermission(requestID: string, optionID: string) {
    if (!selectedSessionID) throw new Error('Select a session first.')
    const sessionID = selectedSessionID
    try {
      await resolvePermission(sessionID, requestID, optionID)
    } finally {
      setEventRefreshKey((value) => value + 1)
      void refreshSession(sessionID)
    }
  }

  function handleShowDebugEventsChange(nextShowDebugEvents: boolean) {
    setShowDebugEvents(nextShowDebugEvents)
    saveSessionDebugPreference(selectedSessionID, nextShowDebugEvents)
  }

  async function handleUpdateTitle(title: string) {
    if (!selectedSessionID) {
      return
    }
    const updated = await updateSessionTitle(selectedSessionID, title)
    applySession(updated)
  }

  async function handleUpdateWorkspace(workspacePath: string) {
    if (!selectedSessionID) {
      return
    }
    const updated = await updateSessionWorkspace(selectedSessionID, workspacePath)
    applySession(updated)
    if (selectedSessionIDRef.current !== selectedSessionID) return
    setWorkspaceFile(null)
    handleWorkspaceFileDirty(false)
    setWorkspaceFileNotice(null)
    if (appViewRef.current === 'files') {
      writeSelectedSessionRoute(selectedSessionID, 'replace', 'files', sessionsRef.current)
    }
  }

  async function handleMuteSession(sessionID: string, muted: boolean) {
    if (mutingSessionIDs.has(sessionID)) return
    setMutingSessionIDs(current => addSetValue(current, sessionID))
    try {
      applySession(await updateSessionMute(sessionID, muted))
    } catch (error) {
      setError(messageFromError(error))
    } finally {
      setMutingSessionIDs(current => removeSetValue(current, sessionID))
    }
  }

  async function handlePinSession(sessionID: string, pinned: boolean) {
    if (pinningSessionIDs.has(sessionID)) return
    const previous = sessionsRef.current.find((session) => session.id === sessionID)
    if (!previous || (pinned && previous.archived_at)) return

    const optimisticPinnedAt = pinned ? new Date().toISOString() : null
    setPinningSessionIDs((current) => addSetValue(current, sessionID))
    setSessions((current) => {
      const next = sortSessions(
        current.map((session) =>
          session.id === sessionID ? { ...session, pinned_at: optimisticPinnedAt } : session,
        ),
      )
      sessionsRef.current = next
      const optimistic = next.find((session) => session.id === sessionID)
      if (optimistic) void writePersistentCachedSession(optimistic)
      return next
    })

    try {
      const updated = await updateSessionPin(sessionID, pinned)
      applySession(updated)
    } catch (pinError) {
      setError(messageFromError(pinError))
      setSessions((current) => {
        const next = sortSessions(
          current.map((session) =>
            session.id === sessionID && session.pinned_at === optimisticPinnedAt
              ? { ...session, pinned_at: previous.pinned_at ?? null }
              : session,
          ),
        )
        sessionsRef.current = next
        const restored = next.find((session) => session.id === sessionID)
        if (restored) void writePersistentCachedSession(restored)
        return next
      })
    } finally {
      setPinningSessionIDs((current) => removeSetValue(current, sessionID))
    }
  }

  async function handleUpdateAgentOptions(agentOptions: SessionAgentOptions) {
    if (!selectedSessionID) {
      return
    }
    try {
      const updated = await updateSessionAgentOptions(selectedSessionID, agentOptions)
      applySession(updated)
      setError('')
    } catch (optionsError) {
      setError(messageFromError(optionsError))
    }
  }

  const handleUpdateRuntimeAgentOptions = useCallback(async (
    sessionID: string,
    options: SessionRuntimeAgentOptions,
    initializeIfAbsent = false,
  ): Promise<UpdateSessionRuntimeAgentOptionsResponse> => {
    try {
      const response = await updateSessionRuntimeAgentOptions(sessionID, options, initializeIfAbsent)
      applySession(response.session)
      setError('')
      return response
    } catch (optionsError) {
      setError(messageFromError(optionsError))
      throw optionsError
    }
  }, [applySession])

  function requestArchiveSession(sessionID = selectedSessionID) {
    if (!sessionID) {
      return
    }
    setConfirmArchiveSessionID(sessionID)
  }

  async function handleConfirmArchiveSession() {
    if (!confirmArchiveSessionID) {
      return
    }

    const sessionID = confirmArchiveSessionID
    const targetSession = sessions.find((session) => session.id === sessionID) ?? null
    const restoring = Boolean(targetSession?.archived_at)
    setArchivingSessionID(sessionID)
    setError('')
    try {
      const updatedSession = restoring ? await restoreSession(sessionID) : await archiveSession(sessionID)
      if (restoring) {
        applySession(updatedSession)
        selectSession(sessionID, 'replace')
      } else {
        if (selectedSessionIDRef.current === sessionID) {
          selectOverview('replace')
        }
        applySession(updatedSession)
      }
      setConfirmArchiveSessionID(null)
    } catch (archiveError) {
      setError(messageFromError(archiveError))
      if (archiveError instanceof APIError && archiveError.status === 409) {
        await refreshSession(sessionID)
      }
    } finally {
      setArchivingSessionID((current) => (current === sessionID ? null : current))
    }
  }

  function requestSessionAction(action: SessionContextAction) {
    if (!selectedSessionID) {
      return
    }
    setConfirmSessionAction({ action, sessionID: selectedSessionID })
  }

  async function handleConfirmSessionAction() {
    if (!confirmSessionAction) {
      return
    }

    const { action, sessionID } = confirmSessionAction
    setPendingSessionAction({ action, sessionID })
    setError('')
    try {
      const requestSeq = latestSessionSeq(sessionsRef.current.find((session) => session.id === sessionID) ?? null)
      const response = action === 'clear' ? await clearSession(sessionID) : await compactSession(sessionID)
      applySubmissionAcknowledgement(sessionID, response.status, requestSeq, action)
      if (action === 'clear') {
        void refreshSession(sessionID).catch(() => undefined)
      }
      setConfirmSessionAction(null)
    } catch (actionError) {
      setError(messageFromError(actionError))
      if (actionError instanceof APIError && actionError.status === 409) {
        await refreshSession(sessionID)
      }
    } finally {
      setPendingSessionAction((current) =>
        current?.action === action && current.sessionID === sessionID ? null : current,
      )
    }
  }

  const handleOpenWorkspacePath = useCallback(
    async (path: string) => {
      if (!selectedSessionID || !selectedSession) {
        return
      }

      setError('')
      try {
        const content = await getSessionFileContent(
          selectedSessionID,
          workspaceRelativeFilePath(path, selectedSession.workspace_path),
        )
        const currentSession = sessionsRef.current.find((item) => item.id === selectedSessionIDRef.current)
        if (!currentSession || workspaceIdentity(currentSession) !== workspace) return
        showWorkspaceFile(selectedSessionID, workspace, content)
        selectAppView('files', 'push', content.path, appViewRef.current === 'session')
      } catch (openError) {
        setError(messageFromError(openError))
      }
    },
    [selectAppView, selectedSession, selectedSessionID, showWorkspaceFile, workspace],
  )

  const handleOpenWorkspaceFile = useCallback(
    (file: WorkspaceFileContent) => {
      if (!workspaceSessionID || selectedSessionIDRef.current !== workspaceSessionID) return
      showWorkspaceFile(workspaceSessionID, workspace, file)
      selectAppView('files', 'push', file.path)
    },
    [selectAppView, showWorkspaceFile, workspace, workspaceSessionID],
  )

  const handleSavedWorkspaceFile = useCallback((file: WorkspaceFileContent) => {
    const current = openFileRef.current
    if (selectedSessionIDRef.current !== workspaceSessionID || current?.workspace !== workspace || current.file.path !== file.path) return
    setWorkspaceFile({ workspace, file })
    setWorkspaceFileNotice(null)
  }, [setWorkspaceFile, workspace, workspaceSessionID])

  const handleCloseWorkspaceFile = useCallback(() => {
    setWorkspaceFile(null)
    handleWorkspaceFileDirty(false)
    setWorkspaceFileNotice(null)
    if (window.history.state?.fromChat) {
      // Stop the file route from reopening the preview while Back is pending.
      appViewRef.current = 'session'
      setAppView('session')
      window.history.back()
      return
    }
    writeSelectedSessionRoute(selectedSessionIDRef.current, 'push', 'files', sessionsRef.current)
  }, [handleWorkspaceFileDirty, setWorkspaceFile])

  async function handleSpotlightResult(result: SpotlightSearchResult) {
    setError('')
    try {
      const session =
        sessionsRef.current.find((item) => item.id === result.session_id) ?? (await getSession(result.session_id))
      selectedSessionIDRef.current = session.id
      applySession(session)
      selectSession(session.id, 'none')
      setMobileListOpen(false)
      setOverviewSelected(false)
      setUserSkillsSelected(false)
      handleWorkspaceFileDirty(false)

      if ((result.kind === 'file' || result.kind === 'agent_instruction') && result.path) {
        const file = await getSessionFileContent(session.id, result.path)
        if (selectedSessionIDRef.current !== session.id) return
        appViewRef.current = 'files'
        setAppView('files')
        showWorkspaceFile(session.id, workspaceIdentity(session), file)
        setFocusedEventSeq(0)
        setFocusedFileLine(result.line_number ?? 0)
        writeSpotlightResultRoute(session, sessionsRef.current, 'files', result.path, {
          line: result.line_number,
        })
        return
      }

      appViewRef.current = 'session'
      setAppView('session')
      setComposerFocusRequest((current) => current + 1)
      setWorkspaceFile(null)
      setFocusedFileLine(0)
      setFocusedEventSeq(result.event_seq ?? 0)
      setFocusedEventRequest((current) => current + 1)
      writeSpotlightResultRoute(session, sessionsRef.current, 'session', null, {
        eventSeq: result.event_seq,
      })
    } catch (searchResultError) {
      setError(messageFromError(searchResultError))
    }
  }

  const handleSelectConversationSeq = useCallback((seq: number) => {
    const session = sessionsRef.current.find((item) => item.id === selectedSessionIDRef.current)
    if (!session || !Number.isSafeInteger(seq) || seq <= 0) return
    appViewRef.current = 'session'
    setAppView('session')
    setFocusedFileLine(0)
    setFocusedEventSeq(seq)
    setFocusedEventRequest((current) => current + 1)
    writeSpotlightResultRoute(session, sessionsRef.current, 'session', null, { eventSeq: seq })
  }, [])

  const handleShowArchivedSessionsChange = useCallback(
    (showArchived: boolean) => {
      showArchivedSessionsRef.current = showArchived
      setShowArchivedSessions(showArchived)
      if (showArchived) return

      const currentSessions = sessionsRef.current
      const nextSessions = currentSessions.filter((session) => !session.archived_at)
      sessionsRef.current = nextSessions
      setSessions(nextSessions)

      const selected = currentSessions.find((session) => session.id === selectedSessionIDRef.current)
      if (selected?.archived_at) {
        selectOverview('replace')
      }
    },
    [selectOverview],
  )

  function openGlobalMenu(menu: 'inbox' | 'preferences') {
    if (!layout.desktop) setMobileListOpen(true)
    setGlobalMenu(menu)
  }

  const renderAppMenu = () => (
    <AppMenu
      open={globalMenu === 'preferences'}
      onOpenChange={open => setGlobalMenu(open ? 'preferences' : null)}
      themePreference={theme.preference}
      onThemeChange={theme.setPreference}
      density={theme.density}
      onDensityChange={theme.setDensity}
      showArchived={showArchivedSessions}
      onShowArchivedChange={handleShowArchivedSessionsChange}
      release={release}
    />
  )

  const [requestFocus, setRequestFocus] = useState<{ id: string } | null>(null)
  const openInboxSession = (id: string) => {
    const session = sessionsRef.current.find(item => item.id === id)
    const pending = session?.pending_input || (session?.pending_permission_count ?? 0) > 0
    setRequestFocus(pending ? { id } : null)
    completeSessionSelection(id)
  }
  const renderNotificationsPopover = () => (
    <NotificationsPopover
      open={globalMenu === 'inbox'}
      onOpenChange={open => setGlobalMenu(open ? 'inbox' : null)}
      notifications={inbox.outcomes}
      requests={inbox.requests}
      offline={!serverReachable}
      supported={pushNotifications.supported}
      status={pushNotifications.status}
      error={pushNotifications.error}
      soundEnabled={pushNotifications.soundEnabled}
      dismissing={dismissingNotifications}
      onSelectSession={openInboxSession}
      onDismissAll={handleDismissAllNotifications}
      onEnable={() => void pushNotifications.enable()}
      onDisable={() => void pushNotifications.disable()}
      onSoundEnabledChange={pushNotifications.setSoundEnabled}
    />
  )

  const chatErrorMessage = serverReachable ? error || streamError : ''
  const visibleErrorSessionIDs = new Set(erroredSessionIDs)
  if (selectedSession && chatErrorMessage) {
    visibleErrorSessionIDs.add(selectedSession.id)
  }
  const sessionListProps = {
    sessions,
    selectedSessionID,
    errorSessionIDs: visibleErrorSessionIDs,
    lastSeenSeqBySession: effectiveLastSeenSeqBySession,
    loading: loadingSessions || refreshingSessions,
    onSelect: (sessionID: string) => requestSessionSelection(sessionID, 'push'),
    pinningSessionIDs,
    mutingSessionIDs,
    onMuteChange: serverReachable ? handleMuteSession : undefined,
    onPinChange: serverReachable
      ? (sessionID: string, pinned: boolean) => void handlePinSession(sessionID, pinned)
      : undefined,
    creatingChildSessionIDs,
    onCreateChild: serverReachable
      ? openCreateChildSession
      : undefined,
    onMove: serverReachable
      ? (sessionID: string) => {
          setMobileListOpen(false)
          setMoveSessionID(sessionID)
        }
      : undefined,
    archivingSessionID,
    onSubagents: serverReachable && !subagents ? (parent: Session, action: SubagentAction) => {
      if (action === 'archive') setMobileListOpen(false)
      setSubagents({ parent, action })
    } : undefined,
    onArchive: serverReachable
      ? (sessionID: string) => requestArchiveSession(sessionID)
      : undefined,
    overviewSelected: overviewSelected && !insightsSelected,
    onOverview: () => selectOverview('push'),
    userSkillsSelected,
    onUserSkills: () => selectUserSkills('push'),
    onSearch: serverReachable
      ? () => {
          setMobileListOpen(false)
          setSpotlightOpen(true)
        }
      : undefined,
    onCreate: () => {
      setCreateParentSession(null)
      setCreateOpen(true)
    },
    createDisabled: !serverReachable,
    notificationAction: renderNotificationsPopover(),
    appMenuAction: renderAppMenu(),
  }
  const commands = [
    ...(serverReachable ? [{ id: 'create', label: 'New session', run: sessionListProps.onCreate }] : []),
    { id: 'inbox', label: 'Inbox · Notifications', run: () => openGlobalMenu('inbox') },
    { id: 'home', label: 'Home', run: sessionListProps.onOverview },
    { id: 'overview', label: 'Insights · Overview', run: selectInsights },
    { id: 'skills', label: 'User skills', run: sessionListProps.onUserSkills },
    { id: 'preferences', label: 'Preferences · Appearance and density', run: () => openGlobalMenu('preferences') },
    { id: 'archive', label: showArchivedSessions ? 'Hide archived sessions' : 'Show archived sessions',
      run: () => handleShowArchivedSessionsChange(!showArchivedSessions) },
    ...(selectedSession && serverReachable ? [
      { id: 'chat', label: 'Open chat', run: () => selectAppView('session') },
      { id: 'files', label: 'Open files', run: () => selectAppView('files') },
      { id: 'terminal', label: 'Open terminal', run: () => selectAppView('console') },
      { id: 'settings', label: 'Session settings', run: () => selectAppView('settings') },
      { id: 'inspector', label: layout.inspectorVisible ? 'Close inspector' : 'Open inspector',
        run: () => layout.toggle('right') },
      ...(!selectedSession.archived_at ? [{ id: 'child', label: 'New child session',
        run: () => openCreateChildSession(selectedSession.id) }] : []),
    ] : []),
  ]
  const workspaceTarget = {
    currentWorkspace: selectedSession?.workspace_path ?? '',
    newWorkspace,
    onWorkspace: setNewWorkspace,
    createDisabled: !serverReachable,
  }
  const list = <SessionList {...sessionListProps} variant="integrated" />
  const mobileList = <SessionList {...sessionListProps} variant="embedded" />
  const [externalInsertion, setExternalInsertion] = useState<PromptInsertion | null>(null)
  const insertSkill = (sessionID: string, skill: SkillReference) => {
    const destination = sessionsRef.current.find(item => item.id === sessionID && !item.archived_at)
    if (!destination || !serverReachable) {
      setError('This session is unavailable. Choose a current session to insert the skill.')
      return
    }
    setExternalInsertion({ sessionID, prompt: '', skill })
    completeSessionSelection(sessionID)
  }
  // Keep one return target per child so nested inspection and reloads
  // preserve the original parent. Only honor the current server parent.
  const workReturns = useRef(new Map<string, string>())
  function rememberWorkParent(child: string, parent: string) {
    workReturns.current.set(child, parent)
    try { sessionStorage.setItem('threave.work-parent.' + child, parent) } catch { /* Memory only. */ }
  }
  function returnToParent(child: string, parent: string) {
    let target = workReturns.current.get(child)
    workReturns.current.delete(child)
    try {
      target ??= sessionStorage.getItem('threave.work-parent.' + child) ?? undefined
      sessionStorage.removeItem('threave.work-parent.' + child)
    } catch { /* Memory only. */ }
    if (target === parent) openWork(parent, child)
    else completeSessionSelection(parent)
  }
  const childrenCount = selectedSessionID ? sessions.filter(item => item.parent_session_id === selectedSessionID && !item.archived_at).length : 0
  const expectedChildren = selectedSession?.child_count ?? 0
  const openWork = (id: string, child?: string) => {
    setWorkReturnFocus(child ? { parent: id, child } : null)
    appViewRef.current = 'work'
    setAppView('work')
    selectSession(id)
    setMobileListOpen(false)
  }
  // A deep link can select a parent outside the current root page.
  useEffect(() => {
    if (appView !== 'work' || !serverReachable || !selectedSessionID || childrenCount >= expectedChildren) return
    const controller = new AbortController()
    void directSessionChildren(selectedSessionID, controller.signal).then(children => {
      if (controller.signal.aborted) return
      const known = new Set(sessionsRef.current.map(session => session.id))
      for (const child of children) if (!known.has(child.id)) applySession(child)
    }).catch(error => {
      if (!controller.signal.aborted) setError(messageFromError(error))
    })
    return () => controller.abort()
  }, [appView, applySession, childrenCount, expectedChildren, selectedSessionID, serverReachable])

  const displayedAppView: AppView = serverReachable || appView === 'files' || appView === 'work' ? appView : 'session'
  const confirmActionPending =
    pendingSessionAction !== null &&
    confirmSessionAction !== null &&
    pendingSessionAction.sessionID === confirmSessionAction.sessionID &&
    pendingSessionAction.action === confirmSessionAction.action
  const confirmArchiveSession = confirmArchiveSessionID
    ? (sessions.find((session) => session.id === confirmArchiveSessionID) ?? null)
    : null
  const confirmArchivePending = confirmArchiveSessionID !== null && archivingSessionID === confirmArchiveSessionID
  const renderViewToggle = (consoleActions?: ConsoleActions) => (
    <SessionViewNavigation
      view={displayedAppView}
      childCount={Math.max(childrenCount, expectedChildren)}
      consoleActions={consoleActions}
      inspectorOpen={layout.inspectorVisible}
      onToggleInspector={trigger => {
        drawerOpener.current = trigger
        layout.toggle('right')
      }}
      onSelect={(view) => {
        if (serverReachable || view === 'session' || view === 'work') selectAppView(view)
      }}
    />
  )
  const viewToggle = renderViewToggle()
  const openSessionsButton = (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      aria-label="Open sessions"
      onClick={() => setMobileListOpen(true)}
      className="h-9 w-9 shrink-0 text-muted-foreground hover:bg-background/50 hover:text-foreground lg:hidden"
    >
      <Menu />
    </Button>
  )
  const currentSessionRoute = selectedSessionRouteFromLocation()
  const resolvingInitialSessionSelection = loadingSessions && !selectedSessionID
  const unresolvedRouteSessionKey = resolvingInitialSessionSelection
    ? (currentSessionRoute.sessionSlug ?? currentSessionRoute.sessionID ?? 'initial-session-selection')
    : null
  const resolvingSelectedSessionID = selectedSession ? null : (selectedSessionID ?? unresolvedRouteSessionKey)
  const resolvingChatSessionID = selectedSession ? null : (selectedSessionID ?? unresolvedRouteSessionKey)
  const isOverview = overviewSelected && selectedSessionID === null
  const isUserSkills = userSkillsSelected && selectedSessionID === null
  const isInsights = isOverview && insightsSelected
  const fileDirectory = useRef({ sessionID: '', path: '' })
  const unavailableSessionRoute = !loadingSessions && isSessionLocation() && !selectedSession &&
    serverReachable

  const inspector = (
    <RunHealthRail
      session={selectedSession}
      resolvingSessionID={resolvingSelectedSessionID}
      events={events}
      activityEvents={liveEvents}
      streamState={streamState}
      streamError={chatErrorMessage}
      fileRefreshKey={fileRefreshKey}
      usage={contextUsage}
      inspector={{
        sessions,
        read: effectiveLastSeenSeqBySession,
        git: workspaceGit.summary,
        onOpenRequest: id => {
          layout.closeDrawer()
          openInboxSession(id)
        },
        onOpenPath: path => {
          layout.closeDrawer()
          void handleOpenWorkspacePath(path)
        },
        onShowFiles: () => {
          layout.closeDrawer()
          selectAppView('files')
        },
      }}
      contentMode={railContent.mode}
      onContentModeChange={railContent.setMode}
      contentActive={layout.inspectorVisible}
      hasOlderEvents={hasOlderEvents}
      hasNewerEvents={hasNewerEvents}
      loadingOlderEvents={loadingOlderEvents}
      loadingNewerEvents={loadingNewerEvents}
      onLoadOlderEvents={loadOlderEvents}
      onLoadNewerEvents={loadNewerEvents}
      onJumpToLatest={handleJumpToLatest}
      visibleSequenceRange={transcriptVisibleRange}
      focusedEventSeq={focusedEventSeq}
      onSelectConversationSeq={seq => { layout.closeDrawer(); handleSelectConversationSeq(seq) }}
      onClear={() => {
        requestSessionAction('clear')
        return Promise.resolve()
      }}
      onCompact={() => {
        requestSessionAction('compact')
        return Promise.resolve()
      }}
      onToggleArchive={() => {
        requestArchiveSession()
        return Promise.resolve()
      }}
      onOpenFile={file => { layout.closeDrawer(); handleOpenWorkspaceFile(file) }}
      clearPending={
        selectedSession
          ? pendingSessionAction?.sessionID === selectedSession.id && pendingSessionAction.action === 'clear'
          : false
      }
      compactPending={
        selectedSession
          ? pendingSessionAction?.sessionID === selectedSession.id && pendingSessionAction.action === 'compact'
          : false
      }
      archivePending={selectedSession ? archivingSessionID === selectedSession.id : false}
      offline={!serverReachable}
    />
  )

  return (
    <ClientDebugContext.Provider value={clientDebug}>
    <WorkspaceGitReporter.Provider value={workspaceGit.report}>
    <FileDirectory.Provider value={fileDirectory}>
    <main className="app-shell" style={{ '--tree-size': layout.left.value + 'px' } as CSSProperties}>
      {layout.desktop && (
        <ApplicationHeader {...sessionListProps} {...workspaceTarget}
          sidebar={layout.sidebar} onToggleSidebar={() => layout.toggle('left')} />
      )}
      <div className="workspace-panes flex min-h-0 flex-1">
      {layout.desktop && (
        <div className={cn('min-h-0 shrink-0', layout.sidebar ? 'flex' : 'hidden')} style={{ width: layout.left.value }}>
          {list}
        </div>
      )}
      {layout.sidebar && <PaneResizeHandle {...layout.pane('left')} />}

      <section className="command-workspace flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {unavailableSessionRoute ? (
            <section className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <h2 className="text-lg font-semibold">Session unavailable</h2>
              <p className="max-w-md text-sm text-muted-foreground">
                {serverReachable ? 'This session link could not be resolved. Choose a session to continue.' : 'This session is not saved on this device. Reconnect or choose a saved session.'}
              </p>
              <Button variant="outline" onClick={() => setMobileListOpen(true)}>Choose session</Button>
            </section>
          ) : !serverReachable && (isInsights || isUserSkills) ? (
            <OfflineGlobalView onOpenSessions={() => setMobileListOpen(true)} />
          ) : isOverview && !isInsights ? (
            <WorkspaceHome sessions={sessions} read={effectiveLastSeenSeqBySession}
              offline={!serverReachable} loading={loadingSessions}
              onOpenSession={openInboxSession} onOpenWork={openWork}
              onNewSession={sessionListProps.onCreate} onOpenInsights={selectInsights}
              mobileNavigation={layout.desktop ? undefined : openSessionsButton}
              guideAction={serverReachable && !showGuide && !loadingSessions ? (
                <Button ref={guideButton} variant="ghost" onClick={() => setGuideOpen(true)}>Guide</Button>
              ) : null}
              guide={showGuide ? (
                <FirstUse agents={createAgents} hasHistory={sessions.length > 0}
                  onStart={prompt => {
                    setInitialTask(prompt)
                    sessionListProps.onCreate()
                  }}
                  onOpenSkills={sessionListProps.onUserSkills} onDismiss={dismissGuide} />
              ) : null} />
          ) : isInsights ? (
            <DashboardOverview
              refreshKey={dashboardRefreshKey}
              onOpenSession={(sessionID) => requestSessionSelection(sessionID, 'push')}
              onOpenSessions={() => setMobileListOpen(true)}
              onCreate={() => setCreateOpen(true)}
            />
          ) : isUserSkills ? (
            <Suspense fallback={<div role="status" className="p-6 text-sm text-muted-foreground">Loading user skills…</div>}>
              <RepositorySkills userScope targets={sessions} onInsert={insertSkill} onOpenSessions={() => setMobileListOpen(true)} />
            </Suspense>
          ) : isSessionSettingsView(displayedAppView) ? (
            <>
              <div
                data-testid="mobile-floating-settings-header"
                className="mobile-floating-header-shell pointer-events-none absolute inset-x-0 z-20 p-3 lg:hidden"
              >
                <FilesWorkspaceHeader
                  session={selectedSession}
                  resolvingSessionID={resolvingSelectedSessionID}
                  fallbackTitle="Settings"
                  errorMessage={chatErrorMessage}
                  leadingAction={openSessionsButton}
                  headerActions={viewToggle}
                  showParentSession={false}
                  onUpdateTitle={handleUpdateTitle}
                  onUpdateWorkspace={handleUpdateWorkspace}
                  hasUnsavedWorkspaceFile={workspaceFileDirty}
                  onUpdateAgentOptions={handleUpdateAgentOptions}
                  showDebugEvents={showDebugEvents}
                  onShowDebugEventsChange={handleShowDebugEventsChange}
                />
              </div>
              <div
                data-testid="floating-settings-header"
                className="session-toolbar pointer-events-none absolute inset-x-0 top-0 z-20 hidden p-3 lg:block"
              >
                <FilesWorkspaceHeader
                  session={selectedSession}
                  resolvingSessionID={resolvingSelectedSessionID}
                  fallbackTitle="Settings"
                  errorMessage={chatErrorMessage}
                  headerActions={viewToggle}
                  showParentSession={false}
                  onUpdateTitle={handleUpdateTitle}
                  onUpdateWorkspace={handleUpdateWorkspace}
                  hasUnsavedWorkspaceFile={workspaceFileDirty}
                  onUpdateAgentOptions={handleUpdateAgentOptions}
                  showDebugEvents={showDebugEvents}
                  onShowDebugEventsChange={handleShowDebugEventsChange}
                />
              </div>
              <SessionSettingsPage
                onInsertSkill={insertSkill}
                section={displayedAppView}
                onMuteChange={handleMuteSession}
                muteDisabled={!serverReachable || mutingSessionIDs.has(selectedSessionID ?? '')}
                onSelectSection={selectAppView}
                scheduleRefreshKey={lastSeq(liveEvents.filter((event) => event.type.startsWith('schedule.')))}
                onOpenFile={(path) => void handleOpenWorkspacePath(path)}
                mobileSessionOverview={(
                  <RunHealthRail
                    session={selectedSession}
                    resolvingSessionID={resolvingSelectedSessionID}
                    events={events}
                    activityEvents={liveEvents}
                    streamState={streamState}
                    streamError={chatErrorMessage}
                    showUtilityContent={false}
                    onClear={() => {
                      requestSessionAction('clear')
                      return Promise.resolve()
                    }}
                    onCompact={() => {
                      requestSessionAction('compact')
                      return Promise.resolve()
                    }}
                    onToggleArchive={() => {
                      requestArchiveSession()
                      return Promise.resolve()
                    }}
                    clearPending={
                      selectedSession
                        ? pendingSessionAction?.sessionID === selectedSession.id && pendingSessionAction.action === 'clear'
                        : false
                    }
                    compactPending={
                      selectedSession
                        ? pendingSessionAction?.sessionID === selectedSession.id && pendingSessionAction.action === 'compact'
                        : false
                    }
                    archivePending={selectedSession ? archivingSessionID === selectedSession.id : false}
                    offline={!serverReachable}
                    debugEnabled={clientDebug}
                    onToggleDebug={toggleClientDebug}
                  />
                )}
                session={selectedSession}
                resolvingSessionID={resolvingSelectedSessionID}
                showDebugEvents={showDebugEvents}
                onUpdateTitle={handleUpdateTitle}
                onUpdateWorkspace={handleUpdateWorkspace}
                hasUnsavedWorkspaceFile={workspaceFileDirty}
                onUpdateAgentOptions={handleUpdateAgentOptions}
                onShowDebugEventsChange={handleShowDebugEventsChange}
              />
            </>
          ) : displayedAppView === 'work' && selectedSession ? (
            <div className="flex h-full min-h-0 flex-col">
              <ChatSessionHeader session={selectedSession} headerActions={viewToggle}
                leadingAction={layout.desktop ? undefined : openSessionsButton} errorMessage={chatErrorMessage}
                onSelectParent={openWork} />
              <SessionWork session={selectedSession} sessions={sessions} events={liveEvents}
                read={effectiveLastSeenSeqBySession} offline={!serverReachable}
                returnFocusChildId={workReturnFocus?.parent === selectedSession.id ? workReturnFocus.child : undefined}
                onOpenSource={handleSelectConversationSeq}
                onOpenChild={id => {
                  rememberWorkParent(id, selectedSession.id)
                  completeSessionSelection(id)
                }}
                onDraft={prompt => {
                  setExternalInsertion({ sessionID: selectedSession.id, prompt })
                  selectAppView('session')
                }}
                onArchive={async (id, seq) => {
                  applySession(await archiveReviewedChild(selectedSession.id, id, seq))
                }}
                onRefresh={async () => {
                  if (!await loadSessions({ showLoading: false })) throw new Error('Could not refresh sessions.')
                }} />
            </div>
          ) : displayedAppView === 'console' ? (
            <HostConsole
              palette={theme.palette}
              session={selectedSession}
              resolvingSessionID={resolvingSelectedSessionID}
              resolvedTheme={theme.resolvedTheme}
              headerActions={renderViewToggle}
              mobileLeadingAction={openSessionsButton}
            />
          ) : displayedAppView === 'files' ? (
            <>
              <div
                data-testid="mobile-floating-files-header"
                className="mobile-floating-header-shell pointer-events-none absolute inset-x-0 z-20 p-3 lg:hidden"
              >
                <FilesWorkspaceHeader
                  session={selectedSession}
                  resolvingSessionID={resolvingSelectedSessionID}
                  errorMessage={chatErrorMessage}
                  leadingAction={openSessionsButton}
                  headerActions={viewToggle}
                  onUpdateTitle={handleUpdateTitle}
                  onUpdateWorkspace={handleUpdateWorkspace}
                  hasUnsavedWorkspaceFile={workspaceFileDirty}
                  onUpdateAgentOptions={handleUpdateAgentOptions}
                  showDebugEvents={showDebugEvents}
                  onShowDebugEventsChange={handleShowDebugEventsChange}
                  onClear={() => {
                    requestSessionAction('clear')
                    return Promise.resolve()
                  }}
                  onCompact={() => {
                    requestSessionAction('compact')
                    return Promise.resolve()
                  }}
                  onToggleArchive={() => {
                    requestArchiveSession()
                    return Promise.resolve()
                  }}
                  clearPending={
                    selectedSession
                      ? pendingSessionAction?.sessionID === selectedSession.id &&
                        pendingSessionAction.action === 'clear'
                      : false
                  }
                  compactPending={
                    selectedSession
                      ? pendingSessionAction?.sessionID === selectedSession.id &&
                        pendingSessionAction.action === 'compact'
                      : false
                  }
                  archivePending={selectedSession ? archivingSessionID === selectedSession.id : false}
                />
              </div>
              <div
                data-testid="floating-files-header"
                className="session-toolbar pointer-events-none absolute inset-x-0 top-0 z-20 hidden p-3 lg:block"
              >
                <FilesWorkspaceHeader
                  session={selectedSession}
                  resolvingSessionID={resolvingSelectedSessionID}
                  errorMessage={chatErrorMessage}
                  headerActions={viewToggle}
                  onUpdateTitle={handleUpdateTitle}
                  onUpdateWorkspace={handleUpdateWorkspace}
                  hasUnsavedWorkspaceFile={workspaceFileDirty}
                  onUpdateAgentOptions={handleUpdateAgentOptions}
                  showDebugEvents={showDebugEvents}
                  onShowDebugEventsChange={handleShowDebugEventsChange}
                  onClear={() => {
                    requestSessionAction('clear')
                    return Promise.resolve()
                  }}
                  onCompact={() => {
                    requestSessionAction('compact')
                    return Promise.resolve()
                  }}
                  onToggleArchive={() => {
                    requestArchiveSession()
                    return Promise.resolve()
                  }}
                  clearPending={
                    selectedSession
                      ? pendingSessionAction?.sessionID === selectedSession.id &&
                        pendingSessionAction.action === 'clear'
                      : false
                  }
                  compactPending={
                    selectedSession
                      ? pendingSessionAction?.sessionID === selectedSession.id &&
                        pendingSessionAction.action === 'compact'
                      : false
                  }
                  archivePending={selectedSession ? archivingSessionID === selectedSession.id : false}
                />
              </div>
              {openWorkspaceFile && workspaceFileNotice ? (
                <p role="status" className="shrink-0 border-b px-4 py-2 text-sm">
                  {workspaceFileNotice === 'deleted'
                    ? (workspaceFileDirty ? 'This file was deleted from disk. Your draft is preserved.' : 'This file was deleted from disk.')
                    : workspaceFileNotice === 'draft-conflict'
                      ? 'This file changed on disk. Your draft is preserved.'
                      : 'This file changed on disk.'}
                </p>
              ) : null}
              <WorkspaceFilesView
                session={selectedSession}
                resolvingSessionID={resolvingSelectedSessionID}
                refreshKey={fileRefreshKey}
                selectedFile={openWorkspaceFile}
                resolvedTheme={theme.resolvedTheme}
                onOpenFile={handleOpenWorkspaceFile}
                onFileSaved={handleSavedWorkspaceFile}
                onCloseFile={handleCloseWorkspaceFile}
                onDirtyChange={handleWorkspaceFileDirty}
                focusedLine={focusedFileLine}
                offline={!serverReachable}
              />
            </>
          ) : (
            <SessionDetail
              inputDrafts={inputDrafts}
              key={selectedSessionID ?? resolvingChatSessionID}
              session={selectedSession}
              resolvingSessionID={resolvingChatSessionID}
              events={events}
              liveEvents={liveEvents}
              goalRevision={goalRevision}
              streamState={streamState}
              hasOlderEvents={hasOlderEvents}
              hasNewerEvents={hasNewerEvents}
              loadingOlderEvents={loadingOlderEvents}
              loadingNewerEvents={loadingNewerEvents}
              olderHistoryUnavailable={olderHistoryUnavailable}
              onLoadOlderEvents={loadOlderEvents}
              onLoadNewerEvents={loadNewerEvents}
              onJumpToLatest={handleJumpToLatest}
              onFollowingTailChange={handleFollowingTail}
              errorMessage={chatErrorMessage}
              showDebugEvents={showDebugEvents}
              onSubmitPrompt={handleSubmitPrompt}
              onUpdateAgentOptions={handleUpdateAgentOptions}
              onUpdateRuntimeAgentOptions={handleUpdateRuntimeAgentOptions}
              onAnswerUserInput={handleAnswerUserInput}
              onResolvePermission={handleResolvePermission}
              onCancel={handleCancel}
              onOpenFilePath={handleOpenWorkspacePath}
              onComposerFocus={handleComposerFocus}
              composerFocusRequest={composerFocusRequest}
              onErrorMessageChange={setError}
              focusedEventSeq={focusedEventSeq}
              focusedEventRequest={focusedEventRequest}
              onVisibleSequenceRangeChange={setTranscriptVisibleRange}
              headerActions={viewToggle}
              mobileLeadingAction={openSessionsButton}
              offline={!serverReachable}
              focusPendingRequest={requestFocus?.id === selectedSessionID}
              onRequestFocused={() => setRequestFocus(null)}
              externalInsertion={externalInsertion}
              onExternalInserted={(insertion, error) => {
                setExternalInsertion(current => current === insertion ? null : current)
                if (error) setError(error)
              }}
              onSelectParent={id => selectedSessionID && returnToParent(selectedSessionID, id)}
            />
          )}
        </div>
      </section>

      {layout.docked && <PaneResizeHandle {...layout.pane('right')} />}
      <div className={cn('inspector-dock min-h-0 shrink-0', layout.docked ? 'flex' : 'hidden')}
        style={{ width: layout.right.value }}>
        {!layout.drawer && (layout.docked || railContent.mode === 'blocks') && inspector}
      </div>
      </div>

      {selectedSession && (
        <WorkspaceStatus
          workspace={selectedSession.workspace_path}
          permissionPolicy={effectivePermissionPolicy(selectedSession)}
          summary={workspaceGit.summary}
          usage={contextUsage}
          palette={theme.palette}
          density={theme.density}
          stream={streamState}
          offline={!serverReachable}
          onOpenFiles={() => selectAppView('files')}
        />
      )}

      <Dialog open={layout.drawer} onOpenChange={open => { if (!open) layout.closeDrawer() }}>
        <DialogContent aria-describedby={undefined} className="inspector-drawer"
          onCloseAutoFocus={event => {
            if (drawerOpener.current?.isConnected) {
              event.preventDefault()
              drawerOpener.current.focus()
            }
          }}>
          <DialogTitle className="border-b px-4 py-3 text-base">Inspector</DialogTitle>
          <div className="min-h-0 overflow-y-auto">{inspector}</div>
        </DialogContent>
      </Dialog>

      <SessionActionConfirmDialog
        request={confirmSessionAction}
        session={
          confirmSessionAction
            ? (sessions.find((session) => session.id === confirmSessionAction.sessionID) ?? null)
            : null
        }
        pending={confirmActionPending}
        onOpenChange={(open) => {
          if (!open && !pendingSessionAction) {
            setConfirmSessionAction(null)
          }
        }}
        onConfirm={() => void handleConfirmSessionAction()}
      />
      <SpotlightSearch
        commands={commands}
        open={spotlightOpen}
        sessionID={selectedSessionID}
        onOpenChange={setSpotlightOpen}
        onSelect={(result) => void handleSpotlightResult(result)}
      />
      {subagents && <SubagentDialog {...subagents} offline={!serverReachable}
        onClose={() => setSubagents(null)}
        onRead={acknowledgeOutcome}
        onArchive={async (parentID, id, seq) => {
          applySession(await archiveReviewedChild(parentID, id, seq))
        }}
        onRefresh={() => loadSessions({ showLoading: false })}
      />}
      <ArchiveSessionConfirmDialog
        session={confirmArchiveSession}
        pending={confirmArchivePending}
        onOpenChange={(open) => {
          if (!open && !archivingSessionID) {
            setConfirmArchiveSessionID(null)
          }
        }}
        onConfirm={() => void handleConfirmArchiveSession()}
      />
      <Dialog open={mobileListOpen} onOpenChange={setMobileListOpen}>
        <DialogContent
          aria-describedby={undefined}
          showClose={false}
          className="command-chat-header grid max-h-[min(42rem,calc(100dvh-4rem))] w-[calc(100vw-1.5rem)] max-w-md grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden border-border/90 p-0 shadow-[0_18px_60px_hsl(var(--foreground)/0.18)]"
        >
          <DialogHeader className="border-b border-border/70 p-4">
            <div className="flex items-center justify-between gap-3">
              <DialogTitle>Sessions</DialogTitle>
              <div className="flex shrink-0 items-center gap-2">
                {renderNotificationsPopover()}
                {renderAppMenu()}
                <Button
                  type="button"
                  aria-label="Create session"
                  size="icon"
                  disabled={!serverReachable}
                  onClick={() => {
                    setMobileListOpen(false)
                    setCreateOpen(true)
                  }}
                  className="shadow-sm"
                >
                  <Plus />
                </Button>
                <DialogClose asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Close"
                    className="text-muted-foreground hover:bg-background/50 hover:text-foreground"
                  >
                    <X />
                  </Button>
                </DialogClose>
              </div>
            </div>
          </DialogHeader>
          <div className="flex min-h-0 flex-col overflow-hidden">
            <div className="mobile-workspace px-3 pt-1"><WorkspaceTarget {...workspaceTarget}/></div>
            {mobileList}
          </div>
        </DialogContent>
      </Dialog>
      <CreateSessionDialog
        open={createOpen}
        offline={!serverReachable}
        onReviewCreated={() => { void loadSessions({ showLoading: false }) }}
        onOpenChange={handleCreateOpenChange}
        parentSession={createParentSession}
        initialWorkspace={newWorkspace}
        initialTask={initialTask}
        agents={createAgents}
        onFirstPrompt={submitFirstPrompt}
        onResumeCreated={async id => {
          const created = await getSession(id)
          applySession(created)
          completeSessionSelection(id, 'push')
          return created
        }}
        onCreate={handleCreate}
      />
      <MoveSessionDialog
        open={Boolean(moveSessionID)}
        session={moveSessionID ? sessions.find((session) => session.id === moveSessionID) ?? null : null}
        sessions={sessions}
        onOpenChange={(open) => {
          if (!open) setMoveSessionID(null)
        }}
        onMove={handleMoveSession}
      />
      {clientDebug ? <ClientDebugPanel readSnapshot={readDebugSnapshot} onClose={toggleClientDebug} /> : null}
    </main>
    </FileDirectory.Provider>
    </WorkspaceGitReporter.Provider>
    </ClientDebugContext.Provider>
  )
}

function OfflineGlobalView({ onOpenSessions }: { onOpenSessions: () => void }) {
  return (
    <section className="command-workspace flex h-full w-full min-h-0 flex-col items-center justify-center overflow-hidden p-8 text-center">
      <WifiOff className="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
      <h2 className="text-lg font-semibold">Threave is offline</h2>
      <p className="mt-2 max-w-sm text-sm text-muted-foreground">
        Saved sessions and chat history are still available on this device. New server activity will resume when the connection returns.
      </p>
      <Button type="button" variant="outline" className="mt-4 lg:hidden" onClick={onOpenSessions}>
        Open saved sessions
      </Button>
    </section>
  )
}

function SessionViewNavigation({
  childCount,
  view,
  onSelect,
  consoleActions,
  inspectorOpen,
  onToggleInspector,
}: {
  childCount: number
  inspectorOpen: boolean
  onToggleInspector: (trigger: HTMLButtonElement) => void
  view: AppView
  onSelect: (view: AppView) => void
  consoleActions?: ConsoleActions
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const { triggerRef, popoverStyle } = useAnchoredPopover(open, 208)
  const views: Array<{ view: AppView; label: string; icon: ReactNode }> = [
    { view: 'session', label: 'Show chat', icon: <MessageSquare className="size-4" /> },
    { view: 'files', label: 'Show files', icon: <Folder className="size-4" /> },
    { view: 'console', label: 'Show console', icon: <Terminal className="size-4" /> },
    { view: 'settings', label: 'Show session settings', icon: <Settings className="size-4" /> },
  ]
  if (childCount || view === 'work') {
    views.splice(1, 0, { view: 'work', label: 'Show work', icon: <Columns3 className="size-4" /> })
  }
  const primaryView = isSessionSettingsView(view) ? 'settings' : view

  useEffect(() => {
    if (!open) return
    function handlePointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  function select(nextView: AppView) {
    onSelect(nextView === 'settings' && window.innerWidth < 1024 ? 'activity' : nextView)
  }

  return (
    <div className="session-view-controls">
      <nav aria-label="Session views">
        {views.map(item => (
          <button key={item.view} type="button" aria-label={item.label} title={item.label}
            aria-pressed={primaryView === item.view} onClick={() => select(item.view)}>
            {item.icon}
            {item.view !== 'settings' && <span>{item.view === 'session' ? 'Chat' : item.view === 'work' ? `Work ${childCount}` : item.view === 'files' ? 'Files' : 'Terminal'}</span>}
          </button>
        ))}
      </nav>
      <button type="button" className="inspector-toggle" aria-expanded={inspectorOpen}
        aria-label={inspectorOpen ? 'Close inspector' : 'Open inspector'}
        title={inspectorOpen ? 'Close inspector' : 'Open inspector'}
        onClick={event => onToggleInspector(event.currentTarget)}><PanelRight/></button>
      {consoleActions ? <div ref={menuRef} className="relative shrink-0 lg:hidden">
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 text-muted-foreground hover:bg-background/50 hover:text-foreground"
          aria-label="Console actions"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
        {open ? (
          <div role="menu" aria-label="Console actions" style={popoverStyle} className="z-50 rounded-lg border border-border/80 bg-popover p-1.5 text-sm text-popover-foreground shadow-lg">
            <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-accent hover:text-accent-foreground disabled:opacity-50" disabled={consoleActions.pending} onClick={() => { setOpen(false); consoleActions.onRestart() }}>
              <RefreshCw className="size-4" aria-hidden="true" />Restart console
            </button>
            <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-destructive hover:bg-destructive/10 disabled:opacity-50" disabled={consoleActions.pending} onClick={() => { setOpen(false); consoleActions.onStop() }}>
              <Square className="size-4" aria-hidden="true" />Stop console
            </button>
          </div>
        ) : null}
      </div> : null}
    </div>
  )
}

function FilesWorkspaceHeader({
  session,
  resolvingSessionID,
  fallbackTitle = 'Files',
  errorMessage,
  leadingAction,
  headerActions,
  showParentSession = false,
}: {
  session: Session | null
  resolvingSessionID: string | null
  fallbackTitle?: string
  errorMessage: string
  leadingAction?: ReactNode
  headerActions?: ReactNode
  showParentSession?: boolean
  onUpdateTitle: (title: string) => Promise<void>
  onUpdateWorkspace: (workspacePath: string) => Promise<void>
  hasUnsavedWorkspaceFile: boolean
  onUpdateAgentOptions: (agentOptions: SessionAgentOptions) => Promise<void>
  showDebugEvents: boolean
  onShowDebugEventsChange: (showDebugEvents: boolean) => void
  onClear?: () => Promise<void>
  onCompact?: () => Promise<void>
  onToggleArchive?: () => Promise<void>
  clearPending?: boolean
  compactPending?: boolean
  archivePending?: boolean
}) {
  if (session) {
    return (
      <ChatSessionHeader
        session={session}
        errorMessage={errorMessage}
        headerActions={headerActions}
        leadingAction={leadingAction}
        showParentSession={showParentSession}
      />
    )
  }

  return (
    <div className="pointer-events-auto">
      <div className="command-chat-header flex min-h-14 items-center justify-between gap-3 rounded-xl border border-border/90 px-3 py-2 shadow-[0_10px_30px_hsl(var(--foreground)/0.10)]">
        {leadingAction ? <div className="shrink-0">{leadingAction}</div> : null}
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold">{resolvingSessionID ? 'Loading session...' : fallbackTitle}</p>
        </div>
        {headerActions}
      </div>
    </div>
  )
}

function SessionActionConfirmDialog({
  request,
  session,
  pending,
  onOpenChange,
  onConfirm,
}: {
  request: PendingSessionAction | null
  session: Session | null
  pending: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  const action = request?.action ?? 'compact'
  const copy = sessionActionDialogCopy(action, session?.agent_type)

  return (
    <Dialog open={Boolean(request)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <p className="truncate text-sm text-muted-foreground" title={session?.title || undefined}>
            {session?.title || 'Selected session'}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={pending} onClick={onConfirm}>
              {pending ? copy.pendingLabel : copy.confirmLabel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ArchiveSessionConfirmDialog({
  session,
  pending,
  onOpenChange,
  onConfirm,
}: {
  session: Session | null
  pending: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  const isArchived = Boolean(session?.archived_at)

  return (
    <Dialog open={Boolean(session)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isArchived ? 'Restore session?' : 'Archive session?'}</DialogTitle>
          <DialogDescription>
            {isArchived
              ? 'Return this session to the active list.'
              : (session?.child_count ?? 0) > 0
                ? 'This session has subagents. Archiving it will also archive all nested subagent sessions. Event history and files will be kept.'
                : 'Archive this session and any subagent sessions. Event history and files will be kept.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <p className="truncate text-sm text-muted-foreground" title={session?.title || undefined}>
            {session?.title || 'Selected session'}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant={isArchived ? 'default' : 'destructive'}
              disabled={pending}
              onClick={onConfirm}
            >
              {pending ? (isArchived ? 'Restoring' : 'Archiving') : isArchived ? 'Restore' : 'Archive'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function sessionActionDialogCopy(action: SessionContextAction, agentType?: string) {
  if (action === 'clear') {
    const providerName = agentType === 'opencode' ? 'OpenCode session' : agentType === 'claude' ? 'Claude session' : 'Codex thread'
    return {
      title: 'Clear context?',
      description:
        `Start a fresh ${providerName} for this Threave session. Existing Threave activity stays visible in the transcript.`,
      confirmLabel: 'Clear',
      pendingLabel: 'Clearing',
    }
  }

  return {
    title: 'Compact context?',
    description:
      `Ask ${agentType === 'claude' ? 'Claude' : 'Codex'} to summarize the current context so the session can continue with less token pressure.`,
    confirmLabel: 'Compact',
    pendingLabel: 'Compacting',
  }
}

async function includeSelectedSession(sessions: Session[], selectedSessionID: string | null) {
  if (!selectedSessionID || sessions.some((session) => session.id === selectedSessionID)) {
    return sessions
  }

  try {
    const selectedSession = await getSession(selectedSessionID)
    return [selectedSession, ...sessions]
  } catch {
    return sessions
  }
}

function preferFresherSessionSnapshots(incoming: Session[], current: Session[]) {
  const currentByID = new Map(current.map((session) => [session.id, session]))
  return incoming.map((session) => {
    const existing = currentByID.get(session.id)
    return existing && latestSessionSeq(existing) > latestSessionSeq(session) ? existing : preserveSessionActivity(session, existing)
  })
}

function addSetValue(current: ReadonlySet<string>, value: string | null) {
  if (!value || current.has(value)) {
    return current
  }
  return new Set([...current, value])
}

function removeSetValue(current: ReadonlySet<string>, value: string) {
  if (!current.has(value)) {
    return current
  }
  const next = new Set(current)
  next.delete(value)
  return next
}

function workspaceRelativeFilePath(path: string, workspacePath: string) {
  const filePath = path
    .trim()
    .replaceAll('\\', '/')
    .replace(/:\d+(?::\d+)?$/, '')
  if (!filePath) {
    throw new Error('File path is unavailable.')
  }
  if (!filePath.startsWith('/')) {
    return filePath.replace(/^\.\//, '')
  }

  const workspaceRoot = workspacePath.trim().replaceAll('\\', '/').replace(/\/+$/, '')
  if (workspaceRoot && filePath.startsWith(`${workspaceRoot}/`)) {
    return filePath.slice(workspaceRoot.length + 1)
  }
  throw new Error('File change is outside the session workspace.')
}

function messageFromError(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed'
}

function loadSessionDebugPreference(sessionID: string | null) {
  if (!sessionID) {
    return false
  }
  try {
    return window.localStorage.getItem(debugStorageKey(sessionID)) === 'true'
  } catch {
    return false
  }
}

function saveSessionDebugPreference(sessionID: string | null, showDebugEvents: boolean) {
  if (!sessionID) {
    return
  }
  try {
    window.localStorage.setItem(debugStorageKey(sessionID), String(showDebugEvents))
  } catch {
    // Keep the UI functional when storage is unavailable.
  }
}

function loadSessionSeenSeqs(): Record<string, number> {
  if (typeof window === 'undefined') {
    return {}
  }
  try {
    const raw = window.localStorage.getItem(sessionSeenSeqStorageKey)
    if (!raw) {
      return {}
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const seen: Record<string, number> = {}
    for (const [sessionID, value] of Object.entries(parsed)) {
      const seq = Number(value)
      if (sessionID && Number.isFinite(seq) && seq > 0) {
        seen[sessionID] = seq
      }
    }
    return seen
  } catch {
    return {}
  }
}

function saveSessionSeenSeqs(seenSeqs: Record<string, number>) {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(sessionSeenSeqStorageKey, JSON.stringify(seenSeqs))
  } catch {
    // Seen state is best-effort and browser-local.
  }
}

function applyNotificationAttentionSeqs(
  seenSeqs: Record<string, number>,
  notificationSeqs: Record<string, number>,
): Record<string, number> {
  let next = seenSeqs
  for (const [sessionID, seq] of Object.entries(notificationSeqs)) {
    if (!sessionID || !Number.isFinite(seq) || seq <= 0) {
      continue
    }
    const heldSeenSeq = Math.max(0, seq - 1)
    if ((next[sessionID] ?? 0) <= heldSeenSeq) {
      continue
    }
    if (next === seenSeqs) {
      next = { ...seenSeqs }
    }
    if (heldSeenSeq > 0) {
      next[sessionID] = heldSeenSeq
    } else {
      delete next[sessionID]
    }
  }
  return next
}

function notificationAttentionSeqsFromSessions(sessions: Session[]): Record<string, number> {
  const seqs: Record<string, number> = {}
  for (const session of sessions) {
    const seq = Number(session.notification_attention_seq)
    if (session.id && Number.isFinite(seq) && seq > 0) {
      seqs[session.id] = Math.max(seqs[session.id] ?? 0, seq)
    }
  }
  return seqs
}

function mergeNotificationAttentionSeqs(
  first: Record<string, number>,
  second: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = {}
  for (const source of [first, second]) {
    for (const [sessionID, value] of Object.entries(source)) {
      const seq = Number(value)
      if (sessionID && Number.isFinite(seq) && seq > 0) {
        merged[sessionID] = Math.max(merged[sessionID] ?? 0, seq)
      }
    }
  }
  return merged
}

function notificationAttentionFromLocation(): {
  sessionID: string
  seq: number
} | null {
  if (typeof window === 'undefined') {
    return null
  }
  const route = selectedSessionRouteFromLocation()
  if (!route.sessionID) {
    return null
  }
  const seq = Number(new URLSearchParams(window.location.search).get('notification_seq'))
  if (!Number.isFinite(seq) || seq <= 0) {
    return null
  }
  return { sessionID: route.sessionID, seq }
}

function clearNotificationAttentionSearchParam() {
  if (typeof window === 'undefined') {
    return
  }
  const params = new URLSearchParams(window.location.search)
  if (!params.has('notification_seq')) {
    return
  }
  params.delete('notification_seq')
  const nextSearch = params.toString()
  const nextURL = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
  window.history.replaceState({}, '', nextURL)
}

function debugStorageKey(sessionID: string) {
  return `${debugStorageKeyPrefix}${sessionID}`
}

function loadInitialSessionStateFromLocation(includeArchived = false): InitialSessionState {
  const route = selectedSessionRouteFromLocation()
  const cachedSession = cachedSessionForRoute(route)
  const cachedSessions = sortSessions(
    [...readCachedSessionSnapshots(includeArchived), ...(cachedSession ? [cachedSession] : [])].filter(
      (session, index, items) =>
        (includeArchived || !session.archived_at) &&
        items.findIndex((item) => item.id === session.id) === index,
    ),
  )
  const rootOffline = !route.sessionID && !route.sessionSlug && !isUserSkillsLocation() && !isInsightsLocation() && !browserIsOnline()
  const rootOfflineSessionID = rootOffline ? preferredCachedSessionID(cachedSessions) : null

  return {
    sessions: cachedSessions,
    selectedSessionID: cachedSession?.id ?? route.sessionID ?? rootOfflineSessionID,
    seededCachedSession: cachedSessions.length > 0,
    restoredOfflineSessionAtRoot: Boolean(rootOfflineSessionID),
  }
}

function preferredCachedSessionID(sessions: Session[]) {
  const stored = loadLastSelectedSessionID()
  if (stored && sessions.some((session) => session.id === stored)) return stored
  return sessions[0]?.id ?? null
}

function loadLastSelectedSessionID() {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(lastSelectedSessionStorageKey)
  } catch {
    return null
  }
}

function saveLastSelectedSessionID(sessionID: string) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(lastSelectedSessionStorageKey, sessionID)
  } catch {
    // Session navigation should still work when storage is unavailable.
  }
}

function loadShowArchivedSessionsPreference() {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(showArchivedSessionsStorageKey) === 'true'
  } catch {
    return false
  }
}

function saveShowArchivedSessionsPreference(showArchived: boolean) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(showArchivedSessionsStorageKey, String(showArchived))
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
}

function isLikelyNetworkErrorMessage(message: string) {
  const normalized = message.trim().toLowerCase()
  return normalized === 'failed to fetch' || normalized === 'load failed' || normalized.includes('networkerror')
}

function cachedSessionForRoute(route: SessionRoute) {
  if (route.sessionID) {
    return readCachedSessionSnapshot(route.sessionID)
  }
  if (route.sessionSlug) {
    return readCachedSessionSnapshotBySlug(route.sessionSlug)
  }
  return null
}

function workspaceIdentity(session: Session) {
  return JSON.stringify([session.id, session.workspace_path])
}

function sameWorkspaceFile(a: WorkspaceFileContent, b: WorkspaceFileContent) {
  return a.content === b.content && a.modified_at === b.modified_at && a.size_bytes === b.size_bytes &&
    a.name === b.name && a.encoding === b.encoding && a.media_type === b.media_type &&
    a.preview_kind === b.preview_kind && a.truncated === b.truncated
}

function selectedSessionRouteFromLocation() {
  if (typeof window === 'undefined') {
    return {
      sessionID: null,
      sessionSlug: null,
      view: 'session' as const,
      filePath: null,
    }
  }
  return sessionRouteFromPathname(window.location.pathname)
}

function eventSequenceFromLocation() {
  return positiveLocationSearchNumber('event_seq')
}

function fileLineFromLocation() {
  return positiveLocationSearchNumber('line')
}

function positiveLocationSearchNumber(name: string) {
  if (typeof window === 'undefined') return 0
  const value = Number.parseInt(new URLSearchParams(window.location.search).get(name) ?? '', 10)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

function isSessionLocation() {
  return typeof window !== 'undefined' && window.location.pathname.startsWith('/sessions/')
}

function isInsightsLocation() {
  if (typeof window === 'undefined') return false
  if (['/insights', '/overview'].includes(window.location.pathname)) return true
  // Existing dashboard bookmarks stored filters on the root route.
  const params = new URLSearchParams(window.location.search)
  return window.location.pathname === '/' &&
    ['range', 'status', 'kind', 'outcome', 'sort', 'agent', 'workspace', 'bucket_start', 'bucket_end'].some(key => params.has(key))
}

function isUserSkillsLocation() {
  return typeof window !== 'undefined' && window.location.pathname === '/skills'
}

function resolveSessionRouteSessionID(route: SessionRoute, sessions: Session[]) {
  if (route.sessionID) {
    return route.sessionID
  }
  if (!route.sessionSlug) {
    return null
  }
  const matches = sessions.filter((session) => sessionTitleSlug(session.title) === route.sessionSlug)
  return matches.length === 1 ? matches[0].id : null
}

function preferredSessionIDForRouteSlug(
  route: SessionRoute,
  sessions: Session[],
  selectedSessionID: string | null,
) {
  if (!route.sessionSlug) return null
  const preferredIDs = [selectedSessionID, loadLastSelectedSessionID()]
  return preferredIDs.find((sessionID) =>
    Boolean(
      sessionID &&
      sessions.some(
        (session) => session.id === sessionID && sessionTitleSlug(session.title) === route.sessionSlug,
      ),
    ),
  ) ?? null
}

function writeSelectedSessionRoute(
  sessionID: string | null,
  historyMode: Exclude<SessionRouteHistoryMode, 'none'>,
  view: AppView = 'session',
  sessions: Session[] = [],
  filePath: string | null = null,
  fromChat = false,
) {
  if (typeof window === 'undefined') {
    return
  }

  const currentRoute = selectedSessionRouteFromLocation()
  const routeSession = sessionID ? sessions.find((session) => session.id === sessionID) : null
  const currentRouteSessionID = resolveSessionRouteSessionID(currentRoute, sessions)
  const routeSessionSlug = routeSession ? sessionTitleSlug(routeSession.title) : null
  const routeSessionHasUniqueSlug = Boolean(
    routeSessionSlug && sessions.filter((session) => sessionTitleSlug(session.title) === routeSessionSlug).length === 1,
  )
  const path = routeSession && routeSessionHasUniqueSlug
    ? sessionSlugPath(sessionTitleSlug(routeSession.title), view, filePath)
    : currentRoute.sessionSlug && currentRouteSessionID === sessionID
      ? sessionSlugPath(currentRoute.sessionSlug, view, filePath)
      : sessionPath(sessionID, view, filePath)
  const url = clientDebugURL(path)
  if (`${window.location.pathname}${window.location.search}` === url) {
    return
  }

  if (historyMode === 'replace') {
    window.history.replaceState({}, '', url)
    return
  }
  window.history.pushState(fromChat ? { fromChat } : {}, '', url)
}

function writeSpotlightResultRoute(
  session: Session,
  sessions: Session[],
  view: AppView,
  filePath: string | null,
  target: { eventSeq?: number; line?: number },
) {
  if (typeof window === 'undefined') return
  const slug = sessionTitleSlug(session.title)
  const unique = slug && sessions.some(item => item.id === session.id) &&
    !sessions.some(item => item.id !== session.id && sessionTitleSlug(item.title) === slug)
  const path = unique ? sessionSlugPath(slug, view, filePath) : sessionPath(session.id, view, filePath)
  const params = new URLSearchParams()
  if (target.eventSeq && target.eventSeq > 0) params.set('event_seq', String(target.eventSeq))
  if (target.line && target.line > 0) params.set('line', String(target.line))
  const url = clientDebugURL(params.size > 0 ? `${path}?${params}` : path)
  if (`${window.location.pathname}${window.location.search}` === url) return
  window.history.pushState({}, '', url)
}

function createActivityClientID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

export default App
