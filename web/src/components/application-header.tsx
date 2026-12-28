import { BookOpen, FolderClosed, ChevronDown, PanelLeft, Plus, Search } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { WorkspacePicker } from '@/components/workspace-picker'

type Props = {
  sidebar: boolean
  onToggleSidebar: () => void
  currentWorkspace: string
  newWorkspace: string
  onWorkspace: (path: string) => void
  overviewSelected: boolean
  userSkillsSelected: boolean
  onOverview: () => void
  onUserSkills: () => void
  onSearch?: () => void
  onCreate: () => void
  createDisabled: boolean
  notificationAction: ReactNode
  appMenuAction: ReactNode
}

function workspaceName(path: string) {
  return path.split(/[/\\]/).filter(Boolean).at(-1) || path || 'Workspace'
}

export function WorkspaceTarget({ currentWorkspace, newWorkspace, onWorkspace, createDisabled }:
  Pick<Props, 'currentWorkspace' | 'newWorkspace' | 'onWorkspace' | 'createDisabled'>) {
  const [open, setOpen] = useState(false)
  const [pendingPath, setPendingPath] = useState('')
  const [ready, setReady] = useState(false)
  const display = newWorkspace || currentWorkspace
  return (
    <Dialog open={open} onOpenChange={next => {
      setPendingPath('')
      setReady(false)
      setOpen(next)
    }}>
      <DialogTrigger asChild>
        <button type="button" className="workspace-selector" disabled={createDisabled}
          aria-label="Choose workspace for new sessions"
          title={(newWorkspace ? 'New sessions · ' : 'Current workspace · ') + display}>
          <FolderClosed/><span>{workspaceName(display)}</span><ChevronDown/>
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader className="pr-5">
          <DialogTitle>Workspace for new sessions</DialogTitle>
          <DialogDescription>
            Choose where new sessions start in this tab. Existing sessions stay in place.
            Child sessions inherit their parent’s workspace.
          </DialogDescription>
        </DialogHeader>
        <WorkspacePicker initialPath={display} onPathChange={setPendingPath} onReadyChange={setReady}/>
        <div className="flex flex-wrap justify-end gap-2">
          {newWorkspace && <Button variant="ghost" onClick={() => { onWorkspace(''); setOpen(false) }}>Use default</Button>}
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={!pendingPath || !ready || createDisabled} onClick={() => {
            onWorkspace(pendingPath)
            setOpen(false)
          }}>Use workspace</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function ApplicationHeader(props: Props) {
  const { sidebar, onToggleSidebar, overviewSelected, userSkillsSelected, onOverview, onUserSkills,
    onSearch, onCreate, createDisabled, notificationAction, appMenuAction } = props
  return (
    <header className="application-mast">
      <div className="mast-start">
        <div className="mast-brand">
          <button type="button" aria-label="Overview" title="Overview" aria-keyshortcuts="Meta+O Control+O"
            aria-current={overviewSelected ? 'page' : undefined} onClick={onOverview}>
            <img alt="" src="/icon.svg" width="27" height="27"/>threave<span>.</span>
          </button>
          <button type="button" aria-label={sidebar ? 'Collapse sessions' : 'Show sessions'}
            aria-expanded={sidebar} onClick={onToggleSidebar}><PanelLeft/></button>
        </div>
        <WorkspaceTarget {...props}/>
      </div>
      <button type="button" aria-label="Search" className="mast-search" aria-keyshortcuts="Meta+K Control+K"
        onClick={onSearch} disabled={!onSearch}>
        <Search/>Search sessions<kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
      </button>
      <nav className="mast-tools" aria-label="Global">
        {notificationAction}
        <button type="button" aria-label="User skills" title="Skills" aria-keyshortcuts="Meta+S Control+S"
          aria-current={userSkillsSelected ? 'page' : undefined} onClick={onUserSkills}><BookOpen/></button>
        {appMenuAction}
        <button type="button" className="mast-new" disabled={createDisabled} onClick={onCreate}>
          <Plus/>New session
        </button>
      </nav>
    </header>
  )
}
