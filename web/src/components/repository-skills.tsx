import { SettingsAction, SettingsActions, SettingsEmptyState, SettingsField as Field, SettingsInfo, SettingsPanel, SettingsToolbar } from './settings-ui'
import { AlertTriangle, BookOpen, Check, ChevronRight, FileCode2, Link2, Menu, Pencil, Plus, RefreshCw, Search, Star, Trash2, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  agentLabels,
  createRepositorySkill,
  createUserSkill,
  deleteRepositorySkill,
  deleteUserSkill,
  fetchSessionSkills,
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
  type SkillReference,
} from '@/lib/api'
import {
  filterSkillCatalog,
  readSkillFavorites,
  skillCatalogEntries,
  skillFavoritesKey,
  writeSkillFavorites,
  type SkillCatalogEntry,
} from '@/lib/skill-catalog'
import { resolveSkillTarget, rootedSkillPath, skillTargetKey, skillTargetSessions, type ManagedSkillScope } from '@/lib/skill-target'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

type Operation = 'edit' | 'save' | 'mutation' | 'refresh'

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
  targets?: Session[]
  onInsert?: (sessionID: string, skill: SkillReference) => void
  recentUsage?: (skill: { scope: ManagedSkillScope; root: string; path: string }) => string | undefined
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

function ScopedSkills({ session, onOpenFile, userScope = false, onOpenSessions, embedded = false, targets, onInsert, recentUsage }: RepositorySkillsProps) {
  const [skills, setSkills] = useState<RepositorySkill[]>([])
  const [form, setForm] = useState<FormState | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState<Operation | null>(null)
  const operation = useRef<Operation | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [ignoredConflicts, setIgnoredConflicts] = useState({ root: '', names: [] as string[], temporary: false })
  const [homePath, setHomePath] = useState('')
  const [query, setQuery] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [favorites, setFavorites] = useState({ key: '', names: new Set<string>(), temporary: false })
  const search = useRef<HTMLInputElement>(null)
  const newSkill = useRef<HTMLButtonElement>(null)
  const catalogView = useRef<HTMLDivElement>(null)
  const editorTrigger = useRef<HTMLButtonElement | null>(null)
  const restoreEditorFocus = useRef(false)
  const sessionID = userScope ? '' : session?.id ?? ''
  const workspace = userScope ? '' : session?.workspace_path ?? ''
  const root = userScope ? homePath : workspace

  const scope = userScope ? 'user' : 'repo'
  const destinationID = useId()
  const [selection, setSelection] = useState('')
  const [insertion, setInsertion] = useState<{ target: string; skill: string; state: 'checking' | 'success' | 'error'; message: string }>()
  const activeCheck = useRef<object | null>(null)
  const insertCallback = useRef(onInsert)
  const choices = userScope ? skillTargetSessions(targets ?? []) : skillTargetSessions(session ? [session] : [])
  const target = userScope ? choices.find((choice) => skillTargetKey(choice) === selection) : choices[0]
  const targetKey = target ? skillTargetKey(target) : ''
  if (userScope && selection && !target) {
    setSelection('')
  }
  const hasInsert = Boolean(onInsert)
  if (insertion && (!hasInsert || insertion.target !== targetKey)) setInsertion(undefined)

  // A committed destination or catalog change retires pending validation before it can hand off a draft.
  useLayoutEffect(() => {
    return () => { activeCheck.current = null }
  }, [targetKey, root, refresh, hasInsert])

  useLayoutEffect(() => {
    insertCallback.current = onInsert
  }, [onInsert])

  const ready = !loading && !loadError
  const formOpen = Boolean(form)

  useEffect(() => {
    if (formOpen || !restoreEditorFocus.current) return
    const trigger = editorTrigger.current
    const target = trigger?.isConnected && !trigger.disabled
      ? trigger
      : search.current ?? (newSkill.current?.disabled ? null : newSkill.current)
    if (!target) return
    restoreEditorFocus.current = false
    target.focus()
  }, [formOpen, ready])

  const begin = (next: Operation) => {
    if (!ready || operation.current) return false
    if (activeCheck.current) {
      activeCheck.current = null
      setInsertion(undefined)
    }
    operation.current = next
    setBusy(next)
    return true
  }

  const finish = () => {
    if (operation.current === 'refresh') return
    operation.current = null
    setBusy(null)
  }

  const reload = () => {
    operation.current = 'refresh'
    setBusy('refresh')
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
        const namesFromStorage = readIgnoredBridgeConflicts(catalog.home_path)
        setIgnoredConflicts((previous) => previous.root === catalog.home_path && (previous.temporary || !namesFromStorage)
          ? previous
          : { root: catalog.home_path, names: namesFromStorage ?? [], temporary: false })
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
        if (current) {
          operation.current = null
          setBusy(null)
          setLoading(false)
        }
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

  const conflictNames = ignoredConflicts.names
  const setConflictIgnored = (name: string, ignored: boolean) => {
    const next = ignored
      ? Array.from(new Set([...conflictNames, name])).sort()
      : conflictNames.filter((item) => item !== name)
    const temporary = !writeIgnoredBridgeConflicts(root, next)
    setIgnoredConflicts({ root, names: next, temporary })
  }

  const edit = async (skill: RepositorySkill) => {
    if (form || !begin('edit')) return
    const label = `Actions for ${skill.directory_name}`
    editorTrigger.current = Array.from(catalogView.current?.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]') ?? [])
      .find((button) => button.getAttribute('aria-label') === label) ?? null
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
      finish()
    }
  }

  const save = async () => {
    if (!form || !begin('save')) return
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
      finish()
    }
  }

  const perform = async (blockedByDraft: boolean, action: () => Promise<void>, confirmation?: string) => {
    if (blockedByDraft || !begin('mutation')) return
    try {
      if (confirmation && !window.confirm(confirmation)) return
      setError('')
      setNotice('')
      await action()
      reload()
    } catch (actionError) {
      setError(errorMessage(actionError))
    } finally {
      finish()
    }
  }

  const insert = async (skill: RepositorySkill) => {
    const source = rootedSkillPath(root, skill)
    if (!onInsert || !target || operation.current || activeCheck.current || !source) return
    const check = {}
    activeCheck.current = check
    const show = (state: 'checking' | 'success' | 'error', message: string) => {
      setInsertion({ target: targetKey, skill: skill.directory_name, state, message })
    }
    show('checking', 'Checking availability…')
    try {
      const catalog = await fetchSessionSkills(target.id, true)
      if (activeCheck.current !== check) return
      const match = resolveSkillTarget(catalog, scope, root, skill, target.agent_type)
      if (match.bridge) {
        const current = userScope
          ? await getUserSkill(skill.directory_name)
          : await getRepositorySkill(target.id, skill.directory_name)
        if (activeCheck.current !== check) return
        if (
          rootedSkillPath(root, current) !== source ||
          current.claude_bridge?.status !== 'linked' ||
          current.claude_bridge.path !== skill.claude_bridge.path ||
          current.revision !== skill.revision
        ) {
          throw new Error('The Claude bridge or managed skill changed. Reopen Skills and try again.')
        }
      }
      if (operation.current || !insertCallback.current) return
      insertCallback.current(target.id, match.reference)
      if (activeCheck.current === check) show('success', 'Added to draft.')
    } catch (reason) {
      if (activeCheck.current === check) show('error', `Couldn’t insert skill. ${errorMessage(reason)}`)
    } finally {
      if (activeCheck.current === check) activeCheck.current = null
    }
  }

  const entries = useMemo(() => skillCatalogEntries(skills), [skills])
  const results = filterSkillCatalog(entries, query, favoritesOnly ? favorites.names : undefined)
  const filtering = favoritesOnly || Boolean(query.trim())
  const favoriteCount = skills.filter((skill) => favorites.names.has(skill.directory_name)).length
  const missingBridges = skills.filter((skill) => skill.claude_bridge.status === 'missing').length
  const bridgeErrors = skills.filter((skill) => skill.claude_bridge.status === 'error').length
  const bridgeConflicts = skills.filter((skill) =>
    skill.claude_bridge.status === 'conflict' && !conflictNames.includes(skill.directory_name),
  ).length
  const title = userScope ? 'User skills' : 'Repository skills'
  const skillPath = `${root || (userScope ? '~' : '')}/.agents/skills`
  const bulkBlockedByDraft = skills.some((skill) =>
    skill.directory_name === form?.currentName && skill.claude_bridge.status === 'missing',
  )
  const count = ready && (
    <span role="status" className="text-xs tabular-nums text-muted-foreground">
      {filtering && `${results.length} of `}{skills.length} {skills.length === 1 ? 'skill' : 'skills'}
    </span>
  )

  return (
    <div ref={catalogView} className={userScope ? 'h-full overflow-y-auto bg-background' : `${embedded ? '' : 'repository-skills-body px-3 pb-3 '}flex h-full min-h-0 flex-col overflow-y-auto`}>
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
              {!embedded && <p className="mt-1 wrap-anywhere font-mono text-xs text-muted-foreground">{skillPath}</p>}
            </div>
            <Button size="sm" ref={newSkill} disabled={!ready || Boolean(busy) || formOpen} onClick={(event) => {
              if (operation.current || form) return
              editorTrigger.current = event.currentTarget
              setForm(emptyForm())
            }}>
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
          {onInsert && ready && skills.length > 0 && (
            <div className="grid min-w-0 gap-1.5 rounded-md border border-border bg-card p-3 text-(length:--control-text)">
              {userScope && choices.length > 0 ? (
                <>
                  <label className="font-medium" htmlFor={destinationID}>Draft destination</label>
                  <select
                    className="min-w-0 w-full truncate rounded-md border border-input bg-background px-2 py-1.5"
                    id={destinationID}
                    value={selection}
                    onChange={(event) => {
                      activeCheck.current = null
                      setSelection(event.target.value)
                      setInsertion(undefined)
                    }}
                  >
                    <option value="">Choose a session</option>
                    {choices.map((choice) => (
                      <option key={choice.id} value={skillTargetKey(choice)}>
                        {choice.title || choice.id} · {agentLabels[choice.agent_type] ?? choice.agent_type}
                        {choice.workspace_path && ` · ${choice.workspace_path}`} · {choice.id}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              {target ? (
                <>
                  {!userScope && <p className="wrap-anywhere"><span className="font-medium">Draft destination</span> · {target.title || target.id}</p>}
                  <p className="wrap-anywhere text-muted-foreground">
                    {agentLabels[target.agent_type] ?? target.agent_type}
                    {target.workspace_path && ` · ${target.workspace_path}`}
                    {' · '}{root.startsWith('/') ? 'Availability checked on insert' : 'Skill source root unavailable'}
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">{choices.length ? 'Choose a session to insert into its draft.' : 'No eligible session destination.'}</p>
              )}
            </div>
          )}
          {favorites.temporary && <p role="status" className="text-xs text-warning">Storage unavailable. Favorite changes only apply in this view.</p>}
          {ready && !filtering && missingBridges > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-(length:--control-text) text-muted-foreground">
              <span>{missingBridges} missing Claude {missingBridges === 1 ? 'bridge' : 'bridges'}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={Boolean(busy) || bulkBlockedByDraft}
                onClick={() => void perform(bulkBlockedByDraft, async () => {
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

        {form && (
          <SkillEditor userScope={userScope} form={form} setForm={setForm} saving={busy === 'save'}
            saveBlocked={!ready || Boolean(busy)} onSave={() => void save()} onCancel={() => {
              if (operation.current === 'save') return
              restoreEditorFocus.current = true
              setForm(null)
            }}
          />
        )}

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
              const editingSkill = form?.currentName === name
              const mutationDisabled = Boolean(busy) || editingSkill
              const rowStatus = insertion?.target === targetKey && insertion.skill === name ? insertion : undefined
              const inserting = insertion?.target === targetKey && insertion.state === 'checking'
              const canInsert = Boolean(target && rootedSkillPath(root, skill))
              const usage = recentUsage?.({ scope, root, path: skill.path })
              const lastUsed = usage && formatDate(usage)
              const removeLabel = skill.linked ? 'Unlink' : 'Delete'
              const conflictIgnored = skill.claude_bridge.status === 'conflict' && conflictNames.includes(name)
              return (
                <li key={name} className="min-w-0 py-(--table-space)">
                  <SkillPreview entry={entry} lastUsed={lastUsed}>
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
                        disabled={mutationDisabled}
                        onSelect={() => {
                          const resources = skill.resource_count ? ` and ${skill.resource_count} supporting ${skill.resource_count === 1 ? 'file' : 'files'}` : ''
                          const confirmation = skill.linked
                            ? `Unlink “${name}”? Its source bundle and supporting files will stay in place.`
                            : `Delete “${name}”${resources}? This removes the entire bundle.`
                          void perform(editingSkill, async () => {
                            if (userScope) await deleteUserSkill(name)
                            else await deleteRepositorySkill(sessionID, name)
                            if (favorite) updateFavorite(name, false)
                            setNotice(`${skill.linked ? 'Unlinked' : 'Deleted'} ${name}.`)
                          }, confirmation)
                        }}
                      ><Trash2 />{removeLabel}</SettingsAction>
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
                    {onInsert && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Insert ${name} into draft`}
                        disabled={!canInsert || Boolean(busy)}
                        aria-disabled={inserting || undefined}
                        className="aria-disabled:opacity-50"
                        onClick={() => void insert(skill)}
                      ><Plus />Insert into draft</Button>
                    )}
                    <BridgeBadge skill={skill} ignored={conflictIgnored} />
                    {!skill.editable && onOpenFile ? <Button size="sm" variant="outline" onClick={() => onOpenFile(skill.path)}><FileCode2 />Open SKILL.md</Button> : null}
                    {skill.claude_bridge.status === 'missing' ? (
                      <Button size="sm" variant="outline" disabled={mutationDisabled} onClick={() => void perform(editingSkill, async () => {
                        if (userScope) await repairUserSkillClaudeBridge(name)
                        else await repairRepositorySkillClaudeBridge(sessionID, name)
                        setNotice(`Linked ${name} for Claude.`)
                      })}><Link2 />Link Claude</Button>
                    ) : null}
                    {skill.claude_bridge.status === 'conflict' ? (
                      <>
                        <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => setConflictIgnored(name, !conflictIgnored)}>
                          {conflictIgnored ? <RefreshCw /> : <Check />}{conflictIgnored ? 'Reconsider' : 'Keep existing'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={mutationDisabled}
                          onClick={() => void perform(editingSkill, async () => {
                            const result = userScope
                              ? await repairUserSkillClaudeBridge(name, true)
                              : await repairRepositorySkillClaudeBridge(sessionID, name, true)
                            setConflictIgnored(name, false)
                            setNotice(result.backup_path ? `Linked ${name} for Claude. The previous entry is backed up at ${result.backup_path}.` : `Linked ${name} for Claude.`)
                          }, `Replace the existing Claude entry for “${name}” with a bridge? Threave will move it to a timestamped backup first.`)}
                        ><Link2 />Replace with bridge</Button>
                      </>
                    ) : null}
                  </div>
                  {onInsert && rowStatus && (
                    <p role={rowStatus.state === 'error' ? 'alert' : 'status'}
                      className={`mt-2 wrap-anywhere text-xs ${rowStatus.state === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>
                      {rowStatus.message}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </SettingsPanel>
    </div>
  )
}

function SkillPreview({ entry, children, lastUsed }: { entry: SkillCatalogEntry; children: ReactNode; lastUsed?: string }) {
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
                className="flex min-h-(--control-small) max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-left font-semibold wrap-anywhere hover:text-link"
                aria-label={skill.name && skill.name !== skill.directory_name ? `${label} in ${skill.directory_name}` : undefined}
                aria-expanded={expanded}
                aria-controls={detailsID}
                onClick={() => setExpanded(!expanded)}
              >
                <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground ${expanded ? 'rotate-90' : ''}`} />
                {label}
              </button>
            </h2>
            {invocation ? <code className="min-w-0 wrap-anywhere text-(length:--text-code) text-link">{invocation}</code> : (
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
            {invocation && <p className="wrap-anywhere text-xs text-muted-foreground">Example <code>{invocation} Apply this skill to the current task.</code></p>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <code className="min-w-0 wrap-anywhere">{skill.path}</code>
              <span>{skill.resource_count} supporting {skill.resource_count === 1 ? 'file' : 'files'}</span>
              {updated && <span>Updated {updated}</span>}
              {lastUsed && <span>Last used {lastUsed}</span>}
              {skill.claude_bridge.status === 'linked' && <span className="inline-flex items-center gap-1"><Link2 className="size-3.5" aria-hidden="true" />Claude bridge linked</span>}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

function SkillEditor({ userScope, form, setForm, saving, saveBlocked, onSave, onCancel }: { userScope: boolean; form: FormState; setForm: (value: FormState | null | ((current: FormState | null) => FormState | null)) => void; saving: boolean; saveBlocked: boolean; onSave: () => void; onCancel: () => void }) {
  const nameInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Let the row menu finish restoring focus before moving into the editor.
    const frame = window.requestAnimationFrame(() => {
      // Do not interrupt someone who has already started typing in another field.
      const active = document.activeElement
      if (active === document.body || (!form.currentName && active instanceof HTMLButtonElement) || active?.matches('button[aria-haspopup="menu"], [role="menuitem"], [role="menu"]')) {
        nameInput.current?.focus()
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [form.currentName])
  const valid = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.name.trim()) && form.name.trim().length <= 64 && form.description.trim().length > 0 && form.description.trim().length <= 1024
  const change = (key: 'name' | 'description' | 'instructions', value: string) => setForm((current) => current ? { ...current, [key]: value } : current)
  return (
    <section className="rounded-lg border border-border/80 bg-card p-4 shadow-sm" aria-labelledby="skill-editor-heading">
      <div className="mb-4 flex items-center justify-between">
        <div><h2 id="skill-editor-heading" className="font-semibold">{form.currentName ? 'Edit' : 'New'} {userScope ? 'user' : 'repository'} skill</h2></div>
        <Button size="icon" variant="ghost" aria-label="Close skill editor" disabled={saving} onClick={onCancel}><X /></Button>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Name" help="Use lowercase letters, numbers and single hyphens. Renaming preserves supporting files." htmlFor="repository-skill-name"><Input ref={nameInput} disabled={saving} id="repository-skill-name" value={form.name} maxLength={64} placeholder="review-pull-request" onChange={(event) => change('name', event.target.value)} /></Field>
        <Field label="Description" htmlFor="repository-skill-description"><Textarea disabled={saving} id="repository-skill-description" className="min-h-20 resize-y" value={form.description} maxLength={1024} placeholder="Review a pull request for correctness and regressions." onChange={(event) => change('description', event.target.value)} /></Field>
        <div className="md:col-span-2"><Field label="Instructions (Markdown)" htmlFor="repository-skill-instructions"><Textarea disabled={saving} id="repository-skill-instructions" className="min-h-72 resize-y font-mono text-sm" value={form.instructions} placeholder="# Workflow&#10;&#10;1. Inspect the changes…" onChange={(event) => change('instructions', event.target.value)} /></Field></div>
      </div>
      <div className="mt-5 flex justify-end gap-2"><Button variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button><Button disabled={!valid || saveBlocked} onClick={onSave}>{saving ? 'Saving…' : 'Save skill'}</Button></div>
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
    return undefined
  }
}

function writeIgnoredBridgeConflicts(workspace: string, names: string[]) {
  if (!workspace) return false
  try {
    const stored = JSON.parse(window.localStorage.getItem(ignoredBridgeConflictsStorageKey) ?? '{}') as Record<string, unknown>
    if (names.length > 0) stored[workspace] = names
    else delete stored[workspace]
    window.localStorage.setItem(ignoredBridgeConflictsStorageKey, JSON.stringify(stored))
    return true
  } catch {
    return false
  }
}
