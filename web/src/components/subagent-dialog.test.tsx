import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Session } from '@/lib/api'
import { reviewSubagents } from '@/lib/subagent-review'
import { SubagentDialog } from './subagent-dialog'

const parent: Session = {
  id: 'root', title: 'Release', agent_type: 'codex', status: 'idle',
  workspace_path: '/atlas', event_count: 0, tool_count: 0, completed_at: null,
  archived_at: null, created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:42:00Z',
  pending_input: false, pending_permission_count: 0, child_count: 0,
  last_event_seq: 17, last_outcome_seq: 12,
}
const branch = { ...parent, id: 'branch', parent_session_id: 'root', child_count: 1 }
const sibling = { ...parent, id: 'sibling', parent_session_id: 'root', last_event_seq: 0, last_outcome_seq: 0 }
const leaf = { ...parent, id: 'leaf', parent_session_id: 'branch', muted: true }
const sessions = [branch, sibling, leaf]

function setup(action: 'archive' | 'read', children = sessions) {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({parent_session_id: 'root', recursive: true, sessions: children})))
  const props = {
    parent, action, offline: false, onClose: vi.fn(),
    onRead: vi.fn(async () => {}), onArchive: vi.fn(async () => {}), onRefresh: vi.fn(async () => true),
  }
  render(<SubagentDialog {...props} />)
  return { ...props, user: userEvent.setup() }
}

afterEach(() => vi.unstubAllGlobals())

test('rejects duplicate, unrelated and self-referential snapshots', () => {
  for (const invalid of [leaf, parent, { ...leaf, id: 'foreign', parent_session_id: 'outside' }]) {
    expect(() => reviewSubagents('root', [...sessions, invalid], true)).toThrow(/scope/)
  }
})

test('skips blocked leaves and their ancestors without excluding independent branches', () => {
  for (const condition of [{ pending_input: true }, { pending_permission_count: 1 },
    { child_count: 1 }, { last_event_seq: undefined }, { status: 'running' as const }]) {
    const rows = reviewSubagents('root', [branch, sibling, { ...leaf, ...condition }], true)
    expect(rows.filter(r => !r.issue).map(r => r.id)).toEqual(['sibling'])
  }
})

test('reads eligible nested outcomes immediately without a dialog', async () => {
  const { onRead, onClose, onArchive } = setup('read')
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onRead.mock.calls).toEqual([['leaf', 12], ['branch', 12]])
  expect(onArchive).not.toHaveBeenCalled()
})

test('an already-read branch closes silently without writes', async () => {
  const { onRead, onClose } = setup('read', [sibling])
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(onRead).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a failed read shows the result and continues through the branch', async () => {
  const { onRead, onClose } = setup('read')
  onRead.mockRejectedValueOnce(new Error('Read failed'))
  expect(await screen.findByText('Read failed')).toBeVisible()
  expect(onRead).toHaveBeenCalledTimes(2)
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByText('1 marked as read · 1 unconfirmed')).toBeVisible()
})

test.each([true, false])('uses direct parent and reviewed sequence, leaf conflict=%s', async conflict => {
  const { user, onArchive, onRefresh } = setup('archive')
  if (conflict) onArchive.mockRejectedValueOnce(new Error('Changed after review'))
  const confirm = await screen.findByRole('button', { name: 'Archive (3)' })
  expect(onArchive).not.toHaveBeenCalled()
  await user.click(confirm)
  await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
  expect(onArchive.mock.calls).toEqual([
    ['branch', 'leaf', 17], ['root', 'sibling', 0], ...(conflict ? [] : [['root', 'branch', 17]]),
  ])
  if (conflict) expect(await screen.findByText('Changed after review')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Archive (3)' })).toBeNull()
})
