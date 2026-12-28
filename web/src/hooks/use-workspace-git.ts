import { createContext, useCallback, useEffect, useState } from 'react'
import type { Session, WorkspaceBrowseResponse, WorkspaceGitSummary } from '@/lib/api'
import { listSessionFilesOnce } from '@/lib/workspace-file-list'

type Report = (response: WorkspaceBrowseResponse | null) => void
export const WorkspaceGitReporter = createContext<Report | null>(null)

// A directory listing already comes with the entire workspace summary. Use
// that response when a file browser is visible, otherwise load the root once.
export function useWorkspaceGit(session: Session | null, refreshKey: number, online: boolean, browsing: boolean) {
  const id = session?.id
  const path = session?.workspace_path
  const [snapshot, setSnapshot] = useState<{
    id: string, path: string, summary: WorkspaceGitSummary | null
  } | null>(null)
  const report = useCallback<Report>(response => {
    if (!id || !path) return
    // A stored path can be a symlink. Compare the session identity, while
    // file operations keep using the server-resolved workspace root.
    const summary = response && (response.session_workspace_path ?? response.root_path) === path
      ? response.git_summary ?? null : null
    setSnapshot(previous => previous?.id === id && previous.path === path && previous.summary === summary
      ? previous : { id, path, summary })
  }, [id, path])

  useEffect(() => {
    if (!id || !online || browsing) return
    let cancelled = false
    listSessionFilesOnce(id, '', refreshKey)
      .then(response => { if (!cancelled) report(response) })
      .catch(() => { if (!cancelled) report(null) })
    return () => { cancelled = true }
  }, [browsing, id, online, refreshKey, report])

  return {
    report,
    summary: online && snapshot && snapshot.id === id && snapshot.path === path ? snapshot.summary : null,
  }
}
