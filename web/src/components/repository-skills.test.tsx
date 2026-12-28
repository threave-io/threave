import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RepositorySkills } from '@/components/repository-skills'
import {
  createRepositorySkill, createUserSkill, deleteRepositorySkill, deleteUserSkill, fetchSessionSkills, getRepositorySkill, getUserSkill,
  listRepositorySkills, listUserSkills, repairRepositorySkillClaudeBridge,
  repairRepositorySkillClaudeBridges, repairUserSkillClaudeBridge, updateRepositorySkill, updateUserSkill, type RepositorySkill, type AgentSkillCatalog,
} from '@/lib/api'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    fetchSessionSkills: vi.fn(),
    listRepositorySkills: vi.fn(),
    getRepositorySkill: vi.fn(),
    createRepositorySkill: vi.fn(),
    updateRepositorySkill: vi.fn(),
    deleteRepositorySkill: vi.fn(),
    repairRepositorySkillClaudeBridge: vi.fn(),
    repairRepositorySkillClaudeBridges: vi.fn(),
    listUserSkills: vi.fn(),
    getUserSkill: vi.fn(),
    createUserSkill: vi.fn(),
    updateUserSkill: vi.fn(),
    deleteUserSkill: vi.fn(),
    repairUserSkillClaudeBridge: vi.fn(),
    repairUserSkillClaudeBridges: vi.fn(),
  }
})

const session = {
  id: 'sess_1', title: 'Skills session', agent_type: 'codex' as const, status: 'idle' as const,
  workspace_path: '/repo', event_count: 0, tool_count: 0, created_at: '2026-09-01T12:00:00Z',
  updated_at: '2026-09-01T12:00:00Z', completed_at: null, archived_at: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  vi.mocked(listRepositorySkills).mockResolvedValue([])
  vi.mocked(listUserSkills).mockResolvedValue({ home_path: '/Users/tester', skills: [] })
  vi.mocked(createRepositorySkill).mockResolvedValue({
    directory_name: 'review-code', name: 'review-code', description: 'Review code changes',
    path: '.agents/skills/review-code/SKILL.md', modified_at: '2026-09-01T12:00:00Z', revision: 'rev_1',
    validation_errors: [], resource_count: 0, editable: true, linked: false,
    instructions: '# Review', claude_bridge: { status: 'linked', path: '.claude/skills/review-code' },
  })
})

afterEach(() => { vi.restoreAllMocks() })

test('manages service-user skills without a session', async () => {
  vi.mocked(createUserSkill).mockResolvedValue({
    directory_name: 'personal-review', name: 'personal-review', description: 'Review my projects',
    path: '.agents/skills/personal-review/SKILL.md', revision: 'rev_user', validation_errors: [],
    resource_count: 0, editable: true, linked: false,
    claude_bridge: { status: 'linked', path: '.claude/skills/personal-review' },
  })
  const user = userEvent.setup()
  render(<RepositorySkills userScope onOpenSessions={vi.fn()} />)
  expect(await screen.findByText('/Users/tester/.agents/skills')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'User skills' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'New skill' }))
  expect(screen.getByRole('heading', { name: 'New user skill' })).toBeVisible()
  await user.type(screen.getByLabelText('Name'), 'personal-review')
  await user.type(screen.getByLabelText('Description'), 'Review my projects')
  await user.click(screen.getByRole('button', { name: 'Save skill' }))
  await waitFor(() => expect(createUserSkill).toHaveBeenCalledWith(expect.objectContaining({
    name: 'personal-review', description: 'Review my projects',
  })))
})

const conflictingSkill = {
  directory_name: 'review-code', name: 'review-code', description: 'Review code changes',
  path: '.agents/skills/review-code/SKILL.md', modified_at: '2026-09-01T12:00:00Z', revision: 'rev_1',
  validation_errors: [], resource_count: 0, editable: true, linked: false,
  claude_bridge: { status: 'conflict' as const, path: '.claude/skills/review-code', message: 'an existing non-symlink entry is in the way' },
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}

async function editSkill(user: ReturnType<typeof userEvent.setup>, name: string) {
  const trigger = await screen.findByRole('button', { name: `Actions for ${name}` })
  await user.click(trigger)
  await user.click(await screen.findByRole('menuitem', { name: 'Edit' }))
  return trigger
}

const linkedSkill: RepositorySkill = {
  ...conflictingSkill,
  description: 'Review  code. Inspect the diff.\nCheck for regressions and missing tests.',
  claude_bridge: { status: 'linked', path: '.claude/skills/review-code' },
}

