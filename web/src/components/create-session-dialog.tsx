import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import type { AgentType, DelegationOptions, PermissionPolicy, Session, SessionAgentOptions } from '@/lib/api'
import { agentLabels, CreatedSessionLoadError, isAgentType, UncertainSessionCreationError } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { WorkspacePicker } from '@/components/workspace-picker'
import { AgentModelFields } from '@/components/agent-model-fields'
import { SubagentControls } from '@/components/subagent-controls'
import { loadDelegationDefaults } from '@/lib/delegation-defaults'
import './create-session-dialog.css'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  parentSession?: Session | null
  initialWorkspace?: string
  initialTask?: string
  agents?: Array<{ type: string; available: boolean; error?: string }> | null
  onFirstPrompt?: (id: string, text: string, submissionID: string, retry?: boolean) => Promise<void>
  onResumeCreated?: (id: string) => Promise<Session>
  onReviewCreated?: () => void
  offline?: boolean
  onCreate: (params: {
    agent_type: AgentType
    title?: string
    workspace_path?: string
    agent_options?: SessionAgentOptions
    parent_session_id?: string
  }) => Promise<Session>
}

type CreationProgress =
  | { stage: 'uncertain' }
  | { stage: 'load'; id: string }
  | { stage: 'send'; id: string }
  | { stage: 'retry'; id: string; submissionID: string }

const starters = [
  { label: 'Review changes', text: 'Review the current changes and flag issues with evidence.' },
  { label: 'Investigate a bug', text: 'Investigate this bug and explain how to reproduce it: ' },
  { label: 'Plan a change', text: 'Inspect the workspace and propose a plan for this change: ' },
]

const permissionLabels = { ask: 'Ask', deny: 'Deny', bypass: 'Bypass' } as const
const permissionDescriptions = {
  codex: {
    ask: 'Codex can request approval to work outside the configured sandbox.',
    deny: 'Codex stays within the configured sandbox and cannot request escalation.',
    bypass: 'Codex runs with full filesystem and network access without approval.',
  },
  claude: {
    ask: 'Claude sends tool actions that require approval to Threave.',
    deny: 'Claude automatically denies tool actions that require approval.',
    bypass: 'Claude skips tool permission prompts.',
  },
  opencode: {
    ask: 'OpenCode sends its permission requests to Threave.',
    deny: 'Threave automatically selects a deny option or cancels the request.',
    bypass: 'Threave automatically selects an allow option when OpenCode offers one.',
  },
}

export function CreateSessionDialog({ open, ...props }: Props) {
  return open ? <CreateSessionForm {...props} /> : null
}

