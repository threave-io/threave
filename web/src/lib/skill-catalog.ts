import type { RepositorySkill } from '@/lib/api'

// Keep the managed bundle intact. Labels and previews are never editor input.
export function skillCatalogEntries(skills: RepositorySkill[]) {
  return skills.map((skill) => {
    const name = skill.name || skill.directory_name
    const words = name.replace(/[-_]+/g, ' ').trim() || name
    const label = words.charAt(0).toUpperCase() + words.slice(1)
    const invocation = !skill.validation_errors.length && skill.name === skill.directory_name
      ? `$${skill.name}`
      : ''
    const line = skill.description.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, ' ')
    const purpose = line.match(/^.+?[.!?](?=\s|$)/u)?.[0] ?? line
    const searchText = [label, name, invocation, skill.path, skill.description].join(' ').toLowerCase()
    return { skill, label, invocation, purpose, searchText }
  })
}

export type SkillCatalogEntry = ReturnType<typeof skillCatalogEntries>[number]

export function filterSkillCatalog(entries: SkillCatalogEntry[], query: string, favorites?: Set<string>) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return entries.filter(({ skill, searchText }) =>
    (!favorites || favorites.has(skill.directory_name)) && terms.every((term) => searchText.includes(term)),
  )
}

// Managed bundle names are unique by directory only within a catalog.
export function skillFavoritesKey(scope: 'repo' | 'user', root: string, sessionID: string) {
  if (!root && (scope === 'user' || !sessionID)) return ''
  return 'threave.skill-favorites.v1.' + JSON.stringify([scope, root, root ? '' : sessionID])
}

export function readSkillFavorites(key: string) {
  if (!key) return new Set<string>()
  try {
    const names: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]')
    if (Array.isArray(names)) return new Set(names.filter((name): name is string => typeof name === 'string'))
  } catch {
    // A blocked storage API or unreadable entry must not hide the catalog.
  }
  return new Set<string>()
}

export function writeSkillFavorites(key: string, favorites: Set<string>) {
  if (!key) return false
  try {
    window.localStorage.setItem(key, JSON.stringify([...favorites]))
    return true
  } catch {
    return false
  }
}