const otherSkill: RepositorySkill = {
  ...linkedSkill,
  directory_name: 'check-layout', name: 'check-layout', description: 'Check a layout.',
  path: '.agents/skills/check-layout/SKILL.md',
  claude_bridge: { status: 'linked', path: '.claude/skills/check-layout' },
}

test('searches full routing text and tokens, discloses the exact text by keyboard and clears filters', async () => {
  vi.mocked(listRepositorySkills).mockResolvedValue([linkedSkill, otherSkill])
  const user = userEvent.setup()
  render(<RepositorySkills session={session} embedded />)
  const search = await screen.findByRole('searchbox', { name: 'Search skills' })
  expect(screen.getByText('$review-code')).toBeVisible()
  expect(screen.getByText('Review code.')).toBeVisible()
  expect(screen.queryByText(/Inspect the diff/)).toBeNull()
  await user.type(search, '$Review-code regressions')
  expect(screen.getByRole('status')).toHaveTextContent('1 of 2 skills')
  expect(screen.queryByText('$check-layout')).toBeNull()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Favorites' })).toHaveFocus()
  await user.tab()
  const trigger = screen.getByRole('button', { name: 'Review code', expanded: false })
  expect(trigger).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText(/Inspect the diff/).textContent).toBe(linkedSkill.description)
  expect(screen.getByText(linkedSkill.path)).toBeVisible()
  expect(screen.getByText('Claude bridge linked')).toBeVisible()
  await user.keyboard(' ')
  expect(screen.queryByText(/Inspect the diff/)).toBeNull()
  await user.type(search, ' absent')
  expect(screen.getByText('No skills match these filters.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(search).toHaveFocus()
  expect(search).toHaveValue('')
  await user.type(search, 'check layout{Escape}')
  expect(search).toHaveValue('')
  expect(screen.getByText('$check-layout')).toBeVisible()
  expect(listRepositorySkills).toHaveBeenCalledTimes(1)
  expect(getRepositorySkill).not.toHaveBeenCalled()
})

test('isolates favorites by catalog, shares them across sessions in the same root and recovers from no favorites', async () => {
  vi.mocked(listRepositorySkills).mockResolvedValue([linkedSkill, otherSkill])
  vi.mocked(listUserSkills).mockResolvedValue({ home_path: session.workspace_path, skills: [linkedSkill] })
  const user = userEvent.setup()
  const { rerender } = render(<RepositorySkills session={session} />)
  const favorite = () => screen.findByRole('button', { name: 'Favorite review-code' })
  await user.click(await favorite())
  rerender(<RepositorySkills userScope />)
  expect(await favorite()).toHaveAttribute('aria-pressed', 'false')
  rerender(<RepositorySkills session={{ ...session, workspace_path: '/other' }} />)
  expect(await favorite()).toHaveAttribute('aria-pressed', 'false')
  rerender(<RepositorySkills session={{ ...session, id: 'sess_2' }} />)
  expect(await favorite()).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('button', { name: 'Favorites' }))
  expect(screen.queryByText('$check-layout')).toBeNull()
  await user.click(await favorite())
  expect(screen.getByText(/No favorites yet/)).toBeVisible()
  expect(screen.getByRole('searchbox')).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(screen.getByRole('button', { name: 'Favorites' })).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByText('$check-layout')).toBeVisible()
})

