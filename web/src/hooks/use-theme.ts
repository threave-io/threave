import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

export type ThemePreference = 'system' | 'light' | 'dark' | 'forest'
export type ResolvedTheme = 'light' | 'dark'
export type Palette = 'paper' | 'midnight' | 'forest'
export type DensityPreference = 'compact' | 'comfortable'

const canvas: Record<Palette, string> = { paper: '#fcfbf6', midnight: '#121418', forest: '#101715' }
const darkQuery = '(prefers-color-scheme: dark)'

export function useTheme() {
  // Keep the original light and dark values so upgrades need no storage migration.
  const [preference, setPreference] = useStoredChoice<ThemePreference>('gorchestra.theme', [
    'system', 'light', 'dark', 'forest',
  ])
  const [density, setDensity] = useStoredChoice<DensityPreference>('gorchestra.density', ['compact', 'comfortable'])
  const [systemDark, setSystemDark] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(darkQuery).matches,
  )
  const dark = preference === 'system' ? systemDark : preference !== 'light'
  const resolvedTheme: ResolvedTheme = dark ? 'dark' : 'light'
  const palette: Palette = preference === 'forest' ? 'forest' : dark ? 'midnight' : 'paper'

  useEffect(() => {
    const query = window.matchMedia?.(darkQuery)
    if (!query) return
    const handleChange = () => setSystemDark(query.matches)
    handleChange()
    query.addEventListener('change', handleChange)
    return () => query.removeEventListener('change', handleChange)
  }, [])

  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = resolvedTheme
    root.dataset.palette = palette
    root.dataset.density = density
    root.style.colorScheme = resolvedTheme
    // Hand the pre-paint background back to the stylesheet.
    root.style.removeProperty('background-color')
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (themeColor) themeColor.content = canvas[palette]
  }, [density, palette, resolvedTheme])

  return useMemo(
    () => ({
      preference,
      resolvedTheme,
      palette,
      density,
      setPreference,
      setDensity,
      nextPreference: () => setPreference(nextThemePreference),
    }),
    [preference, resolvedTheme, palette, density, setPreference, setDensity],
  )
}

function useStoredChoice<T extends string>(key: string, choices: readonly T[]) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(key)
      return choices.find(choice => choice === stored) ?? choices[0]
    } catch {
      return choices[0]
    }
  })
  const previous = useRef(value)

  useEffect(() => {
    // Only an actual change should write. Never replace an unreadable setting on mount.
    if (previous.current === value) return
    previous.current = value
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // Keep the preference in memory when storage is unavailable.
    }
  }, [key, value])

  return [value, setValue] as const
}

function nextThemePreference(preference: ThemePreference): ThemePreference {
  if (preference === 'system') return 'light'
  if (preference === 'light') return 'dark'
  if (preference === 'dark') return 'forest'
  return 'system'
}
