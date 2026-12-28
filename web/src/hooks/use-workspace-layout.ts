import { useEffect, useState } from 'react'

type Side = 'left' | 'right'
type Sizes = Record<Side, number>
type Visibility = Record<Side, boolean>
const widthsKey = 'gorchestra.pane-widths.v1'
const visibilityKey = 'gorchestra.pane-visibility.v1'
const defaults: Sizes = { left: 260, right: 282 }
const limits = { left: [224, 560], right: [240, 640] } as const
const readingMinimum = 640

function load(key: string): Record<string, unknown> {
  try {
    return JSON.parse(window.localStorage.getItem(key) || '{}') ?? {}
  } catch {
    return {}
  }
}

function save(key: string, data: Sizes | Visibility) {
  try {
    window.localStorage.setItem(key, JSON.stringify(data))
  } catch {
    // Layout changes still take effect for this tab.
  }
}

function clamp(side: Side, value: number, max: number = limits[side][1]) {
  return Math.min(max, Math.max(limits[side][0], Math.round(value)))
}

function readWidths(): Sizes {
  const saved = load(widthsKey)
  const width = (side: Side) => {
    const value = Number(saved[side])
    return Number.isFinite(value) && value > 0 ? clamp(side, value) : defaults[side]
  }
  return { left: width('left'), right: width('right') }
}

// The viewport can constrain both panes without replacing a user's preferred
// widths. The inspector becomes a temporary drawer before the transcript suffers.
export function fitWorkspace(viewport: number, preferred: Sizes, shown: Visibility, hasInspector: boolean) {
  const desktop = viewport >= 1024
  const sidebar = desktop && shown.left
  const space = viewport - readingMinimum
  const canDock = desktop && space >= limits.right[0] + (sidebar ? limits.left[0] : 0)
  const docked = hasInspector && canDock && shown.right
  const left = sidebar ? Math.min(preferred.left, space - (docked ? limits.right[0] : 0)) : 0
  const right = docked ? Math.min(preferred.right, space - left) : 0
  return {
    desktop, sidebar, docked, canDock,
    left: { value: left, min: limits.left[0], max: Math.min(limits.left[1], space - right) },
    right: { value: right, min: limits.right[0], max: Math.min(limits.right[1], space - left) },
  }
}

export function useWorkspaceLayout(sessionID: string | null) {
  const [widths, setWidths] = useState(readWidths)
  const [shown, setShown] = useState<Visibility>(() => {
    const saved = load(visibilityKey)
    return { left: saved.left !== false, right: saved.right !== false }
  })
  const [viewport, setViewport] = useState(() => window.innerWidth)
  const [drawerSession, setDrawerSession] = useState<string | null>(null)
  const fit = fitWorkspace(viewport, widths, shown, Boolean(sessionID))
  const drawer = !fit.canDock && Boolean(sessionID) && drawerSession === sessionID

  useEffect(() => {
    function update() { setViewport(window.innerWidth) }
    window.addEventListener('resize', update)
    update()
    return () => window.removeEventListener('resize', update)
  }, [])
  useEffect(() => {
    if (fit.canDock || drawerSession !== sessionID) setDrawerSession(null)
  }, [fit.canDock, drawerSession, sessionID])
  useEffect(() => save(widthsKey, widths), [widths])
  useEffect(() => save(visibilityKey, shown), [shown])

  function toggle(side: Side) {
    if (side === 'right' && !fit.canDock) {
      setDrawerSession(drawer ? null : sessionID)
      return
    }
    setShown(previous => ({ ...previous, [side]: !previous[side] }))
  }

  function pane(side: Side) {
    const range = fit[side]
    return {
      ...range,
      side,
      onResize(value = defaults[side]) {
        const next = clamp(side, value, range.max)
        setWidths(previous => previous[side] === next ? previous : { ...previous, [side]: next })
      },
    }
  }
  return {
    ...fit, drawer, toggle, pane,
    inspectorVisible: fit.docked || drawer,
    closeDrawer: () => setDrawerSession(null),
  }
}
