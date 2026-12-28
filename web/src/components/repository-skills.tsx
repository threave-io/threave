import { SettingsAction, SettingsActions, SettingsEmptyState, SettingsField as Field, SettingsInfo, SettingsPanel, SettingsToolbar } from './settings-ui'
import { AlertTriangle, BookOpen, Check, FileCode2, Link2, Menu, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  createRepositorySkill,
  createUserSkill,
  deleteRepositorySkill,
  deleteUserSkill,
  getRepositorySkill,
  getUserSkill,
  listRepositorySkills,
  listUserSkills,
  repairRepositorySkillClaudeBridge,
  repairRepositorySkillClaudeBridges,
  repairUserSkillClaudeBridge,
  repairUserSkillClaudeBridges,
  updateRepositorySkill,
  updateUserSkill,
  type RepositorySkill,
  type RepositorySkillInput,
  type Session,
} from '@/lib/api'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

type FormState = {
  currentName: string | null
  name: string
  description: string
  instructions: string
  revision?: string
}

type RepositorySkillsProps = {
  session?: Session | null
  resolvingSessionID?: string | null
  onOpenFile?: (path: string) => void
  userScope?: boolean
  onOpenSessions?: () => void
  embedded?: boolean
}

export function RepositorySkills(props: RepositorySkillsProps) {
  const { session, userScope, resolvingSessionID } = props
  if (!userScope && (!session?.id || (resolvingSessionID && session.id !== resolvingSessionID))) {
    return <div role="status" className="flex h-full items-center justify-center text-sm text-muted-foreground">{resolvingSessionID ? 'Loading skills…' : 'Select a session'}</div>
  }

  // Retire the entire view on a scope switch, including pending edits and mutations.
  const key = userScope ? 'user' : JSON.stringify([session?.id, session?.workspace_path, session?.agent_type])
  return <ScopedSkills key={key} {...props} />
}

