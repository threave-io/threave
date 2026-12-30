import { FileDiff, GitBranch, Server, Shield, WifiOff } from 'lucide-react'
import type { DensityPreference, Palette } from '@/hooks/use-theme'
import type { StreamState } from '@/hooks/use-session-events'
import type { PermissionPolicy, WorkspaceGitSummary } from '@/lib/api'
import type { TokenUsageSummary } from '@/lib/events'
import { formatTokenCount } from '@/lib/token-count'

type Props = {
  permissionPolicy?: PermissionPolicy
  workspace: string
  summary: WorkspaceGitSummary | null
  usage: TokenUsageSummary | null
  palette: Palette
  density: DensityPreference
  stream: StreamState
  offline: boolean
  onOpenFiles: () => void
}

export function WorkspaceStatus({ permissionPolicy, workspace, summary, usage, palette, density, stream, offline, onOpenFiles }: Props) {
  const count = summary && !summary.status_unavailable ? summary.added + summary.modified + summary.deleted : null
  const filesOnly = summary?.changes && !summary.changes_truncated && summary.changes.every(change => !change.directory)
  const unit = filesOnly ? 'file' : 'change'
  const used = usage?.last?.totalTokens
  const limit = usage?.modelContextWindow
  const percentage = used != null && limit && limit > 0 ? Math.round(100 * used / limit) : null
  const context = percentage !== null ? percentage + '% context'
    : used != null ? formatTokenCount(used) + ' tokens' : 'Context unknown'
  const location = workspace.split(/[/\\]/).filter(Boolean).at(-1) || workspace
  const host = window.location.hostname
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(host)
  const connection = offline ? 'Offline' : stream === 'connected' ? (local ? 'Local server' : host) : stream
  return (
    <footer className="workspace-status" aria-label="Session status">
      <button type="button" className="status-files" onClick={onOpenFiles} disabled={offline}
        title={[workspace, summary?.branch].filter(Boolean).join(' · ')}>
        <GitBranch aria-hidden="true" />
        <span className="status-branch">{summary?.branch || (offline ? location : 'Branch unavailable')}</span>
        {count !== null ? <span className="status-change-count">
          <FileDiff aria-hidden="true"/>{count} {unit}{count !== 1 ? 's' : ''}
        </span> : null}
      </button>
      <span className="status-spacer" />
      <span className="status-preferences">{palette} · {density}</span>
      <span className="status-host" title={host + ' · ' + workspace}>
        {offline ? <WifiOff/> : <Server/>}
        <span>{connection}</span>
      </span>
      {permissionPolicy && (
        <span className="status-permission" title={`Permissions · ${permissionPolicy}`}>
          <Shield aria-hidden="true" />
          <span className="sr-only">Permissions </span>
          <span>{permissionPolicy}</span>
        </span>
      )}
      <span className="status-context" data-pressure={percentage != null && percentage >= 90 ? 'high' : undefined}
        title={used != null ? used.toLocaleString() + (limit ? ' / ' + limit.toLocaleString() : ' · limit unknown') + ' context tokens' : 'No current context measurement'}>
        {percentage !== null && <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5"/>
          <circle cx="10" cy="10" r="7.5" pathLength="100" strokeDasharray={Math.min(percentage, 100) + ' 100'}/>
        </svg>}
        {context}
      </span>
    </footer>
  )
}
