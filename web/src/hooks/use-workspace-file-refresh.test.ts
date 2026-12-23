import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useWorkspaceFileRefresh } from './use-workspace-file-refresh'

class FileEventSource extends EventTarget {
  static current: FileEventSource
  closed = false
  readonly url: string

  constructor(url: string) {
    super()
    this.url = url
    FileEventSource.current = this
  }

  close() { this.closed = true }

  emit(type: 'ready' | 'changed') {
    this.dispatchEvent(new MessageEvent(type, { data: '{}' }))
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('EventSource', FileEventSource)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('continuous watcher events cannot postpone refresh beyond the deadline', () => {
  const { result } = renderHook(() => useWorkspaceFileRefresh('sess A', 'workspace A', true, false))
  const source = FileEventSource.current
  expect(source.url).toBe('/api/sessions/sess%20A/files/stream')

  act(() => {
    for (let elapsed = 0; elapsed < 900; elapsed += 100) {
      source.emit('changed')
      vi.advanceTimersByTime(100)
    }
    source.emit('changed')
  })
  expect(result.current.fileRefreshKey).toBe(0)
  act(() => vi.advanceTimersByTime(100))
  expect(result.current.fileRefreshKey).toBe(1)
  act(() => vi.advanceTimersByTime(150))
  expect(result.current.fileRefreshKey).toBe(1)
})

test('workspace switches drop pending refreshes and reconnect readiness refreshes the new workspace', () => {
  const { result, rerender } = renderHook(
    ({ online, sessionID }) => useWorkspaceFileRefresh(sessionID, sessionID, online, false),
    { initialProps: { online: true, sessionID: 'a' } },
  )
  const oldSource = FileEventSource.current
  act(() => oldSource.emit('changed'))
  rerender({ online: true, sessionID: 'b' })
  const key = result.current.fileRefreshKey
  expect(key).toBeGreaterThan(0)
  expect(oldSource.closed).toBe(true)

  act(() => {
    oldSource.emit('changed')
    vi.advanceTimersByTime(1000)
  })
  expect(result.current.fileRefreshKey).toBe(key)

  const beforeReconnect = FileEventSource.current
  rerender({ online: false, sessionID: 'b' })
  expect(beforeReconnect.closed).toBe(true)
  rerender({ online: true, sessionID: 'b' })
  act(() => {
    FileEventSource.current.emit('ready')
    vi.advanceTimersByTime(150)
  })
  expect(result.current.fileRefreshKey).toBe(key + 1)
})

test('reconciled run completion and visibility changes refresh the selected workspace', () => {
  const { result, rerender } = renderHook(
    (running) => useWorkspaceFileRefresh('a', 'workspace A', true, running),
    { initialProps: true },
  )
  rerender(false)
  act(() => vi.advanceTimersByTime(150))
  expect(result.current.fileRefreshKey).toBe(1)

  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(150)
  })
  expect(result.current.fileRefreshKey).toBe(2)
})