function ScopedSkills({ session, onOpenFile, userScope = false, onOpenSessions, embedded = false }: RepositorySkillsProps) {
  const [skills, setSkills] = useState<RepositorySkill[]>([])
  const [form, setForm] = useState<FormState | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [ignoredConflicts, setIgnoredConflicts] = useState<string[]>([])
  const [homePath, setHomePath] = useState('')
  const sessionID = userScope ? '' : session?.id ?? ''
  const workspace = userScope ? '' : session?.workspace_path ?? ''
  const root = userScope ? homePath : workspace

  const reload = () => {
    setLoading(true)
    setLoadError('')
    setRefresh((current) => current + 1)
  }

  useEffect(() => {
    let current = true
    async function load() {
      try {
        const catalog = userScope
          ? await listUserSkills()
          : { home_path: workspace, skills: await listRepositorySkills(sessionID) }
        if (!current) return
        setHomePath(catalog.home_path)
        setIgnoredConflicts(readIgnoredBridgeConflicts(catalog.home_path))
        setSkills(catalog.skills)
      } catch (reason) {
        if (current) {
          setSkills([])
          setLoadError(errorMessage(reason))
        }
      } finally {
        if (current) setLoading(false)
      }
    }
    void load()
    return () => { current = false }
  }, [refresh, sessionID, userScope, workspace])

  const setConflictIgnored = (name: string, ignored: boolean) => {
    const next = ignored
      ? Array.from(new Set([...ignoredConflicts, name])).sort()
      : ignoredConflicts.filter((item) => item !== name)
    writeIgnoredBridgeConflicts(root, next)
    setIgnoredConflicts(next)
  }

  const edit = async (skill: RepositorySkill) => {
    setBusy(`edit-${skill.directory_name}`)
    setError('')
    try {
      const detail = userScope
        ? await getUserSkill(skill.directory_name)
        : await getRepositorySkill(sessionID, skill.directory_name)
      setForm({
        currentName: skill.directory_name,
        name: detail.name,
        description: detail.description,
        instructions: detail.instructions ?? '',
        revision: detail.revision,
      })
    } catch (editError) {
      setError(errorMessage(editError))
    } finally {
      setBusy('')
    }
  }

  const save = async () => {
    if (!form) return
    setBusy('save')
    setError('')
    setNotice('')
    try {
      const input: RepositorySkillInput = {
        name: form.name.trim(),
        description: form.description.trim(),
        instructions: form.instructions,
        revision: form.revision,
      }
      const saved = form.currentName
        ? userScope
          ? await updateUserSkill(form.currentName, input)
          : await updateRepositorySkill(sessionID, form.currentName, input)
        : userScope
          ? await createUserSkill(input)
          : await createRepositorySkill(sessionID, input)
      setForm(null)
      setNotice(
        saved.claude_bridge.status === 'linked'
          ? `Saved ${saved.name}.`
          : `Saved ${saved.name}; its Claude bridge needs attention.`,
      )
      reload()
    } catch (saveError) {
      setError(errorMessage(saveError))
    } finally {
      setBusy('')
    }
  }

  const perform = async (key: string, action: () => Promise<unknown>, message = '') => {
    setBusy(key)
    setError('')
    setNotice('')
    try {
      await action()
      if (message) setNotice(message)
      reload()
    } catch (actionError) {
      setError(errorMessage(actionError))
    } finally {
      setBusy('')
    }
  }

  const missingBridges = skills.filter((skill) => skill.claude_bridge.status === 'missing').length
  const bridgeConflicts = skills.filter((skill) =>
    skill.claude_bridge.status === 'error' ||
    (skill.claude_bridge.status === 'conflict' && !ignoredConflicts.includes(skill.directory_name)),
  ).length
  const title = userScope ? 'User skills' : 'Repository skills'
  const skillPath = userScope
    ? `${homePath || '~'}/.agents/skills`
    : `${session?.workspace_path ?? ''}/.agents/skills`

  return (
    <div className={userScope ? 'h-full overflow-y-auto bg-background' : `${embedded ? '' : 'repository-skills-body px-3 pb-3 '}flex h-full min-h-0 flex-col overflow-y-auto`}>
      <SettingsPanel className={userScope ? 'dashboard-overview-content mx-auto max-w-5xl px-4 sm:px-6 lg:px-8' : embedded ? undefined : 'px-0 pt-0'}>
        <section className={embedded ? 'shrink-0' : 'shrink-0 rounded-lg border border-border/80 bg-background/72 p-4 shadow-sm'} aria-label={embedded ? "Repository skills" : undefined} aria-labelledby={embedded ? undefined : "repository-skills-heading"}>
          <SettingsToolbar>
            {embedded ? (
              <div className="flex items-center gap-1">
                <span className="text-xs text-muted-foreground">{skills.length} {skills.length === 1 ? 'skill' : 'skills'}</span>
                <SettingsInfo label="Repository skills"><p className="font-mono text-xs">{skillPath}</p><p>Claude bridges link repository skills into the Claude skills directory. Repair restores missing links.</p></SettingsInfo>
              </div>
            ) : (
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {userScope && onOpenSessions ? <Button type="button" size="icon" variant="ghost" aria-label="Open sessions" onClick={onOpenSessions} className="-ml-2 shrink-0 lg:hidden"><Menu /></Button> : null}
                  <BookOpen className="size-5 text-primary" aria-hidden="true" />
                  <h1 id="repository-skills-heading" className="text-base font-semibold">{title}</h1>
                  <Badge variant="secondary">{skills.length}</Badge>
                </div>
                <p className="mt-1 truncate text-xs text-muted-foreground" title={skillPath}>
                  {skillPath}
                </p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {(!embedded || missingBridges > 0) && <Button
                size="sm"
                variant="outline"
                disabled={Boolean(busy) || missingBridges === 0}
                onClick={() => void perform('repair-all', async () => {
                  const result = userScope
                    ? await repairUserSkillClaudeBridges()
                    : await repairRepositorySkillClaudeBridges(sessionID)
                  setNotice(result.repaired === 1 ? 'Repaired 1 Claude bridge.' : `Repaired ${result.repaired} Claude bridges.`)
                })}
              >
                <RefreshCw />Repair Claude bridges
              </Button>}
              <Button size="sm" disabled={loading || Boolean(loadError) || Boolean(busy) || Boolean(form)} onClick={() => setForm(emptyForm())}>
                <Plus />New skill
              </Button>
            </div>
          </SettingsToolbar>
          {bridgeConflicts > 0 ? (
            <div className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
              {bridgeConflicts} Claude {bridgeConflicts === 1 ? 'path has a conflict' : 'paths have conflicts'}. Existing entries were left untouched.
            </div>
          ) : null}
          {error ? <div role="alert" className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</div> : null}
          {loadError ? (
            <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-destructive">
              <p>Couldn’t load {title.toLowerCase()}. {loadError}</p>
              <Button size="sm" variant="outline" onClick={reload}><RefreshCw />Retry</Button>
            </div>
          ) : null}
          {notice ? <div role="status" className="mt-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">{notice}</div> : null}
        </section>

        {form ? <SkillEditor userScope={userScope} form={form} setForm={setForm} saving={busy === 'save'} onSave={() => void save()} onCancel={() => setForm(null)} /> : null}

        {!loading && !loadError && skills.length === 0 && !form ? (
          <SettingsEmptyState>No {userScope ? 'user' : 'repository'} skills</SettingsEmptyState>
        ) : null}
        {loading ? <div role="status" className="p-6 text-center text-sm text-muted-foreground">Loading {title.toLowerCase()}…</div> : null}

        {skills.map((skill) => {
          const conflictIgnored = skill.claude_bridge.status === 'conflict' && ignoredConflicts.includes(skill.directory_name)
          return <section key={skill.directory_name} className="border-t border-border/70 pt-4">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold">{skill.name || skill.directory_name}</h2>
                  {skill.validation_errors.length > 0 && <Badge variant="warning">Needs repair</Badge>}
                  <SettingsInfo label={skill.name || skill.directory_name}>
                <div className="grid gap-2 text-xs text-muted-foreground">
                  <span className="font-mono">{skill.path}</span>
                  <span>{skill.resource_count} supporting {skill.resource_count === 1 ? 'file' : 'files'}</span>
                  {skill.modified_at ? <span>Updated {formatDate(skill.modified_at)}</span> : null}
                </div>
                  </SettingsInfo>
                  <BridgeBadge skill={skill} ignored={conflictIgnored} />
                  {skill.linked ? <Badge variant="outline">Linked bundle</Badge> : null}
                </div>
                {skill.description ? <p className="mt-1 text-sm text-muted-foreground">{skill.description}</p> : null}
                {skill.validation_errors.length > 0 ? (
                  <div className="mt-3 flex gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    <ul className="list-inside list-disc">{skill.validation_errors.map((message) => <li key={message}>{message}</li>)}</ul>
                  </div>
                ) : null}
                {skill.claude_bridge.message && !conflictIgnored ? <p className="mt-2 text-xs text-muted-foreground">Claude: {skill.claude_bridge.message}</p> : null}
              </div>
              <div className="flex max-w-[45%] flex-wrap justify-end gap-2">
                {!skill.editable && onOpenFile ? <Button size="sm" variant="outline" onClick={() => onOpenFile(skill.path)}><FileCode2 />Open SKILL.md</Button> : null}
                {skill.claude_bridge.status === 'missing' ? (
                  <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void perform(
                    `bridge-${skill.directory_name}`,
                    () => userScope ? repairUserSkillClaudeBridge(skill.directory_name) : repairRepositorySkillClaudeBridge(sessionID, skill.directory_name),
                    `Linked ${skill.name} for Claude.`,
                  )}><Link2 />Link Claude</Button>
                ) : null}
                {skill.claude_bridge.status === 'conflict' ? (
                  <>
                    <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => setConflictIgnored(skill.directory_name, !conflictIgnored)}>
                      {conflictIgnored ? <RefreshCw /> : <Check />}{conflictIgnored ? 'Reconsider' : 'Keep existing'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        if (!window.confirm(`Replace the existing Claude entry for “${skill.directory_name}” with a bridge? Threave will move it to a timestamped backup first.`)) return
                        void perform(`replace-${skill.directory_name}`, async () => {
                          const result = userScope
                            ? await repairUserSkillClaudeBridge(skill.directory_name, true)
                            : await repairRepositorySkillClaudeBridge(sessionID, skill.directory_name, true)
                          setConflictIgnored(skill.directory_name, false)
                          setNotice(result.backup_path ? `Linked ${skill.name} for Claude. The previous entry is backed up at ${result.backup_path}.` : `Linked ${skill.name} for Claude.`)
                        })
                      }}
                    ><Link2 />Replace with bridge</Button>
                  </>
                ) : null}
                <SettingsActions name={skill.name || skill.directory_name}>
                <SettingsAction disabled={!skill.editable || Boolean(busy) || Boolean(form)} onSelect={() => void edit(skill)}><Pencil />Edit</SettingsAction>
                <SettingsAction
                  disabled={Boolean(busy)}
                  onSelect={() => {
                    const resources = skill.resource_count ? ` and ${skill.resource_count} supporting ${skill.resource_count === 1 ? 'file' : 'files'}` : ''
                    if (window.confirm(`Delete “${skill.directory_name}”${resources}? This removes the entire bundle.`)) {
                      void perform(
                        `delete-${skill.directory_name}`,
                        () => userScope ? deleteUserSkill(skill.directory_name) : deleteRepositorySkill(sessionID, skill.directory_name),
                        `Deleted ${skill.directory_name}.`,
                      )
                    }
                  }}
                ><Trash2 />Delete</SettingsAction>
                </SettingsActions>
              </div>
            </div>
          </section>
        })}
      </SettingsPanel>
    </div>
  )
}

