import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { SessionSchedules } from '@/components/session-schedules'
import { createSchedule, listScheduleOccurrences, listSchedules, runScheduleNow, updateSchedule, type SessionSchedule } from '@/lib/api'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    listSchedules: vi.fn(),
    listScheduleOccurrences: vi.fn(),
    createSchedule: vi.fn(),
    updateSchedule: vi.fn(),
    deleteSchedule: vi.fn(),
    runScheduleNow: vi.fn(),
    cancelScheduleOccurrence: vi.fn(),
  }
})

const session = {
  id: 'sess_1', title: 'Scheduled session', agent_type: 'fake' as const, status: 'idle' as const,
  workspace_path: '/repo', event_count: 0, tool_count: 0, created_at: '2026-09-01T12:00:00Z',
  updated_at: '2026-09-01T12:00:00Z', completed_at: null, archived_at: null,
}

const schedule: SessionSchedule = {
  id: 'sched_1', session_id: 'sess_1', name: 'Morning check', prompt: 'Inspect repository',
  cadence: { kind: 'daily', time: '09:00' }, timezone: 'UTC', enabled: true,
  next_run_at: '2026-09-02T09:00:00Z', pending_count: 0,
  created_at: '2026-09-01T12:00:00Z', updated_at: '2026-09-01T12:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listSchedules).mockResolvedValue([])
  vi.mocked(listScheduleOccurrences).mockResolvedValue([])
  vi.mocked(createSchedule).mockResolvedValue(schedule)
})

test('creates a guided daily schedule', async () => {
  const user = userEvent.setup()
  render(<SessionSchedules session={session} />)
  await screen.findByText('No scheduled tasks')
  await user.click(screen.getByRole('button', { name: 'New schedule' }))
  const delivery = screen.getByRole('combobox', { name: 'Telegram delivery' })
  expect(delivery).toHaveValue('explicit')
  expect(Array.from((delivery as HTMLSelectElement).options, (option) => option.text)).toEqual([
    'Silent', 'Explicit only', 'Final response', 'Full activity',
  ])
  const textareas = screen.getAllByRole('textbox')
  const prompt = textareas.find((element) => element.tagName === 'TEXTAREA')
  expect(prompt).toBeDefined()
  await user.type(prompt!, 'Inspect repository')
  const timezone = screen.getByLabelText('Timezone')
  fireEvent.change(timezone, { target: { value: 'UTC' } })
  await user.click(screen.getByRole('button', { name: 'Save schedule' }))
  await waitFor(() => expect(createSchedule).toHaveBeenCalledWith('sess_1', expect.objectContaining({
    prompt: 'Inspect repository', timezone: 'UTC', cadence: { kind: 'daily', time: '09:00' }, enabled: true,
    telegram_delivery: 'explicit',
  })))
})

test('edits and preserves Telegram delivery when pausing and running a schedule', async () => {
  const user = userEvent.setup()
  let saved: SessionSchedule = { ...schedule, telegram_delivery: 'full' }
  vi.mocked(listSchedules).mockImplementation(async () => [saved])
  vi.mocked(updateSchedule).mockImplementation(async (_sessionID, _scheduleID, input) => {
    saved = { ...saved, ...input }
    return saved
  })
  render(<SessionSchedules session={session} />)

  async function selectAction(name: string) {
    await user.click(screen.getByRole('button', { name: 'Actions for Morning check' }))
    await user.click(screen.getByRole('menuitem', { name }))
  }

  await screen.findByText('Telegram: Full activity')
  await selectAction('Edit')
  const delivery = screen.getByRole('combobox', { name: 'Telegram delivery' })
  expect(delivery).toHaveValue('full')
  await user.selectOptions(delivery, 'final')
  await user.click(screen.getByRole('button', { name: 'Save schedule' }))
  await screen.findByText('Telegram: Final response')
  expect(updateSchedule).toHaveBeenLastCalledWith('sess_1', 'sched_1', expect.objectContaining({ telegram_delivery: 'final' }))

  await selectAction('Pause')
  await screen.findByText('Paused')
  expect(updateSchedule).toHaveBeenLastCalledWith('sess_1', 'sched_1', expect.objectContaining({ enabled: false, telegram_delivery: 'final' }))
  await selectAction('Run now')
  expect(runScheduleNow).toHaveBeenCalledWith('sess_1', 'sched_1')
  expect(updateSchedule).toHaveBeenCalledTimes(2)
  expect(screen.getByText('Telegram: Final response')).toBeVisible()
})

test('embedded list keeps the action and moves help out of the empty state', async () => {
  const user = userEvent.setup()
  render(<SessionSchedules session={session} embedded />)
  const emptyState = await screen.findByText('No scheduled tasks')
  expect(emptyState.parentElement).toHaveClass('w-full')
  expect(screen.queryByRole('heading', { name: 'Scheduled tasks' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Scheduled tasks help' }))
  expect(screen.getByRole('dialog')).toBeVisible()
})
