import { SettingsAction, SettingsActions, SettingsEmptyState, SettingsField as Field, SettingsInfo, SettingsPanel, SettingsToolbar } from './settings-ui'
import { AlertTriangle, BookOpen, Check, ChevronRight, FileCode2, Link2, Menu, Pencil, Plus, RefreshCw, Search, Star, Trash2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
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
import {
  filterSkillCatalog,
  readSkillFavorites,
  skillCatalogEntries,
  skillFavoritesKey,
  writeSkillFavorites,
  type SkillCatalogEntry,
} from '@/lib/skill-catalog'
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
  const [query, setQuery] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [favorites, setFavorites] = useState({ key: '', names: new Set<string>(), temporary: false })
  const search = useRef<HTMLInputElement>(null)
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
        const key = skillFavoritesKey(userScope ? 'user' : 'repo', catalog.home_path, sessionID)
        const names = readSkillFavorites(key)
        setFavorites((current) => current.key === key ? current : { key, names, temporary: false })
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

  const updateFavorite = (name: string, favorite: boolean, previousName = name) => {
    const names = new Set(favorites.names)
    names.delete(previousName)
    if (favorite) names.add(name)
    const temporary = !writeSkillFavorites(favorites.key, names)
    setFavorites({ key: favorites.key, names, temporary })
  }

  const clearFilters = () => {
    setQuery('')
    setFavoritesOnly(false)
    search.current?.focus()
  }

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
      if (form.currentName && form.currentName !== saved.directory_name && favorites.names.has(form.currentName)) {
        updateFavorite(saved.directory_name, true, form.currentName)
      }
      setForm(null)
      setNotice(
        saved.claude_bridge.status === 'linked'
          ? `Saved ${saved.name}.`
          : `Saved ${saved.name}. Its Claude bridge needs attention.`,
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

  const entries = useMemo(() => skillCatalogEntries(skills), [skills])
  const results = filterSkillCatalog(entries, query, favoritesOnly ? favorites.names : undefined)
  const filtering = favoritesOnly || Boolean(query.trim())
  const favoriteCount = skills.filter((skill) => favorites.names.has(skill.directory_name)).length
  const missingBridges = skills.filter((skill) => skill.claude_bridge.status === 'missing').length
  const bridgeErrors = skills.filter((skill) => skill.claude_bridge.status === 'error').length
  const bridgeConflicts = skills.filter((skill) =>
    skill.claude_bridge.status === 'conflict' && !ignoredConflicts.includes(skill.directory_name),
  ).length
  const title = userScope ? 'User skills' : 'Repository skills'
  const skillPath = `${root || (userScope ? '~' : '')}/.agents/skills`
  const ready = !loading && !loadError
  const count = ready && (
    <span role="status" className="text-xs tabular-nums text-muted-foreground">
      {filtering && `${results.length} of `}{skills.length} {skills.length === 1 ? 'skill' : 'skills'}
    </span>
  )

  return (
    <div className={userScope ? 'h-full overflow-y-auto bg-background' : `${embedded ? '' : 'repository-skills-body px-3 pb-3 '}flex h-full min-h-0 flex-col overflow-y-auto`}>
      <SettingsPanel className={userScope ? 'dashboard-overview-content mx-auto max-w-5xl px-4 sm:px-6 lg:px-8' : embedded ? undefined : 'px-0 pt-0'}>
        <section className="grid min-w-0 grid-cols-1 gap-3" aria-label={embedded ? title : undefined} aria-labelledby={embedded ? undefined : 'repository-skills-heading'}>
          <SettingsToolbar>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {userScope && onOpenSessions ? <Button type="button" size="icon" variant="ghost" aria-label="Open sessions" onClick={onOpenSessions} className="-ml-2 lg:hidden"><Menu /></Button> : null}
                {!embedded && (
                  <>
                    <BookOpen className="size-5 text-primary" aria-hidden="true" />
                    <h1 id="repository-skills-heading" className="text-(length:--text-session) font-semibold">{title}</h1>
                  </>
                )}
                {count}
                <SettingsInfo label={title}>
                  {embedded && <p className="font-mono text-xs">{skillPath}</p>}
                  <p>Check Skills in the session composer to see which skills the agent can use.</p>
                  <p>A Claude bridge links a skill into the Claude skills directory. Repair creates missing links and leaves existing entries alone.</p>
                </SettingsInfo>
              </div>
              {!embedded && <p className="mt-1 font-mono text-xs text-muted-foreground">{skillPath}</p>}
            </div>
            <Button size="sm" disabled={!ready || Boolean(busy) || Boolean(form)} onClick={() => setForm(emptyForm())}>
              <Plus />New skill
            </Button>
          </SettingsToolbar>
          {ready && skills.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-[1_1_12rem]">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  type="search"
                  ref={search}
                  aria-label="Search skills"
                  placeholder="Search skills"
                  className="pl-9"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) {
                      event.stopPropagation()
                      setQuery('')
                    }
                  }}
                />
              </div>
              <Button variant="outline" aria-pressed={favoritesOnly} onClick={() => setFavoritesOnly(!favoritesOnly)}
                className="aria-pressed:border-primary aria-pressed:bg-selected aria-pressed:text-link">
                <Star className={favoritesOnly ? 'fill-current' : undefined} />Favorites
                <span className="tabular-nums" aria-hidden="true">{favoriteCount}</span>
              </Button>
            </div>
          )}
          {favorites.temporary && <p role="status" className="text-xs text-warning">Storage unavailable. Favorite changes only apply in this view.</p>}
          {ready && !filtering && missingBridges > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-(length:--control-text) text-muted-foreground">
              <span>{missingBridges} missing Claude {missingBridges === 1 ? 'bridge' : 'bridges'}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={Boolean(busy)}
                onClick={() => void perform('repair-all', async () => {
                  const result = userScope
                    ? await repairUserSkillClaudeBridges()
                    : await repairRepositorySkillClaudeBridges(sessionID)
                  setNotice(result.repaired === 1 ? 'Repaired 1 Claude bridge.' : `Repaired ${result.repaired} Claude bridges.`)
                })}
              >
                <RefreshCw />Repair Claude bridges
              </Button>
            </div>
          )}
          {ready && !filtering && (bridgeConflicts > 0 || bridgeErrors > 0) && (
            <div className="flex items-start gap-2 text-(length:--control-text) text-warning">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div>
                {bridgeConflicts > 0 && <p>{bridgeConflicts} Claude {bridgeConflicts === 1 ? 'path has a conflict' : 'paths have conflicts'}. Existing entries were left untouched.</p>}
                {bridgeErrors > 0 && <p>Couldn’t check {bridgeErrors} Claude {bridgeErrors === 1 ? 'bridge' : 'bridges'}.</p>}
              </div>
            </div>
          )}
          {error ? <div role="alert" className="text-destructive">{error}</div> : null}
          {loadError ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-destructive">
              <p>Couldn’t load {title.toLowerCase()}. {loadError}</p>
              <Button size="sm" variant="outline" onClick={reload}><RefreshCw />Retry</Button>
            </div>
          ) : null}
          {notice ? <div role="status" className="text-success">{notice}</div> : null}
        </section>

        {form ? <SkillEditor userScope={userScope} form={form} setForm={setForm} saving={busy === 'save'} onSave={() => void save()} onCancel={() => setForm(null)} /> : null}

        {!loading && !loadError && skills.length === 0 && !form ? (
          <SettingsEmptyState>No {userScope ? 'user' : 'repository'} skills</SettingsEmptyState>
        ) : null}
        {loading ? <div role="status" className="p-6 text-center text-sm text-muted-foreground">Loading {title.toLowerCase()}…</div> : null}

        {ready && skills.length > 0 && results.length === 0 && (
          <div className="border-t border-border py-6 text-center">
            <p className="mb-2 text-muted-foreground">
              {favoritesOnly && favoriteCount === 0 ? 'No favorites yet. Star a skill to find it here.' : 'No skills match these filters.'}
            </p>
            <Button size="sm" variant="outline" onClick={clearFilters}>Clear filters</Button>
          </div>
        )}
        {ready && results.length > 0 && (
          <ul className="min-w-0 divide-y divide-border border-y border-border">
            {results.map((entry) => {
              const { skill } = entry
              const name = skill.directory_name
              const favorite = favorites.names.has(name)
              const conflictIgnored = skill.claude_bridge.status === 'conflict' && ignoredConflicts.includes(name)
              return (
                <li key={name} className="min-w-0 py-(--table-space)">
                  <SkillPreview entry={entry}>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Favorite ${name}`}
                      aria-pressed={favorite}
                      title={favorite ? 'Remove from favorites' : 'Add to favorites'}
                      className="text-muted-foreground aria-pressed:text-warning"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        updateFavorite(name, !favorite)
                        if (favoritesOnly) search.current?.focus()
                      }}
                    >
                      <Star className={favorite ? 'fill-current' : undefined} />
                    </Button>
                    <SettingsActions name={name}>
                      <SettingsAction disabled={!skill.editable || Boolean(busy) || Boolean(form)} onSelect={() => void edit(skill)}><Pencil />Edit</SettingsAction>
                      <SettingsAction
                        disabled={Boolean(busy)}
                        onSelect={() => {
                          const resources = skill.resource_count ? ` and ${skill.resource_count} supporting ${skill.resource_count === 1 ? 'file' : 'files'}` : ''
                          if (window.confirm(`Delete “${name}”${resources}? This removes the entire bundle.`)) {
                            void perform(`delete-${name}`, async () => {
                              if (userScope) await deleteUserSkill(name)
                              else await deleteRepositorySkill(sessionID, name)
                              if (favorite) updateFavorite(name, false)
                            }, `Deleted ${name}.`)
                          }
                        }}
                      ><Trash2 />Delete</SettingsAction>
                    </SettingsActions>
                  </SkillPreview>
                  {skill.validation_errors.length > 0 && (
                    <div className="mt-2 flex items-start gap-2 text-(length:--control-text) text-warning">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <ul>{skill.validation_errors.map((message) => <li key={message}>{message}</li>)}</ul>
                    </div>
                  )}
                  {skill.claude_bridge.message && !conflictIgnored ? <p className="mt-2 text-(length:--control-text) text-warning">Claude: {skill.claude_bridge.message}</p> : null}
                  <div className="mt-2 flex flex-wrap items-center gap-2 empty:hidden">
                    <BridgeBadge skill={skill} ignored={conflictIgnored} />
                    {!skill.editable && onOpenFile ? <Button size="sm" variant="outline" onClick={() => onOpenFile(skill.path)}><FileCode2 />Open SKILL.md</Button> : null}
                    {skill.claude_bridge.status === 'missing' ? (
                      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void perform(
                        `bridge-${name}`,
                        () => userScope ? repairUserSkillClaudeBridge(name) : repairRepositorySkillClaudeBridge(sessionID, name),
                        `Linked ${name} for Claude.`,
                      )}><Link2 />Link Claude</Button>
                    ) : null}
                    {skill.claude_bridge.status === 'conflict' ? (
                      <>
                        <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => setConflictIgnored(name, !conflictIgnored)}>
                          {conflictIgnored ? <RefreshCw /> : <Check />}{conflictIgnored ? 'Reconsider' : 'Keep existing'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={Boolean(busy)}
                          onClick={() => {
                            if (!window.confirm(`Replace the existing Claude entry for “${name}” with a bridge? Threave will move it to a timestamped backup first.`)) return
                            void perform(`replace-${name}`, async () => {
                              const result = userScope
                                ? await repairUserSkillClaudeBridge(name, true)
                                : await repairRepositorySkillClaudeBridge(sessionID, name, true)
                              setConflictIgnored(name, false)
                              setNotice(result.backup_path ? `Linked ${name} for Claude. The previous entry is backed up at ${result.backup_path}.` : `Linked ${name} for Claude.`)
                            })
                          }}
                        ><Link2 />Replace with bridge</Button>
                      </>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </SettingsPanel>
    </div>
  )
}

function SkillPreview({ entry, children }: { entry: SkillCatalogEntry; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  const detailsID = useId()
  const { skill, label, invocation, purpose } = entry
  const updated = expanded && skill.modified_at && formatDate(skill.modified_at)
  return (
    <>
      <div className="flex min-w-0 items-start gap-1">
        <div className="min-w-0 flex-1">
          <div className="flex min-h-(--control-small) flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="min-w-0">
              <button
                type="button"
                className="flex min-h-(--control-small) max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-left font-semibold hover:text-link"
                aria-label={skill.name && skill.name !== skill.directory_name ? `${label} in ${skill.directory_name}` : undefined}
                aria-expanded={expanded}
                aria-controls={detailsID}
                onClick={() => setExpanded(!expanded)}
              >
                <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground ${expanded ? 'rotate-90' : ''}`} />
                {label}
              </button>
            </h2>
            {invocation ? <code className="min-w-0 text-(length:--text-code) text-link">{invocation}</code> : (
              <>
                <code className="min-w-0 text-xs text-muted-foreground">{skill.directory_name}</code>
                <Badge variant="warning">Needs repair</Badge>
              </>
            )}
            {skill.linked && <Badge variant="outline">Linked bundle</Badge>}
          </div>
        </div>
        {children}
      </div>
      {!expanded && purpose && <p className="truncate pl-[1.375rem] text-(length:--control-text) text-muted-foreground">{purpose}</p>}
      <div id={detailsID} hidden={!expanded}>
        {expanded && (
          <div className="mt-1 space-y-2 border-l-2 border-primary/40 pl-3">
            <p className="whitespace-pre-wrap leading-relaxed">{skill.description || 'No description available.'}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <code>{skill.path}</code>
              <span>{skill.resource_count} supporting {skill.resource_count === 1 ? 'file' : 'files'}</span>
              {updated && <span>Updated {updated}</span>}
              {skill.claude_bridge.status === 'linked' && <span className="inline-flex items-center gap-1"><Link2 className="size-3.5" aria-hidden="true" />Claude bridge linked</span>}
            </div>
          </div>
        )}
      </div>
    </>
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
  return <Badge variant={variant}>Claude bridge {status}</Badge>
}

function emptyForm(): FormState { return { currentName: null, name: '', description: '', instructions: '# Instructions\n\n' } }
function errorMessage(error: unknown) { return error instanceof Error && error.message ? error.message : 'Skill request failed.' }
function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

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
