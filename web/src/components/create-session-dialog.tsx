import { useEffect, useState, type FormEvent } from 'react'
import type { AgentType, DelegationOptions, PermissionPolicy, Session, SessionAgentOptions } from '@/lib/api'
import { agentLabels, isAgentType } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { WorkspacePicker } from '@/components/workspace-picker'
import { PermissionPolicyControl } from '@/components/permission-policy-control'
import { AgentModelFields } from '@/components/agent-model-fields'
import { SubagentControls } from '@/components/subagent-controls'
import { loadDelegationDefaults } from '@/lib/delegation-defaults'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  parentSession?: Session | null
  initialWorkspace?: string
  onCreate: (params: {
    agent_type: AgentType
    title?: string
    workspace_path?: string
    agent_options?: SessionAgentOptions
    parent_session_id?: string
  }) => Promise<Session>
}

export function CreateSessionDialog({ open, onOpenChange, parentSession = null, initialWorkspace = '', onCreate }: Props) {
  const [agentType, setAgentType] = useState<AgentType>('codex')
  const [title, setTitle] = useState('')
  const [workspacePath, setWorkspacePath] = useState('')
  const [permissionPolicy, setPermissionPolicy] = useState<PermissionPolicy>('ask')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [savedDelegation, setSavedDelegation] = useState(loadDelegationDefaults)
  const [delegation, setDelegation] = useState<DelegationOptions | undefined>(savedDelegation)
  const [directModel, setDirectModel] = useState<string>()
  const initialAgentType = parentSession?.agent_type ?? 'codex'
  const initialPermissionPolicy = parentSession ? permissionPolicyForSession(parentSession) : 'ask'

  useEffect(() => {
    if (!open) return
    const defaults = loadDelegationDefaults()
    setSavedDelegation(defaults)
    setDelegation(defaults)
    setDirectModel(undefined)
    setAgentType(initialAgentType)
    setTitle('')
    setWorkspacePath(initialWorkspace)
    setPermissionPolicy(initialPermissionPolicy)
    setError('')
  }, [initialAgentType, initialPermissionPolicy, initialWorkspace, open, parentSession?.id])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!isAgentType(agentType)) {
      setError('Choose a supported agent.')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      let agentOptions = agentOptionsForCreate(agentType, permissionPolicy)
      if (agentType === 'direct') {
        if (directModel) agentOptions = { direct: { model: directModel } }
      } else if (delegation) {
        agentOptions = { ...agentOptions, delegation }
      }
      const params: Parameters<typeof onCreate>[0] = {
        agent_type: agentType,
        title: title.trim() || undefined,
        agent_options: agentOptions,
      }
      if (parentSession) {
        params.parent_session_id = parentSession.id
      } else {
        params.workspace_path = workspacePath || undefined
      }
      await onCreate(params)
      setTitle('')
      setAgentType('codex')
      setPermissionPolicy('ask')
      onOpenChange(false)
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Failed to create session')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-1 overflow-y-auto p-4 sm:p-6">
        <DialogHeader className="pr-6">
          <DialogTitle>{parentSession ? 'Create child session' : 'Create session'}</DialogTitle>
          <DialogDescription>
            {parentSession ? 'Choose the child session settings. Its workspace is inherited from the parent.' : 'Select an agent and optional title.'}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="session-title">
              Title
            </label>
            <Input
              id="session-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Refactor auth middleware"
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="agent-type">
              Agent
            </label>
            <Select value={agentType} onValueChange={(value) => setAgentType(value as AgentType)}>
              <SelectTrigger id="agent-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(agentLabels).map(([agent, label]) => (
                  <SelectItem key={agent} value={agent}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {agentType === 'codex' || agentType === 'claude' || agentType === 'opencode' ? (
            <div className="space-y-2"><label className="text-sm font-medium">Permissions</label><PermissionPolicyControl value={permissionPolicy} onChange={setPermissionPolicy} /></div>
          ) : null}
          {agentType === 'direct' ? (
            <div className="space-y-2 rounded-lg border bg-muted/25 p-3">
              <p className="text-sm text-muted-foreground">
                Direct returns code or text only. It has no tools and can’t delegate work.
              </p>
              <AgentModelFields agent="direct" model={directModel} onModelChange={setDirectModel} />
            </div>
          ) : (
            <SubagentControls
              value={delegation}
              saved={savedDelegation}
              onChange={setDelegation}
              onSave={setSavedDelegation}
            />
          )}
          {parentSession ? (
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="session-workspace">
                Workspace
              </label>
              <Input id="session-workspace" value={parentSession.workspace_path} readOnly aria-readonly="true" />
            </div>
          ) : (
            <WorkspacePicker dialog initialPath={initialWorkspace} onPathChange={setWorkspacePath} disabled={submitting} />
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Creating' : 'Create'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function agentOptionsForCreate(agentType: AgentType, permissionPolicy: PermissionPolicy): SessionAgentOptions | undefined {
  if (agentType === 'codex') {
    return { codex: { permission_policy: permissionPolicy } }
  }
  if (agentType === 'claude') {
    return { claude: { permission_policy: permissionPolicy } }
  }
  if (agentType === 'opencode') return { opencode: { permission_policy: permissionPolicy } }
  return undefined
}

function permissionPolicyForSession(session: Session): PermissionPolicy {
  const options = session.agent_type === 'codex'
    ? session.agent_options?.codex
    : session.agent_type === 'claude'
      ? session.agent_options?.claude
      : session.agent_type === 'opencode'
        ? session.agent_options?.opencode
        : undefined
  if (options?.permission_policy) return options.permission_policy
  if ('run_dangerously' in (options ?? {}) && (options as { run_dangerously?: boolean }).run_dangerously) return 'bypass'
  return 'deny'
}
