import { isAgentType, type DelegationOptions } from '@/lib/api'

const storageKey = 'threave:delegation-defaults'

export function loadDelegationDefaults(): DelegationOptions | undefined {
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null') as DelegationOptions | null
    if (!stored || !['auto', 'encouraged', 'disabled'].includes(stored.mode)) return undefined
    const { mode, agent, model, thinking, max_concurrent, prefer_threave } = stored
    if (mode === 'disabled') return { mode }
    return {
      mode,
      agent: typeof agent === 'string' && isAgentType(agent) ? agent : undefined,
      model: typeof model === 'string' ? model : undefined,
      thinking: typeof thinking === 'string' ? thinking : undefined,
      max_concurrent: typeof max_concurrent === 'number' && Number.isInteger(max_concurrent) && max_concurrent >= 1 && max_concurrent <= 8
        ? max_concurrent
        : undefined,
      prefer_threave: typeof prefer_threave === 'boolean' ? prefer_threave : undefined,
    }
  } catch {
    return undefined
  }
}

export function saveDelegationDefaults(value: DelegationOptions | undefined) {
  if (value) window.localStorage.setItem(storageKey, JSON.stringify(value))
  else window.localStorage.removeItem(storageKey)
}
