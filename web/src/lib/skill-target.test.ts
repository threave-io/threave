import { expect, test } from 'vitest'
import type { AgentSkill, AgentSkillCatalog, RepositorySkill } from '@/lib/api'
import { resolveSkillTarget } from '@/lib/skill-target'

const skill: RepositorySkill = {
  name: 'review', directory_name: 'review', path: '.agents/skills/review/SKILL.md',
  description: 'Review changes.', validation_errors: [], resource_count: 0, editable: true, linked: false,
  claude_bridge: { status: 'linked', path: '.claude/skills/review' },
}
const source: AgentSkill = {
  name: 'review', path: '/work tree/.agents/skills/review/SKILL.md', scope: 'repo',
  description: skill.description, enabled: true,
}
const bridge = { ...source, path: '/work tree/.claude/skills/review/SKILL.md' }
const catalog = (...skills: AgentSkill[]): AgentSkillCatalog => ({ skills, errors: [] })

test('selects only the enabled exact name, scope and rooted source among duplicate names', () => {
  const available = catalog({ ...source, scope: 'user' }, { ...source, path: '/elsewhere/' + skill.path }, source)
  expect(resolveSkillTarget(available, 'repo', '/work tree/', skill, 'codex')).toEqual({
    reference: { name: source.name, path: source.path }, bridge: false,
  })
  for (const entry of [
    { ...source, enabled: false }, { ...source, name: 'other' }, { ...source, scope: 'system' as const },
    { ...source, path: skill.path }, { ...source, path: '/elsewhere/work tree/' + skill.path },
  ]) {
    expect(() => resolveSkillTarget(catalog(entry), 'repo', '/work tree', skill, 'codex')).toThrow('enabled at its source')
  }
})

test('allows only the exact linked Claude alias and rejects duplicate identities', () => {
  expect(resolveSkillTarget(catalog(bridge), 'repo', '/work tree', skill, 'claude')).toEqual({
    reference: { name: bridge.name, path: bridge.path }, bridge: true,
  })
  expect(() => resolveSkillTarget(catalog(bridge), 'repo', '/work tree', skill, 'codex')).toThrow()
  for (const status of ['missing', 'error', 'conflict'] as const) {
    const unlinked = { ...skill, claude_bridge: { ...skill.claude_bridge, status } }
    expect(() => resolveSkillTarget(catalog(bridge), 'repo', '/work tree', unlinked, 'claude')).toThrow()
  }
  expect(() => resolveSkillTarget(catalog(source, bridge), 'repo', '/work tree', skill, 'claude')).toThrow('multiple matches')
  expect(() => resolveSkillTarget(catalog(source, source), 'repo', '/work tree', skill, 'codex')).toThrow('multiple matches')
})

test('rejects discovery errors, malformed metadata and a missing or untrusted root', () => {
  expect(() => resolveSkillTarget({ skills: [source], errors: [{ path: source.path, message: 'denied' }] }, 'repo', '/work tree', skill, 'codex')).toThrow('reported errors')
  expect(() => resolveSkillTarget(catalog(source), 'repo', '/work tree', { ...skill, validation_errors: ['invalid metadata'] }, 'codex')).toThrow('valid source')
  expect(() => resolveSkillTarget(catalog(source), 'repo', '/work tree', { ...skill, path: '../' + skill.path }, 'codex')).toThrow('valid source')
  for (const root of ['', 'work tree', '/parent/../work tree']) {
    expect(() => resolveSkillTarget(catalog(source), 'repo', root, skill, 'codex')).toThrow('valid source')
  }
})