function CreateSessionForm(props: Omit<Props, 'open'>) {
  const { onOpenChange, agents, onCreate, onFirstPrompt, onResumeCreated, onReviewCreated, offline = false } = props
  const [parentSession] = useState(props.parentSession ?? null)
  const [initialWorkspace] = useState(props.initialWorkspace ?? '')
  const defaultAgent = parentSession?.agent_type ?? 'codex'
  const defaultPolicy = parentSession ? permissionPolicyForSession(parentSession) : 'ask'
  const [agentType, setAgentType] = useState<AgentType>(defaultAgent)
  const [task, setTask] = useState(props.initialTask ?? '')
  const [titleOverride, setTitleOverride] = useState<string>()
  const [workspacePath, setWorkspacePath] = useState('')
  const [workspaceConfirmed, setWorkspaceConfirmed] = useState(false)
  const [permissionPolicy, setPermissionPolicy] = useState<PermissionPolicy>(defaultPolicy)
  const [submitting, setSubmitting] = useState(false)
  const [progress, setProgress] = useState<CreationProgress>()
  const [error, setError] = useState('')
  const [savedDelegation, setSavedDelegation] = useState(loadDelegationDefaults)
  const [delegation, setDelegation] = useState<DelegationOptions | undefined>(savedDelegation)
  const [directModel, setDirectModel] = useState<string>()
  const lastWorkspacePath = useRef('')
  const inFlight = useRef(false)
  const offlineRef = useRef(offline)
  const opener = useRef<HTMLElement | null>(null)
  const content = useRef<HTMLDivElement>(null)
  const taskField = useRef<HTMLTextAreaElement>(null)
  const formID = useId()
  const taskText = task.trim()
  const title = titleOverride ?? generatedTitle(taskText)
  const canSend = !!onFirstPrompt && !!taskText
  const catalogLoading = agents === undefined && Object.hasOwn(props, 'agents')
  const availableAgent = agents?.find((agent) => agent.type === agentType)
  const agentUnavailable = !!agents && !availableAgent?.available
  const workspaceNeedsConfirmation = !workspaceConfirmed && !!initialWorkspace && !!workspacePath &&
    normalizeWorkspace(initialWorkspace) !== normalizeWorkspace(workspacePath)
  const ready = !catalogLoading && !agentUnavailable && !workspaceNeedsConfirmation &&
    !!(parentSession ? parentSession.workspace_path : workspacePath)
  const permissionAgent = agentType === 'codex' || agentType === 'claude' || agentType === 'opencode'
  const busyLabel = progress?.stage === 'load' ? 'Loading session…' :
    progress || canSend ? 'Starting session…' : 'Creating session…'
  const action = progress?.stage === 'load' ? 'Load existing session' :
    progress?.stage === 'retry' ? 'Retry first prompt' :
      progress?.stage === 'send' ? 'Send first prompt' : canSend ? 'Create and start' : 'Create'
  const uncertain = progress?.stage === 'uncertain'
  const canSubmit = !offline && !uncertain &&
    (progress?.stage === 'load' ? !!onResumeCreated : progress ? canSend : ready)
  const locked = submitting || !!progress

  useLayoutEffect(() => {
    offlineRef.current = offline
  }, [offline])

  useEffect(() => {
    // Some mobile browsers shrink only the visual viewport for the keyboard.
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      content.current?.style.setProperty('--create-viewport-height', `${viewport.height}px`)
      content.current?.style.setProperty('--create-viewport-center', `${viewport.offsetTop + viewport.height / 2}px`)
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [])

  const chooseWorkspace = useCallback((path: string) => {
    if (lastWorkspacePath.current) {
      if (path) setWorkspaceConfirmed(true)
      if (path !== lastWorkspacePath.current) {
        setPermissionPolicy((current) => current === 'bypass' ? 'ask' : current)
      }
    }
    lastWorkspacePath.current = path
    setWorkspacePath(path)
  }, [])

  function chooseStarter(text: string) {
    setTask((current) => {
      if (!current.trim() || starters.some((starter) => current === starter.text)) return text
      if (current.trimEnd().endsWith(text.trimEnd())) return current
      return `${current.trimEnd()}\n${text}`
    })
    taskField.current?.focus()
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current || !canSubmit) return
    inFlight.current = true
    setSubmitting(true)
    setError('')
    try {
      if (progress?.stage === 'load') {
        await onResumeCreated?.(progress.id)
        if (canSend) setProgress({ stage: 'send', id: progress.id })
        else onOpenChange(false)
        return
      }

      let id = progress?.id
      if (!id) {
        let agentOptions = agentOptionsForCreate(agentType, permissionPolicy)
        if (agentType === 'direct') {
          if (directModel) agentOptions = { direct: { model: directModel } }
        } else if (delegation) {
          agentOptions = { ...agentOptions, delegation }
        }
        let session: Session
        try {
          session = await onCreate({
            agent_type: agentType,
            title: title.trim() || undefined,
            agent_options: agentOptions,
            workspace_path: parentSession ? parentSession.workspace_path : workspacePath,
            ...(parentSession && { parent_session_id: parentSession.id }),
          })
        } catch (cause) {
          if (cause instanceof CreatedSessionLoadError) setProgress({ stage: 'load', id: cause.sessionID })
          if (cause instanceof UncertainSessionCreationError) {
            setProgress({ stage: 'uncertain' })
            onReviewCreated?.()
          }
          throw cause
        }
        id = session.id
        if (canSend && offlineRef.current) {
          setProgress({ stage: 'send', id })
          return
        }
      }
      if (onFirstPrompt && taskText) {
        const submissionID = progress?.stage === 'retry' ? progress.submissionID : newSubmissionID()
        setProgress({ stage: 'retry', id, submissionID })
        if (progress?.stage === 'retry') await onFirstPrompt(id, taskText, submissionID, true)
        else await onFirstPrompt(id, taskText, submissionID)
      }
      onOpenChange(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request failed. Try again.')
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !inFlight.current) onOpenChange(false) }}>
      <DialogContent
        ref={content}
        className="create-session-dialog grid-cols-1 gap-(--panel-inset) bg-card p-4 sm:p-6"
        showClose={!submitting && !progress}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          if (!taskField.current) return
          event.preventDefault()
          taskField.current.focus()
        }}
        onCloseAutoFocus={(event) => {
          if (!opener.current?.isConnected || document.activeElement !== document.body) return
          event.preventDefault()
          opener.current.focus()
        }}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => { if (inFlight.current || progress) event.preventDefault() }}
      >
        <DialogHeader className="pr-6">
          <DialogTitle>{parentSession ? 'Create child session' : 'Create session'}</DialogTitle>
          <DialogDescription className="break-words">
            {parentSession
              ? <>Under <strong>{parentSession.title || parentSession.id}</strong> in its workspace.</>
              : onFirstPrompt ? 'Start with a task or create an empty session.' : 'Choose the workspace and agent for this session.'}
          </DialogDescription>
        </DialogHeader>
        <form className="min-w-0 space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          {onFirstPrompt ? (
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor={`${formID}-task`}>What do you want to work on?</label>
              <textarea
                ref={taskField}
                id={`${formID}-task`}
                className="create-session-task w-full rounded-lg border border-input bg-background p-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={task}
                rows={3}
                readOnly={locked}
                onChange={(event) => setTask(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  if (!event.repeat && canSubmit && !submitting) event.currentTarget.form?.requestSubmit()
                }}
              />
              {!progress ? (
                <div className="flex flex-wrap gap-2">
                  {starters.map(({ label, text }) => (
                    <Button key={label} type="button" size="sm" variant="outline" disabled={submitting} onClick={() => chooseStarter(text)}>
                      {label}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {offline ? (
            <p role="status" className="break-words text-sm text-muted-foreground">
              {uncertain ? 'Offline. Reconnect to review Sessions.' : 'Offline. Reconnect to submit.'}
            </p>
          ) : null}
          {progress?.stage === 'uncertain' ? null : progress ? (
            <p role="status" className="break-words text-sm text-muted-foreground">
              Session <strong>{progress.id}</strong> was created. {progress.stage === 'load' ? 'Load this session to continue.'
                : progress.stage === 'send' ? 'Send the first prompt when ready.'
                  : submitting ? 'Waiting for the first prompt receipt.' : 'Retry the same prompt here, or close to review or edit it in the session.'}
            </p>
          ) : (
            <fieldset disabled={submitting} className="min-w-0 space-y-4">
              <div className="space-y-2">
                <div className="text-sm">
                  <label className="font-medium" htmlFor={`${formID}-title`}>Title</label>{' '}
                  <span className="text-muted-foreground">(optional)</span>
                </div>
                <Input id={`${formID}-title`} value={title} onChange={(event) => setTitleOverride(event.target.value)} />
              </div>
              <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                {parentSession ? (
                  <div className="min-w-0 space-y-2">
                    <label className="text-sm font-medium" htmlFor={`${formID}-workspace`}>Workspace</label>
                    <Input id={`${formID}-workspace`} value={parentSession.workspace_path} title={parentSession.workspace_path} readOnly />
                  </div>
                ) : (
                  <WorkspacePicker
                    dialog
                    initialPath={initialWorkspace}
                    onPathChange={chooseWorkspace}
                    disabled={submitting}
                  />
                )}
                <div className="min-w-0 space-y-2">
                  <label className="text-sm font-medium" htmlFor={`${formID}-agent`}>Agent</label>
                  <Select value={agentType} disabled={submitting || catalogLoading} onValueChange={(value) => {
                    if (!isAgentType(value) || value === agentType) return
                    setAgentType(value)
                    setPermissionPolicy(value === defaultAgent ? defaultPolicy : 'ask')
                  }}>
                    <SelectTrigger id={`${formID}-agent`} className="w-full" aria-describedby={`${formID}-agent-status`}>
                      <SelectValue>{agentLabels[agentType]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(agentLabels).map(([agent, label]) => {
                        const unavailable = !!agents && !agents.some((item) => item.type === agent && item.available)
                        return <SelectItem key={agent} value={agent} disabled={unavailable}>{label}{unavailable ? ' (unavailable)' : ''}</SelectItem>
                      })}
                    </SelectContent>
                  </Select>
                  <div id={`${formID}-agent-status`} role="status" className="break-words text-sm text-muted-foreground">
                    {catalogLoading ? 'Checking agent availability…'
                      : agents === null ? 'Agent availability is unknown. The server will check your selection.'
                        : agentUnavailable ? agents?.some((agent) => agent.available)
                          ? availableAgent?.error || `${agentLabels[agentType]} is unavailable. Choose another agent.`
                          : ['No supported agent is available.', availableAgent?.error].filter(Boolean).join(' ')
                          : null}
                  </div>
                </div>
              </div>
              {workspaceNeedsConfirmation ? (
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p className="break-words">The selected workspace <bdi>{initialWorkspace}</bdi> is outside the current roots. Confirm the workspace shown above to continue.</p>
                  <Button type="button" variant="outline" onClick={() => setWorkspaceConfirmed(true)}>Use this workspace</Button>
                </div>
              ) : null}
              {permissionAgent ? (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Permissions</legend>
                  <div className="create-session-permissions">
                    {(['ask', 'deny', 'bypass'] as const).map((policy) => (
                      <label key={policy}>
                        <input
                          type="radio"
                          className="sr-only"
                          name={`${formID}-permissions`}
                          value={policy}
                          checked={permissionPolicy === policy}
                          onChange={() => setPermissionPolicy(policy)}
                          aria-describedby={`${formID}-permission-help`}
                        />
                        <span>{permissionLabels[policy]}</span>
                      </label>
                    ))}
                  </div>
                  <p id={`${formID}-permission-help`} className="text-sm text-muted-foreground">{permissionDescriptions[agentType][permissionPolicy]}</p>
                </fieldset>
              ) : (
                <p className="text-sm text-muted-foreground">{agentType === 'direct'
                  ? 'Direct returns code or text only. It has no tools and can’t delegate work.'
                  : `${agentLabels[agentType]} uses its own runtime permissions.`}</p>
              )}
              {agentType === 'direct' ? (
                <AgentModelFields agent="direct" model={directModel} onModelChange={setDirectModel} />
              ) : (
                <SubagentControls
                  value={delegation}
                  saved={savedDelegation}
                  onChange={setDelegation}
                  onSave={setSavedDelegation}
                />
              )}
            </fieldset>
          )}
          {error ? <p role="alert" className="break-words text-sm text-destructive">{error}</p> : null}
          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>
              {progress ? 'Close' : 'Cancel'}
            </Button>
            {!uncertain && (
              <Button type="submit" disabled={submitting || !canSubmit}>
                {submitting ? busyLabel : action}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function normalizeWorkspace(path: string) {
  return path.trim().replaceAll('\\', '/').replace(/\/+$/, '')
}

function generatedTitle(task: string) {
  const line = task.split(/\r?\n/, 1)[0].replace(/\s+/g, ' ')
  const characters = Array.from(line)
  return characters.length > 64 ? `${characters.slice(0, 63).join('').trimEnd()}…` : line
}

function newSubmissionID() {
  // getRandomValues also works when self-hosted over HTTP.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function agentOptionsForCreate(agentType: AgentType, permissionPolicy: PermissionPolicy): SessionAgentOptions | undefined {
  if (agentType === 'codex') return { codex: { permission_policy: permissionPolicy } }
  if (agentType === 'claude') return { claude: { permission_policy: permissionPolicy } }
  if (agentType === 'opencode') return { opencode: { permission_policy: permissionPolicy } }
  return undefined
}

function permissionPolicyForSession(session: Session): PermissionPolicy {
  if (session.agent_type === 'codex' || session.agent_type === 'claude' || session.agent_type === 'opencode') {
    const options = session.agent_options?.[session.agent_type]
    if (options?.permission_policy === 'deny') return 'deny'
    if (options?.permission_policy || (options && 'run_dangerously' in options && options.run_dangerously)) return 'ask'
  }
  return 'deny'
}
