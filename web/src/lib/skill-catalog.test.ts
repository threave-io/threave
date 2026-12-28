import { afterEach, expect, test, vi } from 'vitest'
import type { RepositorySkill } from '@/lib/api'
import {
  filterSkillCatalog,
  readSkillFavorites,
  skillCatalogEntries,
  skillFavoritesKey,
  writeSkillFavorites,
} from './skill-catalog'

const skill: RepositorySkill = {
  directory_name: 'review-code',
  name: 'review-code',
  description: 'Review  changes. Check for regressions.\nUse this for patches and pull requests.',
  path: '.agents/skills/review-code/SKILL.md',
  resource_count: 0,
  validation_errors: [],
  editable: true,
  linked: false,
  claude_bridge: { path: '.claude/skills/review-code', status: 'linked' },
}

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

test('derives a one-line purpose and the composer token without changing routing text', () => {
  const entries = skillCatalogEntries([Object.freeze(skill)])
  expect(entries[0]).toMatchObject({ label: 'Review code', invocation: '$review-code', purpose: 'Review changes.' })
  expect(entries[0].skill).toBe(skill)
  for (const query of ['Review CODE', '$review-code', ' pull  requests ', 'Patches   $Review-code', 'SKILL.md']) {
    expect(filterSkillCatalog(entries, query)).toEqual(entries)
  }
  expect(filterSkillCatalog(entries, 'review calendar')).toEqual([])
})

test('keeps malformed and duplicate names distinct by directory and avoids inventing invocations', () => {
  const duplicate = {
    ...skill, directory_name: 'old', path: '.agents/skills/old/SKILL.md',
    validation_errors: ['frontmatter name must match the skill directory'], editable: false,
  }
  const broken = { ...duplicate, directory_name: 'broken-link', name: '', description: '' }
  const entries = skillCatalogEntries([duplicate, broken, skill])
  expect(entries[0].invocation).toBe('')
  expect(entries[1]).toMatchObject({ label: 'Broken link', purpose: '', invocation: '' })
  expect(filterSkillCatalog(entries, 'Review code')).toEqual([entries[0], entries[2]])
  expect(filterSkillCatalog(entries, '$review-code')).toEqual([entries[2]])
  expect(filterSkillCatalog(entries, 'review', new Set(['old']))).toEqual([entries[0]])
})

test('shares repository favorites across its sessions but separates scopes, roots and unresolved workspaces', () => {
  const key = skillFavoritesKey('repo', '/project', 'one')
  expect(writeSkillFavorites(key, new Set(['review-code']))).toBe(true)
  expect(readSkillFavorites(skillFavoritesKey('repo', '/project', 'two'))).toEqual(new Set(['review-code']))
  expect(readSkillFavorites(skillFavoritesKey('user', '/project', ''))).toEqual(new Set())
  expect(readSkillFavorites(skillFavoritesKey('repo', '/other', 'one'))).toEqual(new Set())
  expect(skillFavoritesKey('repo', '', 'one')).not.toBe(skillFavoritesKey('repo', '', 'two'))
  expect(writeSkillFavorites(skillFavoritesKey('user', '', ''), new Set(['private']))).toBe(false)
})

test('handles corrupt favorites and browsers denying storage access', () => {
  const key = skillFavoritesKey('user', '/home/test', '')
  window.localStorage.setItem(key, 'bad JSON')
  expect(readSkillFavorites(key)).toEqual(new Set())
  window.localStorage.setItem(key, JSON.stringify(['real', null, { name: 'extra' }, 'real']))
  expect(readSkillFavorites(key)).toEqual(new Set(['real']))
  vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('Blocked') })
  vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('Full') })
  expect(readSkillFavorites(key)).toEqual(new Set())
  expect(writeSkillFavorites(key, new Set(['new']))).toBe(false)
})