function SkillEditor({ userScope, form, setForm, saving, onSave, onCancel }: { userScope: boolean; form: FormState; setForm: (value: FormState | null | ((current: FormState | null) => FormState | null)) => void; saving: boolean; onSave: () => void; onCancel: () => void }) {
  const valid = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.name.trim()) && form.name.trim().length <= 64 && form.description.trim().length > 0 && form.description.trim().length <= 1024
  const change = (key: 'name' | 'description' | 'instructions', value: string) => setForm((current) => current ? { ...current, [key]: value } : current)
  return (
    <section className="rounded-lg border border-border/80 bg-card p-4 shadow-sm" aria-labelledby="skill-editor-heading">
      <div className="mb-4 flex items-center justify-between">
        <div><h2 id="skill-editor-heading" className="font-semibold">{form.currentName ? 'Edit' : 'New'} {userScope ? 'user' : 'repository'} skill</h2></div>
        <Button size="icon" variant="ghost" aria-label="Close skill editor" onClick={onCancel}><X /></Button>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Name" help="Use lowercase letters, numbers and single hyphens. Renaming preserves supporting files." htmlFor="repository-skill-name"><Input id="repository-skill-name" value={form.name} maxLength={64} placeholder="review-pull-request" onChange={(event) => change('name', event.target.value)} /></Field>
        <Field label="Description" htmlFor="repository-skill-description"><Textarea id="repository-skill-description" className="min-h-20 resize-y" value={form.description} maxLength={1024} placeholder="Review a pull request for correctness and regressions." onChange={(event) => change('description', event.target.value)} /></Field>
        <div className="md:col-span-2"><Field label="Instructions (Markdown)" htmlFor="repository-skill-instructions"><Textarea id="repository-skill-instructions" className="min-h-72 resize-y font-mono text-sm" value={form.instructions} placeholder="# Workflow&#10;&#10;1. Inspect the changes…" onChange={(event) => change('instructions', event.target.value)} /></Field></div>
      </div>
      <div className="mt-5 flex justify-end gap-2"><Button variant="outline" onClick={onCancel}>Cancel</Button><Button disabled={!valid || saving} onClick={onSave}>{saving ? 'Saving…' : 'Save skill'}</Button></div>
    </section>
  )
}

