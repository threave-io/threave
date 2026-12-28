import { act, renderHook, waitFor } from '@testing-library/react'
import { listAgents, type AgentAvailability } from '@/lib/api'
import { useAgentCatalog } from './use-agent-catalog'

vi.mock('@/lib/api', () => ({ listAgents: vi.fn() }))

test('only probes on demand and discards late catalog responses after close', async () => {
  let resolve!: (agents: AgentAvailability[]) => void
  vi.mocked(listAgents)
    .mockImplementationOnce(() => new Promise(done => { resolve = done }))
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('unavailable'))
  const { result, rerender } = renderHook(useAgentCatalog, { initialProps: false })
  expect(listAgents).not.toHaveBeenCalled()
  rerender(true)
  expect(result.current).toBeUndefined()
  const firstSignal = vi.mocked(listAgents).mock.calls[0][0]
  rerender(false)
  expect(firstSignal?.aborted).toBe(true)
  rerender(true)
  await waitFor(() => expect(result.current).toEqual([]))
  await act(async () => resolve([{ type: 'codex', available: true }]))
  expect(result.current).toEqual([])
  rerender(false)
  rerender(true)
  await waitFor(() => expect(result.current).toBeNull())
  expect(listAgents).toHaveBeenCalledTimes(3)
})
