type Model = { model: string; display_name: string }

export function modelChoices(models: Model[]) {
  const rows = models.map(({ model, display_name: label }) => {
    const split = label.lastIndexOf('/')
    const group = label.slice(0, split + 1)
    const name = label.slice(split + 1).trim() || label
    const family = name.split(/[ -]/, 1)[0].toLowerCase()
    return { value: model, label, group, name, family }
  })

  // Infer recurring families from the whole catalog, never the filtered results.
  const families = new Set<string>()
  const seen = new Set<string>()
  for (const { group, family } of rows) {
    const key = group + family
    if (seen.has(key)) families.add(key)
    seen.add(key)
  }

  const originals = new Set(rows.map(({ group, name }) => group + name.toLowerCase()))
  const counts = new Map<string, number>()
  const choices = rows.map(({ group, family, name, label, value }) => {
    const provider = group.split('/').at(-2)?.toLowerCase() ?? ''
    const base = group ? name.replace(/[ -]latest(?=:|$)/i, '') : name
    const redundant = provider.startsWith('~') || provider === family || families.has(group + family)
    const rest = base.slice(family.length + 1)
    // Keep standalone names and bare versions such as GPT 5.5 recognizable.
    const shortLabel = group && redundant && /^[a-z]+[ -]/i.test(base) && /^[a-z]/i.test(rest)
      ? rest : base
    const key = group + shortLabel.toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return { value, label, name, shortLabel, key }
  })

  return choices.map(({ value, label, name, shortLabel, key }) => ({
    value,
    label,
    shortLabel: counts.get(key) === 1 && !originals.has(key) ? shortLabel : name,
  }))
}
