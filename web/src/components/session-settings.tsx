import { CopyableDetailBox, SettingsInfo, SettingsPanel } from './settings-ui'
import { FolderCog, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { ChangeWorkspaceDialog } from '@/components/change-workspace-dialog'
import { PermissionPolicyControl } from '@/components/permission-policy-control'
import { SessionRenameForm } from '@/components/session-title-editor'
import { Button } from '@/components/ui/button'
import type { PermissionPolicy, Session, SessionAgentOptions } from '@/lib/api'
import { cn } from '@/lib/utils'

export function SessionSettings({
  session,
  resolvingSessionID,
  showDebugEvents,
  onUpdateTitle,
  onMuteChange,
  muteDisabled,
  onUpdateWorkspace,
  hasUnsavedWorkspaceFile = false,
  onUpdateAgentOptions,
  onShowDebugEventsChange,
  embedded = false,
}: {
  session: Session | null
  resolvingSessionID?: string | null
  showDebugEvents: boolean
  onMuteChange?: (id: string, muted: boolean) => void
  muteDisabled?: boolean
  onUpdateTitle: (title: string) => Promise<void>
  onUpdateWorkspace: (workspacePath: string) => Promise<void>
  hasUnsavedWorkspaceFile?: boolean
  onUpdateAgentOptions: (agentOptions: SessionAgentOptions) => Promise<void>
  onShowDebugEventsChange: (showDebugEvents: boolean) => void
  embedded?: boolean
}) {
  const [workspaceDialogOpen, setWorkspaceDialogOpen] = useState(false)
  const [savingPermissionPolicy, setSavingPermissionPolicy] = useState(false)

  if (!session) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        {resolvingSessionID ? (
          <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Loading settings…</span>
        ) : 'Select a session'}
      </div>
    )
  }

  const activeSession = session
  const permissionPolicy = effectivePermissionPolicy(session)

  async function handlePermissionPolicyChange(policy: PermissionPolicy) {
    if (policy === permissionPolicy) return
    if (policy === 'bypass' && !window.confirm('Bypass sandbox and permission checks for future runs in this session?')) return
    setSavingPermissionPolicy(true)
    try {
      if (activeSession.agent_type === 'claude') await onUpdateAgentOptions({ claude: { permission_policy: policy } })
      if (activeSession.agent_type === 'codex') await onUpdateAgentOptions({ codex: { permission_policy: policy } })
      if (activeSession.agent_type === 'opencode') await onUpdateAgentOptions({ opencode: { permission_policy: policy } })
    } finally {
      setSavingPermissionPolicy(false)
    }
  }

  return (
    <div className={cn(!embedded && 'session-settings-body px-3 pb-3', 'flex h-full min-h-0 flex-col overflow-y-auto')}>
      <SettingsPanel className={embedded ? undefined : 'px-0 pt-0'}>
        <section className={cn(!embedded && 'rounded-lg border border-border/80 bg-background/72 p-4 shadow-sm')} aria-label="Session configuration">
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <SessionRenameForm key={`${session.id}:${session.title}`} title={session.title} onSave={onUpdateTitle} />
            </div>
            <CopyableDetailBox
              label="Session key"
              value={session.id}
              copyLabel="Copy session key"
            />
            <CopyableDetailBox
              label="Workspace path"
              value={session.workspace_path}
              copyLabel="Copy workspace path"
              labelAction={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7"
                  disabled={session.status === 'running'}
                  onClick={() => setWorkspaceDialogOpen(true)}
                >
                  <FolderCog aria-hidden="true" />Change
                </Button>
              }
            />
            {session.agent_type === 'codex' || session.agent_type === 'claude' || session.agent_type === 'opencode' ? (
              <div className="space-y-2">
                <div className="flex items-center gap-1 text-xs font-medium">
                  Permissions
                  <SettingsInfo label="Permissions">Changes apply to future runs.</SettingsInfo>
                </div>
                <PermissionPolicyControl
                  value={permissionPolicy}
                  disabled={savingPermissionPolicy || session.status === 'running'}
                  onChange={(value) => void handlePermissionPolicyChange(value)}
                />
              </div>
            ) : null}
            {onMuteChange && <SettingsSwitch
              label="Mute session"
              description="Silence push alerts, sounds and badges on all devices. Telegram replies arrive silently."
              active={!!session.muted}
              disabled={muteDisabled}
              onClick={() => onMuteChange(session.id, !session.muted)}
            />}
            <SettingsSwitch
              label="Debug events"
              description="Stream and load provider diagnostics. Raw debug history is retained for 7 days."
              active={showDebugEvents}
              onClick={() => onShowDebugEventsChange(!showDebugEvents)}
            />
          </div>
        </section>
      </SettingsPanel>
      <ChangeWorkspaceDialog
        session={session}
        open={workspaceDialogOpen}
        hasUnsavedFile={hasUnsavedWorkspaceFile}
        onOpenChange={setWorkspaceDialogOpen}
        onChangeWorkspace={onUpdateWorkspace}
      />
    </div>
  )
}

function effectivePermissionPolicy(session: Session): PermissionPolicy {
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

function SettingsSwitch({ label, description, active, onClick, disabled }: { disabled?: boolean; label: string; description: string; active: boolean; onClick: () => void }) {
  return (
    <div className="relative flex min-h-9 items-center gap-1 self-end rounded-md border border-border/80 bg-surface-muted/35 px-3">
      <span className="text-sm font-medium">{label}</span>
      <span className="relative z-10"><SettingsInfo label={label}>{description}</SettingsInfo></span>
      <button
        type="button"
        role="switch"
        disabled={disabled}
        aria-label={label}
        aria-checked={active}
        onClick={onClick}
        className="flex min-h-9 flex-1 items-center justify-end after:absolute after:inset-0 disabled:opacity-50"
      >
      <span className={cn('relative inline-flex h-4 w-7 shrink-0 rounded-full border transition-colors', active ? 'border-amber-500/50 bg-amber-400 dark:bg-amber-400/70' : 'border-border/80 bg-surface-muted')} aria-hidden="true">
        <span className={cn('absolute top-1/2 size-3 -translate-y-1/2 rounded-full bg-background shadow-sm transition-transform', active ? 'translate-x-3.5' : 'translate-x-0.5')} />
      </span>
      </button>
    </div>
  )
}
