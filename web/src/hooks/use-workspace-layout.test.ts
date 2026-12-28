import { act, renderHook } from '@testing-library/react'
import { fitWorkspace, useWorkspaceLayout } from './use-workspace-layout'

function resize(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  window.dispatchEvent(new Event('resize'))
}

beforeEach(() => {
  window.localStorage.clear()
  resize(1440)
})
afterEach(() => vi.restoreAllMocks())

test('room for reading takes precedence over preferred pane widths', () => {
  for (const width of [320, 768, 1024, 1103, 1104, 1280, 1440, 1920]) {
    for (const left of [224, 260, 560]) {
      for (const right of [240, 282, 640]) {
        for (const sidebar of [false, true]) {
          const fit = fitWorkspace(width, { left, right }, { left: sidebar, right: true }, true)
          expect(width - fit.left.value - fit.right.value).toBeGreaterThanOrEqual(Math.min(width, 640))
          if (fit.sidebar) expect(fit.left.value).toBeGreaterThanOrEqual(224)
          if (fit.docked) expect(fit.right.value).toBeGreaterThanOrEqual(240)
          expect(fit.docked).toBe(width >= (sidebar ? 1104 : 1024))
        }
      }
    }
  }
})

test('drawer and constrained layout preserve saved widths and visibility', () => {
  const key = 'gorchestra.pane-widths.v1'
  const saved = { left: 348, right: 344 }
  localStorage.setItem(key, JSON.stringify(saved))
  const view = renderHook((id: string) => useWorkspaceLayout(id), { initialProps: 'a' })
  const layout = () => view.result.current
  expect(layout().right.value).toBe(344)
  act(() => resize(1280))
  expect(layout().right.value).toBe(292)
  act(() => resize(1024))
  expect(layout().inspectorVisible).toBe(false)
  act(() => layout().toggle('right'))
  expect(layout().drawer).toBe(true)
  view.rerender('b')
  expect(layout().drawer).toBe(false)
  act(() => resize(1440))
  expect(layout().right.value).toBe(344)
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(saved)
  act(() => layout().toggle('right'))
  act(() => resize(390))
  act(() => layout().toggle('right'))
  expect(layout().drawer).toBe(true)
  act(() => resize(1440))
  expect(layout().inspectorVisible).toBe(false)
  view.unmount()
  const next = renderHook(() => useWorkspaceLayout('a'))
  expect(next.result.current.inspectorVisible).toBe(false)
  act(() => next.result.current.toggle('right'))
  expect(next.result.current.right.value).toBe(344)
})

test('clamps the active splitter independently and works with storage disabled', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
  const view = renderHook(() => useWorkspaceLayout('a'))
  act(() => view.result.current.pane('right').onResize(600))
  expect(view.result.current.right.value).toBe(540)
  expect(view.result.current.left.value).toBe(260)
  act(() => view.result.current.pane('right').onResize())
  expect(view.result.current.right.value).toBe(282)
  act(() => view.result.current.toggle('left'))
  expect(view.result.current.left.value).toBe(0)
})
