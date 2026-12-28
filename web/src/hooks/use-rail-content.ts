import { useEffect, useState } from 'react'

export type RailContentMode = 'files' | 'conversation-map' | 'signal-field' | 'blocks' | 'blank'

export const railContentStorageKey = 'gorchestra.rail-content.v1'

export function useRailContentPreference() {
  const [mode, setMode] = useState<RailContentMode>(() => storedRailContentMode())

  useEffect(() => {
    try {
      window.localStorage.setItem(railContentStorageKey, mode)
    } catch {
      // Continue using the current panel in memory with storage blocked.
    }
  }, [mode])

  return { mode, setMode }
}

export function isRailContentMode(value: unknown): value is RailContentMode {
  return (
    value === 'files' ||
    value === 'conversation-map' ||
    value === 'signal-field' ||
    value === 'blocks' ||
    value === 'blank'
  )
}

function storedRailContentMode(): RailContentMode {
  if (typeof window === 'undefined') return 'files'
  try {
    const stored = window.localStorage.getItem(railContentStorageKey)
    return isRailContentMode(stored) ? stored : 'files'
  } catch {
    return 'files'
  }
}

export function useDesktopLayout() {
  const [desktop, setDesktop] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1024)
  useEffect(() => {
    function update() {
      setDesktop(window.innerWidth >= 1024)
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return desktop
}