test('uses directory identity for duplicates and keeps malformed metadata and bridge errors visible', async () => {
  const broken = {
    ...linkedSkill, directory_name: 'older', path: '.agents/skills/older/SKILL.md',
    validation_errors: ['frontmatter name must match the skill directory'], editable: false,
    claude_bridge: { status: 'error' as const, path: '.claude/skills/older', message: 'permission denied' },
    modified_at: 'not a date',
  }
  vi.mocked(listRepositorySkills).mockResolvedValue([broken, linkedSkill])
  const user = userEvent.setup()
  const onOpenFile = vi.fn()
  render(<RepositorySkills session={session} onOpenFile={onOpenFile} />)
  expect(await screen.findByText('Couldn’t check 1 Claude bridge.')).toBeVisible()
  expect(screen.getByText('Claude: permission denied')).toBeVisible()
  expect(screen.getByText('Needs repair')).toBeVisible()
  expect(screen.getByText(broken.validation_errors[0])).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Favorite older' }))
  await user.click(screen.getByRole('button', { name: 'Favorites' }))
  expect(screen.queryByText('$review-code')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Review code in older' }))
  expect(screen.getByText(broken.path)).toBeVisible()
  expect(screen.queryByText(/Updated/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Open SKILL.md' }))
  expect(onOpenFile).toHaveBeenCalledWith(broken.path)
  expect(repairRepositorySkillClaudeBridge).not.toHaveBeenCalled()
})

test('rejects a late response after switching agent, workspace or scope', async () => {
  let resolveOriginal!: (skills: RepositorySkill[]) => void
  vi.mocked(listRepositorySkills).mockReturnValueOnce(new Promise((resolve) => { resolveOriginal = resolve }))
  const { rerender } = render(<RepositorySkills session={session} />)
  expect(screen.getByText('Loading repository skills…')).toBeVisible()
  expect(screen.queryByText('No repository skills')).toBeNull()
  rerender(<RepositorySkills session={{ ...session, agent_type: 'claude', workspace_path: '/new' }} />)
  expect(await screen.findByText('No repository skills')).toBeVisible()
  expect(listRepositorySkills).toHaveBeenCalledTimes(2)
  rerender(<RepositorySkills userScope />)
  expect(await screen.findByText('No user skills')).toBeVisible()
  await act(async () => resolveOriginal([conflictingSkill]))
  expect(screen.queryByText(/an existing non-symlink/)).toBeNull()
  expect(screen.getByText('No user skills')).toBeVisible()
})

test('retires pending editor requests when another session is selected', async () => {
  let resolveDetail!: (skill: RepositorySkill) => void
  vi.mocked(listRepositorySkills).mockResolvedValueOnce([conflictingSkill])
  vi.mocked(getRepositorySkill).mockReturnValueOnce(new Promise((resolve) => { resolveDetail = resolve }))
  const user = userEvent.setup()
  const { rerender } = render(<RepositorySkills session={session} />)
  await user.click(await screen.findByRole('button', { name: 'Actions for review-code' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Edit' }))
  expect(getRepositorySkill).toHaveBeenCalledWith('sess_1', 'review-code')
  rerender(<RepositorySkills session={session} resolvingSessionID="sess_2" />)
  expect(screen.getByText('Loading skills…')).toBeVisible()
  rerender(<RepositorySkills session={{ ...session, id: 'sess_2' }} />)
  expect(await screen.findByText('No repository skills')).toBeVisible()
  await act(async () => resolveDetail(conflictingSkill))
  expect(screen.queryByLabelText('Name')).toBeNull()
  expect(screen.getByRole('button', { name: 'New skill' })).toBeEnabled()
})

test('distinguishes a failed load from an empty catalog and waits for explicit retry', async () => {
  vi.mocked(listUserSkills).mockRejectedValueOnce(new Error('read failed'))
  const user = userEvent.setup()
  render(<RepositorySkills userScope />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load user skills. read failed')
  expect(screen.queryByText('No user skills')).toBeNull()
  expect(listUserSkills).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('No user skills')).toBeVisible()
  expect(listUserSkills).toHaveBeenCalledTimes(2)
})

test('creates a repository skill with the guided editor', async () => {
  const user = userEvent.setup()
  render(<RepositorySkills session={session} onOpenFile={vi.fn()} />)

  await screen.findByText('No repository skills')
  await user.click(screen.getByRole('button', { name: 'New skill' }))
  await user.type(screen.getByLabelText('Name'), 'review-code')
  await user.type(screen.getByLabelText('Description'), 'Review code changes')
  await user.clear(screen.getByLabelText('Instructions (Markdown)'))
  await user.type(screen.getByLabelText('Instructions (Markdown)'), '# Review')
  await user.click(screen.getByRole('button', { name: 'Save skill' }))

  await waitFor(() => expect(createRepositorySkill).toHaveBeenCalledWith('sess_1', {
    name: 'review-code', description: 'Review code changes', instructions: '# Review', revision: undefined,
  }))
})

test('embedded list keeps the action and moves help out of the empty state', async () => {
  const user = userEvent.setup()
  render(<RepositorySkills session={session} embedded />)
  const emptyState = await screen.findByText('No repository skills')
  expect(emptyState.parentElement).toHaveClass('w-full')
  expect(screen.queryByRole('heading', { name: 'Repository skills' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Repository skills help' }))
  expect(screen.getByRole('dialog')).toBeVisible()
})

test('routes invalid skills to the Files editor', async () => {
  const onOpenFile = vi.fn()
  vi.mocked(listRepositorySkills).mockResolvedValue([{
    directory_name: 'broken-skill', name: 'broken-skill', description: '',
    path: '.agents/skills/broken-skill/SKILL.md', validation_errors: ['SKILL.md frontmatter is not closed'],
    resource_count: 2, editable: false, linked: false,
    claude_bridge: { status: 'missing', path: '.claude/skills/broken-skill' },
  }])
  const user = userEvent.setup()
  render(<RepositorySkills session={session} onOpenFile={onOpenFile} />)
  await user.click(await screen.findByRole('button', { name: 'Open SKILL.md' }))
  expect(onOpenFile).toHaveBeenCalledWith('.agents/skills/broken-skill/SKILL.md')
})

test('keeps favorites usable without browser storage through an explicit user bridge repair', async () => {
  const missing = { ...linkedSkill, claude_bridge: { ...linkedSkill.claude_bridge, status: 'missing' as const } }
  vi.mocked(listUserSkills)
    .mockResolvedValueOnce({ home_path: '/home/test', skills: [missing, otherSkill] })
    .mockResolvedValue({ home_path: '/home/test', skills: [linkedSkill, otherSkill] })
  vi.mocked(repairUserSkillClaudeBridge).mockResolvedValue({ skill: linkedSkill })
  vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('Blocked') })
  vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('Blocked') })
  const user = userEvent.setup()
  render(<RepositorySkills userScope />)
  expect(await screen.findByRole('button', { name: 'Repair Claude bridges' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Favorite review-code' }))
  expect(screen.getByText(/Favorite changes only apply in this view/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Favorites' }))
  expect(screen.queryByRole('button', { name: 'Repair Claude bridges' })).toBeNull()
  expect(repairUserSkillClaudeBridge).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Link Claude' }))
  expect(repairUserSkillClaudeBridge).toHaveBeenCalledWith('review-code')
  expect(repairRepositorySkillClaudeBridge).not.toHaveBeenCalled()
  expect(await screen.findByText('Linked review-code for Claude.')).toBeVisible()
  expect(await screen.findByRole('button', { name: 'Favorite review-code', pressed: true })).toBeVisible()
  expect(screen.queryByText('$check-layout')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Link Claude' })).toBeNull()
})

test('bulk repair requires an explicit action, reports the server count and keeps conflicts visible', async () => {
  const missing = { ...otherSkill, claude_bridge: { ...otherSkill.claude_bridge, status: 'missing' as const } }
  vi.mocked(listRepositorySkills)
    .mockResolvedValueOnce([missing, conflictingSkill])
    .mockResolvedValue([otherSkill, conflictingSkill])
  vi.mocked(repairRepositorySkillClaudeBridges).mockResolvedValue({ repaired: 1, skills: [otherSkill, conflictingSkill] })
  const user = userEvent.setup()
  render(<RepositorySkills session={session} embedded />)
  expect(await screen.findByText('1 missing Claude bridge')).toBeVisible()
  expect(repairRepositorySkillClaudeBridges).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Repair Claude bridges' }))
  expect(repairRepositorySkillClaudeBridges).toHaveBeenCalledWith(session.id)
  expect(await screen.findByText('Repaired 1 Claude bridge.')).toBeVisible()
  expect(await screen.findByRole('button', { name: 'Keep existing' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Repair Claude bridges' })).toBeNull()
  expect(repairRepositorySkillClaudeBridge).not.toHaveBeenCalled()
})

test('edits the full discovery description with revision, preserves a failed edit and moves favorites on successful rename', async () => {
  const detail = { ...linkedSkill, instructions: '# Review\n\nRead the patch.' }
  const renamed = { ...detail, name: 'review-patch', directory_name: 'review-patch', path: '.agents/skills/review-patch/SKILL.md' }
  vi.mocked(listUserSkills)
    .mockResolvedValueOnce({ home_path: '/home/test', skills: [linkedSkill] })
    .mockResolvedValue({ home_path: '/home/test', skills: [renamed] })
  vi.mocked(getUserSkill).mockResolvedValue(detail)
  vi.mocked(updateUserSkill).mockRejectedValueOnce(new Error('revision conflict')).mockResolvedValue(renamed)
  const user = userEvent.setup()
  const { unmount } = render(<RepositorySkills userScope />)
  await user.click(await screen.findByRole('button', { name: 'Favorite review-code' }))
  await user.click(screen.getByRole('button', { name: 'Actions for review-code' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Edit' }))
  expect(await screen.findByRole('heading', { name: 'Edit user skill' })).toBeVisible()
  expect(getUserSkill).toHaveBeenCalledWith('review-code')
  expect(screen.getByLabelText('Description')).toHaveValue(detail.description)
  await user.clear(screen.getByLabelText('Name'))
  await user.type(screen.getByLabelText('Name'), renamed.name)
  await user.click(screen.getByRole('button', { name: 'Save skill' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('revision conflict')
  expect(updateUserSkill).toHaveBeenCalledTimes(1)
  expect(updateUserSkill).toHaveBeenCalledWith('review-code', {
    name: renamed.name, description: detail.description, instructions: detail.instructions, revision: detail.revision,
  })
  expect(screen.getByLabelText('Name')).toHaveValue(renamed.name)
  expect(screen.getByRole('button', { name: 'Favorite review-code', pressed: true })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save skill' }))
  expect(await screen.findByText('Saved review-patch.')).toBeVisible()
  unmount()
  render(<RepositorySkills userScope />)
  expect(await screen.findByRole('button', { name: 'Favorite review-patch', pressed: true })).toBeVisible()
})

test('confirms the exact user bundle and resource count before deleting and retiring its favorite', async () => {
  const bundle = { ...linkedSkill, resource_count: 2 }
  vi.mocked(listUserSkills)
    .mockResolvedValueOnce({ home_path: '/home/test', skills: [bundle] })
    .mockResolvedValueOnce({ home_path: '/home/test', skills: [] })
    .mockResolvedValue({ home_path: '/home/test', skills: [bundle] })
  vi.mocked(deleteUserSkill).mockResolvedValue(undefined)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const user = userEvent.setup()
  const { unmount } = render(<RepositorySkills userScope />)
  await user.click(await screen.findByRole('button', { name: 'Favorite review-code' }))
  const remove = async () => {
    await user.click(screen.getByRole('button', { name: 'Actions for review-code' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  }
  await remove()
  expect(confirm).toHaveBeenCalledWith('Delete “review-code” and 2 supporting files? This removes the entire bundle.')
  expect(deleteUserSkill).not.toHaveBeenCalled()
  await remove()
  expect(deleteUserSkill).toHaveBeenCalledWith('review-code')
  expect(await screen.findByText('No user skills')).toBeVisible()
  unmount()
  render(<RepositorySkills userScope />)
  expect(await screen.findByRole('button', { name: 'Favorite review-code', pressed: false })).toBeVisible()
})

test('can keep an existing Claude-specific entry', async () => {
  vi.mocked(listRepositorySkills).mockResolvedValue([conflictingSkill])
  const user = userEvent.setup()
  const { unmount } = render(<RepositorySkills session={session} onOpenFile={vi.fn()} />)
  expect(await screen.findByText('Claude: an existing non-symlink entry is in the way')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Keep existing' }))
  expect(screen.queryByText('Claude: an existing non-symlink entry is in the way')).not.toBeInTheDocument()
  expect(screen.getByText('Claude kept existing')).toBeInTheDocument()

  unmount()
  render(<RepositorySkills session={session} onOpenFile={vi.fn()} />)
  expect(await screen.findByText('Claude kept existing')).toBeInTheDocument()
})

test('can replace a conflict with a backed-up Claude bridge', async () => {
  vi.mocked(listRepositorySkills).mockResolvedValue([conflictingSkill])
  vi.mocked(repairRepositorySkillClaudeBridge).mockResolvedValue({
    skill: { ...conflictingSkill, claude_bridge: { status: 'linked', path: '.claude/skills/review-code' } },
    backup_path: '.claude/skills/review-code.gorchestra-backup-20260901T120000Z',
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const user = userEvent.setup()
  render(<RepositorySkills session={session} onOpenFile={vi.fn()} />)
  await user.click(await screen.findByRole('button', { name: 'Replace with bridge' }))
  await waitFor(() => expect(repairRepositorySkillClaudeBridge).toHaveBeenCalledWith('sess_1', 'review-code', true))
  expect(await screen.findByText(/previous entry is backed up at/)).toHaveTextContent('.claude/skills/review-code.gorchestra-backup-20260901T120000Z')
})

test('locks the editor and catalog mutations during a save and restores the draft on failure', async () => {
  const pending = deferred<RepositorySkill>()
  const missing = { ...otherSkill, claude_bridge: { ...otherSkill.claude_bridge, status: 'missing' as const } }
  vi.mocked(listRepositorySkills).mockResolvedValue([linkedSkill, missing])
  vi.mocked(getRepositorySkill).mockResolvedValue(linkedSkill)
  vi.mocked(updateRepositorySkill).mockReturnValueOnce(pending.promise)
  const user = userEvent.setup()
  render(<RepositorySkills session={session} />)

  await editSkill(user, 'review-code')
  const description = screen.getByLabelText('Description')
  await user.type(description, ' More detail')
  const save = screen.getByRole('button', { name: 'Save skill' })
  act(() => { save.click(); save.click() })
  expect(updateRepositorySkill).toHaveBeenCalledTimes(1)
  for (const field of ['Name', 'Description', 'Instructions (Markdown)']) {
    expect(screen.getByLabelText(field)).toBeDisabled()
  }
  for (const button of ['Saving…', 'Cancel', 'Close skill editor', 'Link Claude', 'Repair Claude bridges']) {
    expect(screen.getByRole('button', { name: button })).toBeDisabled()
  }
  await user.click(screen.getByRole('button', { name: 'Actions for check-layout' }))
  expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveAttribute('data-disabled')
  await user.keyboard('{Escape}')
  await act(async () => pending.reject(new Error('revision conflict')))
  expect(screen.getByRole('alert')).toHaveTextContent('revision conflict')
  expect(description).toHaveValue(linkedSkill.description + ' More detail')
  expect(description).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Save skill' })).toBeEnabled()
})

test('protects the edited bundle while keeping the draft editable during unrelated repair and refresh', async () => {
  const missing = { ...linkedSkill, claude_bridge: { ...linkedSkill.claude_bridge, status: 'missing' as const } }
  const pending = deferred<{ skill: RepositorySkill }>()
  const refresh = deferred<RepositorySkill[]>()
  vi.mocked(listRepositorySkills).mockResolvedValueOnce([missing, conflictingSkillForOtherDirectory()])
    .mockReturnValueOnce(refresh.promise)
  vi.mocked(getRepositorySkill).mockResolvedValue(missing)
  vi.mocked(repairRepositorySkillClaudeBridge).mockReturnValueOnce(pending.promise)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const user = userEvent.setup()
  render(<RepositorySkills session={session} />)

  const trigger = await editSkill(user, 'review-code')
  expect(screen.getByRole('button', { name: 'Repair Claude bridges' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Link Claude' })).toBeDisabled()
  await user.click(trigger)
  expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveAttribute('data-disabled')
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Replace with bridge' }))
  expect(repairRepositorySkillClaudeBridge).toHaveBeenCalledExactlyOnceWith(session.id, 'check-layout', true)
  const description = screen.getByLabelText('Description')
  await user.type(description, ' Still editable')
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Save skill' })).toBeDisabled()
  expect(deleteRepositorySkill).not.toHaveBeenCalled()

  await act(async () => pending.resolve({ skill: otherSkill }))
  expect(screen.getByText('Loading repository skills…')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Save skill' })).toBeDisabled()
  expect(description).toBeEnabled()
  await act(async () => refresh.resolve([missing, otherSkill]))
  expect(description).toHaveValue(missing.description + ' Still editable')
  expect(screen.getByRole('button', { name: 'Save skill' })).toBeEnabled()
})

function conflictingSkillForOtherDirectory(): RepositorySkill {
  return { ...otherSkill, claude_bridge: { ...otherSkill.claude_bridge, status: 'conflict' } }
}

test('unlinks only the chosen linked entry and blocks a competing save while unlinking', async () => {
  const link = { ...otherSkill, name: linkedSkill.name, editable: false, linked: true, resource_count: 2 }
  const pending = deferred<void>()
  vi.mocked(listRepositorySkills).mockResolvedValueOnce([linkedSkill, link]).mockResolvedValue([linkedSkill])
  vi.mocked(getRepositorySkill).mockResolvedValue(linkedSkill)
  vi.mocked(deleteRepositorySkill).mockReturnValueOnce(pending.promise)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const user = userEvent.setup()
  render(<RepositorySkills session={session} />)

  await editSkill(user, 'review-code')
  await user.click(screen.getByRole('button', { name: 'Actions for check-layout' }))
  expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull()
  await user.click(screen.getByRole('menuitem', { name: 'Unlink' }))
  expect(confirm).toHaveBeenCalledExactlyOnceWith('Unlink “check-layout”? Its source bundle and supporting files will stay in place.')
  expect(deleteRepositorySkill).toHaveBeenCalledExactlyOnceWith(session.id, 'check-layout')
  expect(screen.getByLabelText('Name')).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Save skill' })).toBeDisabled()
  await act(async () => pending.resolve(undefined))
  expect(await screen.findByText('Unlinked check-layout.')).toBeVisible()
  expect(await screen.findByRole('button', { name: 'Actions for review-code' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Actions for check-layout' })).toBeNull()
})

test.each([false, true])('preserves keep-existing across refresh with blocked writes (blocked reads: %s)', async (blockReads) => {
  const missing = { ...otherSkill, claude_bridge: { ...otherSkill.claude_bridge, status: 'missing' as const } }
  vi.mocked(listUserSkills).mockResolvedValueOnce({ home_path: '/home/test', skills: [conflictingSkill, missing] })
    .mockResolvedValueOnce({ home_path: '/home/test', skills: [conflictingSkill, otherSkill] })
  vi.mocked(repairUserSkillClaudeBridge).mockResolvedValue({ skill: otherSkill })
  if (blockReads) vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('Blocked') })
  vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('Blocked') })
  const user = userEvent.setup()
  render(<RepositorySkills userScope />)

  await user.click(await screen.findByRole('button', { name: 'Keep existing' }))
  await user.click(screen.getByRole('button', { name: 'Link Claude' }))
  expect(await screen.findByRole('button', { name: 'Reconsider' })).toBeVisible()
  expect(screen.getByText('Claude kept existing')).toBeVisible()
  expect(screen.queryByText(/path has a conflict/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Reconsider' }))
  expect(screen.getByRole('button', { name: 'Keep existing' })).toBeVisible()
})

test('moves focus into Edit and restores the directory trigger or search on cancel', async () => {
  const duplicate = { ...otherSkill, name: linkedSkill.name }
  vi.mocked(listRepositorySkills).mockResolvedValue([duplicate, linkedSkill])
  vi.mocked(getRepositorySkill).mockResolvedValueOnce(duplicate)
  const pending = deferred<RepositorySkill>()
  vi.mocked(getRepositorySkill).mockReturnValueOnce(pending.promise)
  const user = userEvent.setup()
  render(<RepositorySkills session={session} />)

  const trigger = await editSkill(user, 'check-layout')
  await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(trigger).toHaveFocus()

  await editSkill(user, 'check-layout')
  await act(async () => pending.resolve(duplicate))
  await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
  const search = screen.getByRole('searchbox')
  await user.type(search, 'regressions')
  expect(trigger).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Close skill editor' }))
  expect(search).toHaveFocus()
})

const repoDiscovery: AgentSkillCatalog = {
  skills: [{ name: linkedSkill.name, path: '/repo/' + linkedSkill.path, scope: 'repo', enabled: true, description: linkedSkill.description }],
  errors: [],
}

const userDiscovery: AgentSkillCatalog = {
  skills: [{ ...repoDiscovery.skills[0], path: '/Users/tester/' + linkedSkill.path, scope: 'user' }],
  errors: [],
}

test('chooses a user-scope destination explicitly and inserts into its draft by keyboard', async () => {
  vi.mocked(listUserSkills).mockResolvedValue({ home_path: '/Users/tester', skills: [linkedSkill, otherSkill] })
  vi.mocked(fetchSessionSkills).mockResolvedValue(userDiscovery)
  const other = { ...session, id: 'second', title: 'Second session', workspace_path: '/second' }
  const archived = { ...session, id: 'archived', title: 'Archived session', archived_at: '2026-12-01' }
  const onInsert = vi.fn()
  const recentUsage = vi.fn().mockReturnValue('2026-12-01T00:00:00Z')
  const user = userEvent.setup()
  render(<RepositorySkills userScope session={session} targets={[session, other, archived]} onInsert={onInsert} recentUsage={recentUsage} />)
  const button = await screen.findByRole('button', { name: 'Insert review-code into draft' })
  const select = screen.getByRole('combobox', { name: 'Draft destination' })
  expect(select).toHaveValue('')
  expect(screen.queryByRole('option', { name: /Archived session/ })).toBeNull()
  expect(button).toBeDisabled()
  expect(fetchSessionSkills).not.toHaveBeenCalled()
  await user.selectOptions(select, screen.getByRole('option', { name: /Second session/ }))
  expect(screen.getByText(/Codex · \/second · Availability/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Review code' }))
  expect(screen.getByText('$review-code Apply this skill to the current task.')).toBeVisible()
  expect(screen.getByText(/Last used/)).toBeVisible()
  expect(recentUsage).toHaveBeenCalledWith({ scope: 'user', root: '/Users/tester', path: linkedSkill.path })
  button.focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByText('Added to draft.')).toBeVisible()
  expect(fetchSessionSkills).toHaveBeenCalledExactlyOnceWith(other.id, true)
  expect(onInsert).toHaveBeenCalledExactlyOnceWith(other.id, { name: linkedSkill.name, path: userDiscovery.skills[0].path })
  expect(updateUserSkill).not.toHaveBeenCalled()
  expect(createUserSkill).not.toHaveBeenCalled()
})

test('uses only the current repository session and surfaces an unavailable provider', async () => {
  vi.mocked(listRepositorySkills).mockResolvedValue([linkedSkill, { ...otherSkill, validation_errors: ['Malformed skill'] }])
  vi.mocked(fetchSessionSkills).mockRejectedValue(new Error('agent skills unavailable'))
  const user = userEvent.setup()
  const onInsert = vi.fn()
  render(<RepositorySkills session={session} targets={[{ ...session, id: 'other' }]} onInsert={onInsert} />)
  expect(await screen.findByText(/· Skills session/)).toBeVisible()
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getByRole('button', { name: 'Insert check-layout into draft' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Insert review-code into draft' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('agent skills unavailable')
  expect(fetchSessionSkills).toHaveBeenCalledExactlyOnceWith(session.id, true)
  expect(onInsert).not.toHaveBeenCalled()
})

test.each(['selection', 'agent', 'archive', 'removal', 'workspace'] as const)(
  'drops pending insertion after a destination %s change',
  async (change) => {
    vi.mocked(listUserSkills).mockResolvedValue({ home_path: '/Users/tester', skills: [linkedSkill] })
    const pending = deferred<AgentSkillCatalog>()
    vi.mocked(fetchSessionSkills).mockReturnValue(pending.promise)
    const second = { ...session, id: 'second', title: 'Second session' }
    const onInsert = vi.fn()
    const user = userEvent.setup()
    const view = render(<RepositorySkills userScope targets={[session, second]} onInsert={onInsert} />)
    const select = await screen.findByRole('combobox')
    await user.selectOptions(select, screen.getByRole('option', { name: /Skills session/ }))
    await user.click(screen.getByRole('button', { name: 'Insert review-code into draft' }))
    expect(await screen.findByText('Checking availability…')).toBeVisible()
    if (change === 'selection') {
      await user.selectOptions(select, screen.getByRole('option', { name: /Second session/ }))
    } else {
      const updated = change === 'agent' ? { ...session, agent_type: 'claude' as const }
        : change === 'archive' ? { ...session, archived_at: '2026-12-01' }
        : { ...session, workspace_path: '/different' }
      view.rerender(<RepositorySkills userScope targets={change === 'removal' ? [second] : [updated, second]} onInsert={onInsert} />)
      expect(select).toHaveValue('')
    }
    await act(async () => pending.resolve(userDiscovery))
    expect(onInsert).not.toHaveBeenCalled()
    expect(screen.queryByText('Checking availability…')).toBeNull()
  },
)

test('rechecks a Claude bridge on insertion and rejects it if the link changed', async () => {
  vi.mocked(listRepositorySkills).mockResolvedValue([linkedSkill])
  const discovered = { ...repoDiscovery.skills[0], path: '/repo/.claude/skills/review-code/SKILL.md' }
  vi.mocked(fetchSessionSkills).mockResolvedValue({ skills: [discovered], errors: [] })
  vi.mocked(getRepositorySkill).mockResolvedValueOnce(conflictingSkill).mockResolvedValueOnce(linkedSkill)
  const onInsert = vi.fn()
  const user = userEvent.setup()
  render(<RepositorySkills session={{ ...session, agent_type: 'claude' }} onInsert={onInsert} />)
  const button = await screen.findByRole('button', { name: 'Insert review-code into draft' })
  await user.click(button)
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(onInsert).not.toHaveBeenCalled()
  await user.click(button)
  expect(await screen.findByText('Added to draft.')).toBeVisible()
  expect(getRepositorySkill).toHaveBeenCalledTimes(2)
  expect(onInsert).toHaveBeenCalledExactlyOnceWith(session.id, { name: discovered.name, path: discovered.path })
  expect(repairRepositorySkillClaudeBridge).not.toHaveBeenCalled()
})

test('keeps user insertion unavailable when the current session is the only implicit destination', async () => {
  vi.mocked(listUserSkills).mockResolvedValue({ home_path: '/Users/tester', skills: [linkedSkill] })
  const onInsert = vi.fn()
  render(<RepositorySkills userScope session={session} onInsert={onInsert} />)
  expect(await screen.findByText('No eligible session destination.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Insert review-code into draft' })).toBeDisabled()
  expect(fetchSessionSkills).not.toHaveBeenCalled()
  expect(onInsert).not.toHaveBeenCalled()
})
