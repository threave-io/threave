import type { AgentSkillCatalog, RepositorySkill, Session, SkillReference } from '@/lib/api'

export type ManagedSkillScope = 'repo' | 'user'

export function skillTargetKey(session: Session) {
  return JSON.stringify([session.id, session.workspace_path, session.agent_type])
}

export function skillTargetSessions(sessions: Session[]) {
  const counts = new Map<string, number>()
  for (const session of sessions) counts.set(session.id, (counts.get(session.id) ?? 0) + 1)
  return sessions.filter((session) => session.id && !session.archived_at && counts.get(session.id) === 1)
}

export function rootedSkillPath(root: string, skill: RepositorySkill) {
  if (
    !Array.isArray(skill.validation_errors) || skill.validation_errors.length ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.name) || skill.name.length > 64 ||
    skill.name !== skill.directory_name ||
    skill.path !== `.agents/skills/${skill.name}/SKILL.md`
  ) return null

  return rootedPath(root, skill.path)
}

function rootedPath(root: string, relative: string) {
  const base = root.replace(/\/+$/, '')
  if (!root.startsWith('/') || root.includes('\0') || base.slice(1).split('/').some((part) => part === '.' || part === '..')) {
    return null
  }
  return `${base}/${relative}`
}

export function resolveSkillTarget(
  catalog: AgentSkillCatalog,
  scope: ManagedSkillScope,
  root: string,
  skill: RepositorySkill,
  agent: Session['agent_type'],
): { reference: SkillReference; bridge: boolean } {
  const source = rootedSkillPath(root, skill)
  if (!source) throw new Error('The managed skill has no valid source path.')
  if (!Array.isArray(catalog?.skills) || !Array.isArray(catalog.errors)) {
    throw new Error('The agent returned an invalid skills catalog.')
  }
  if (catalog.errors.length) throw new Error('The agent reported errors while discovering skills.')
  const bridgeDir = `.claude/skills/${skill.name}`
  const alias = agent === 'claude' && skill.claude_bridge?.status === 'linked' && skill.claude_bridge.path === bridgeDir
    ? rootedPath(root, `${bridgeDir}/SKILL.md`)
    : null
  const matches = catalog.skills.filter((entry) =>
    entry?.enabled === true && entry.scope === scope && entry.name === skill.name &&
    (entry.path === source || (alias !== null && entry.path === alias)),
  )
  if (matches.length > 1) throw new Error('The agent reported multiple matches for this skill.')
  const match = matches[0]
  if (!match) throw new Error('The agent did not report this skill as enabled at its source.')
  return { reference: { name: match.name, path: match.path }, bridge: match.path === alias }
}
