import { submitFirstPrompt } from './first-prompt'
import { readPendingSubmissions } from './pending-submissions'

beforeEach(() => {
  vi.stubGlobal('indexedDB', undefined)
  window.localStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

test.each(['not_received','unknown','accepted','rejected'])('explicit recovery after lost acknowledgment checks %s', async state => {
  const fetch = vi.fn()
    .mockRejectedValueOnce(new Error('interrupted'))
    .mockResolvedValueOnce(Response.json({ state }))
    .mockResolvedValueOnce(Response.json({ session_id:'created', status:'running' }))
  vi.stubGlobal('fetch',fetch)
  const send = () => submitFirstPrompt('created','Audit the release','unique')
  await expect(send()).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(await readPendingSubmissions('created')).toMatchObject([{ id:'unique', content:'Audit the release' }])
  await expect(submitFirstPrompt('created','Different text','unique')).rejects.toThrow('pending message')
  const unresolved = state==='unknown' || state==='rejected'
  if (unresolved) await expect(send()).rejects.toThrow()
  else await send()
  expect(fetch.mock.calls[1][0]).toBe('/api/sessions/created/submissions/unique')
  expect(fetch).toHaveBeenCalledTimes(state==='not_received' ? 3 : 2)
  if (state==='not_received') expect(fetch.mock.calls[2][1].body).toBe(fetch.mock.calls[0][1].body)
  expect(await readPendingSubmissions('created')).toHaveLength(unresolved ? 1 : 0)
})

test('a stream acknowledgment can clear local storage before a first-prompt retry', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ state:'accepted' }))
  vi.stubGlobal('fetch',fetch)
  await submitFirstPrompt('created','Review','unique',true)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toBe('/api/sessions/created/submissions/unique')
})
