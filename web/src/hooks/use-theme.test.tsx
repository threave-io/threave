import { act, renderHook } from '@testing-library/react'
import indexPage from '../../index.html?raw'
import { useTheme, type DensityPreference, type Palette } from '@/hooks/use-theme'

const themeKey = 'gorchestra.theme'
const densityKey = 'gorchestra.density'
const root = document.documentElement
const head = new DOMParser().parseFromString(indexPage, 'text/html').head
const bootstrap = head.querySelector('script:not([type]):not([src])')!
const themeColor = head.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!
const canvas = { paper: '#fcfbf6', midnight: '#121418', forest: '#101715' }
const media = Object.assign(new EventTarget(), { matches: false })

beforeEach(() => {
  window.localStorage.clear()
  document.head.append(themeColor)
  media.matches = false
  vi.stubGlobal('matchMedia', (query: string) => {
    expect(query).toBe('(prefers-color-scheme: dark)')
    return media
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  themeColor.remove()
  delete root.dataset.theme
  delete root.dataset.palette
  delete root.dataset.density
  root.removeAttribute('style')
})

function firstPaint() {
  // Run the actual synchronous head script, before React has mounted.
  new Function(bootstrap.textContent)()
  expect(root.style.backgroundColor).not.toBe('')
}

function expectAppearance(palette: Palette, density: DensityPreference) {
  const resolved = palette === 'paper' ? 'light' : 'dark'
  expect(root.dataset).toMatchObject({ theme: resolved, palette, density })
  expect(root.style.colorScheme).toBe(resolved)
  expect(themeColor.content).toBe(canvas[palette])
}

function setSystemDark(matches: boolean) {
  media.matches = matches
  act(() => { media.dispatchEvent(new Event('change')) })
}

test.each([
  [null, false, 'system', 'paper'],
  [null, true, 'system', 'midnight'],
  ['system', true, 'system', 'midnight'],
  ['light', true, 'light', 'paper'],
  ['dark', false, 'dark', 'midnight'],
  ['forest', false, 'forest', 'forest'],
  ['unknown', true, 'system', 'midnight'],
] as const)('initializes %s under system dark=%s consistently before and after mount', (saved, dark, preference, palette) => {
  if (saved) window.localStorage.setItem(themeKey, saved)
  window.localStorage.setItem(densityKey, 'unexpected')
  media.matches = dark
  firstPaint()
  expectAppearance(palette, 'compact')

  const { result } = renderHook(useTheme, { reactStrictMode: true })
  expectAppearance(palette, 'compact')
  expect(root.style.backgroundColor).toBe('')
  expect(result.current).toMatchObject({ preference, palette, density: 'compact', resolvedTheme: root.dataset.theme })
  expect(window.localStorage.getItem(themeKey)).toBe(saved)
  expect(window.localStorage.getItem(densityKey)).toBe('unexpected')
})

test('tracks the OS only for System and never persists an inferred choice', () => {
  const { result, unmount } = renderHook(useTheme)
  expectAppearance('paper', 'compact')
  setSystemDark(true)
  expectAppearance('midnight', 'compact')
  expect(window.localStorage.getItem(themeKey)).toBeNull()
  expect(window.localStorage.getItem(densityKey)).toBeNull()

  act(() => result.current.setPreference('forest'))
  setSystemDark(false)
  expectAppearance('forest', 'compact')
  act(() => result.current.setPreference('system'))
  expectAppearance('paper', 'compact')
  expect(window.localStorage.getItem(themeKey)).toBe('system')
  unmount()
  setSystemDark(true)
  expectAppearance('paper', 'compact')
})

test('switches and restores appearance and density independently of layout and drafts', () => {
  const otherKeys = ['gorchestra.pane-widths.v1', 'gorchestra.rail-content.v1', 'gorchestra.session-composer.example']
  for (const key of otherKeys) window.localStorage.setItem(key, 'keep')
  const { result, unmount } = renderHook(useTheme)
  act(() => result.current.setDensity('comfortable'))
  expect(window.localStorage.getItem(themeKey)).toBeNull()
  for (const palette of ['paper', 'midnight', 'forest'] as const) {
    act(() => result.current.nextPreference())
    expectAppearance(palette, 'comfortable')
  }
  unmount()
  firstPaint()
  expectAppearance('forest', 'comfortable')
  const restored = renderHook(useTheme)
  expect(restored.result.current).toMatchObject({ preference: 'forest', resolvedTheme: 'dark', density: 'comfortable' })
  act(() => restored.result.current.setDensity('compact'))
  expectAppearance('forest', 'compact')
  expect(window.localStorage.getItem(themeKey)).toBe('forest')
  expect(window.localStorage.getItem(densityKey)).toBe('compact')
  for (const key of otherKeys) expect(window.localStorage.getItem(key)).toBe('keep')
})

test('supports in-memory preferences when browser storage access throws', () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError') })
  media.matches = true
  firstPaint()
  expectAppearance('midnight', 'compact')
  const { result } = renderHook(useTheme)
  expectAppearance('midnight', 'compact')
  act(() => {
    result.current.setPreference('light')
    result.current.setDensity('comfortable')
  })
  expectAppearance('paper', 'comfortable')
})
