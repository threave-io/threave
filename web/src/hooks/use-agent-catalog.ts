import { useEffect, useState } from 'react'
import { listAgents, type AgentAvailability } from '@/lib/api'

// undefined while loading, null for an older or unreachable catalog.
// An empty array means the server reported no supported agent types.
export function useAgentCatalog(active: boolean) {
  const [agents, setAgents] = useState<AgentAvailability[] | null>()
  useEffect(() => {
    if (!active) {
      setAgents(undefined)
      return
    }
    const controller = new AbortController()
    listAgents(controller.signal).then(
      result => { if (!controller.signal.aborted) setAgents(result) },
      () => { if (!controller.signal.aborted) setAgents(null) },
    )
    return () => controller.abort()
  }, [active])
  return active ? agents : undefined
}