function BridgeBadge({ skill, ignored = false }: { skill: RepositorySkill; ignored?: boolean }) {
  if (ignored) return <Badge variant="outline">Claude kept existing</Badge>
  const status = skill.claude_bridge.status
  if (status === 'linked') return null
  const variant: BadgeProps['variant'] = status === 'missing' ? 'outline' : 'warning'
  return <Badge variant={variant}>Claude {status}</Badge>
}

function emptyForm(): FormState { return { currentName: null, name: '', description: '', instructions: '# Instructions\n\n' } }
function errorMessage(error: unknown) { return error instanceof Error ? error.message : 'Repository skill request failed' }
function formatDate(value: string) { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) }

const ignoredBridgeConflictsStorageKey = 'gorchestra.repository-skills.ignored-claude-conflicts'

function readIgnoredBridgeConflicts(workspace: string) {
  if (!workspace) return []
  try {
    const stored = JSON.parse(window.localStorage.getItem(ignoredBridgeConflictsStorageKey) ?? '{}') as Record<string, unknown>
    const names = stored[workspace]
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : []
  } catch {
    return []
  }
}

function writeIgnoredBridgeConflicts(workspace: string, names: string[]) {
  if (!workspace) return
  try {
    const stored = JSON.parse(window.localStorage.getItem(ignoredBridgeConflictsStorageKey) ?? '{}') as Record<string, unknown>
    if (names.length > 0) stored[workspace] = names
    else delete stored[workspace]
    window.localStorage.setItem(ignoredBridgeConflictsStorageKey, JSON.stringify(stored))
  } catch {
    // Acknowledgement remains active for this view when storage is unavailable.
  }
}
