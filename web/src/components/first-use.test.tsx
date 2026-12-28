import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { FirstUse } from './first-use'

type Props = ComponentProps<typeof FirstUse>

function guide(props: Partial<Props> = {}) {
  return {
    agents: [{ type: 'codex', available: true }] as Props['agents'],
    hasHistory: false,
    onStart: vi.fn(),
    onOpenSkills: vi.fn(),
    onDismiss: vi.fn(),
    ...props,
  }
}

test('explains setup when the server reports no providers', () => {
  render(<FirstUse {...guide({ agents: [] })} />)

  expect(screen.getByRole('status')).toHaveTextContent('No coding agent or Direct model endpoint is available.')
  expect(screen.getByText('Agent setup').closest('details')).toHaveAttribute('open')
  expect(screen.getByText(/install a supported coding CLI/)).toHaveTextContent('OpenAI-compatible endpoint')
  expect(screen.queryByRole('button', { name: 'Review a diff' })).not.toBeInTheDocument()
})

test('shows provider errors as text and treats the fake adapter as a demo', () => {
  const error = 'codex <install> required'
  render(<FirstUse {...guide({ agents: [
    { type: 'fake', available: true },
    { type: 'codex', available: false, error },
    { type: 'direct', available: false },
  ] })} />)

  expect(screen.getByRole('status')).toHaveTextContent('No coding agent or Direct model endpoint is available.')
  expect(screen.getByText(error, { exact: false })).toBeInTheDocument()
  expect(screen.getByText(/Unavailable on the Threave host/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Audit a layout' })).not.toBeInTheDocument()
})

test('offers editable starters for one detected agent while keeping setup errors available', async () => {
  const user = userEvent.setup()
  const props = guide({ agents: [
    { type: 'codex', available: true },
    { type: 'claude', available: false, error: 'Claude CLI is missing' },
  ] })
  render(<FirstUse {...props} />)

  expect(screen.getByRole('status')).toHaveTextContent('Detected on the server: Codex.')
  expect(screen.getByRole('button', { name: 'Review a diff' })).toHaveAccessibleDescription(/choose your workspace and agent, review the permission policy/)
  expect(props.onStart).not.toHaveBeenCalled()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Hide guide' })).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Review a diff' })).toHaveFocus()
  await user.keyboard('{Enter}')
  await user.tab()
  expect(screen.getByRole('button', { name: 'Audit a layout' })).toHaveFocus()
  await user.keyboard(' ')

  expect(props.onStart).toHaveBeenCalledTimes(2)
  expect(props.onStart).toHaveBeenNthCalledWith(1, expect.stringMatching(/^Review the diff.*Leave files unchanged\./))
  expect(props.onStart).toHaveBeenNthCalledWith(2, expect.stringMatching(/^Audit the layout.*Leave files unchanged\./))
  expect(props.onDismiss).not.toHaveBeenCalled()
  await user.click(screen.getByText('Agent setup'))
  expect(screen.getByText('Agent setup').closest('details')).toHaveAttribute('open')
  expect(screen.getByText(/Claude CLI is missing/)).toBeVisible()
})

test('distinguishes a pending availability check from a failed or unsupported check', async () => {
  const user = userEvent.setup()
  const props = guide({ agents: undefined })
  const { rerender } = render(<FirstUse {...props} />)

  expect(screen.getByRole('status')).toHaveTextContent('Checking agent availability…')
  expect(screen.getByRole('button', { name: 'Review a diff' })).toBeDisabled()

  rerender(<FirstUse {...props} agents={null} />)
  expect(screen.getByRole('status')).toHaveTextContent('Couldn’t check agent availability.')
  await user.click(screen.getByRole('button', { name: 'Review a diff' }))
  expect(props.onStart).toHaveBeenCalledTimes(1)
})

test('explains what Direct can use and where inference happens', async () => {
  const user = userEvent.setup()
  render(<FirstUse {...guide({ agents: [{ type: 'direct', available: true }] })} />)

  expect(screen.getByRole('status')).toHaveTextContent('Detected on the server: Direct.')
  expect(screen.getByRole('button', { name: 'Audit a layout' })).toHaveAccessibleDescription(/paste the relevant diff or layout details/)
  await user.click(screen.getByText('Where work runs'))
  expect(screen.getByText(/Threave runs coding CLIs/)).toHaveTextContent('Hosted models receive the context')
  expect(screen.getByText(/Threave runs coding CLIs/)).toHaveTextContent('no file, shell, or delegation tools')
})

test('gives returning users resume guidance, workflow help, and explicit actions', async () => {
  const user = userEvent.setup()
  const props = guide({ hasHistory: true })
  render(<FirstUse {...props} />)

  expect(screen.getByRole('region', { name: 'Pick up where you left off' })).toBeInTheDocument()
  expect(screen.getByText(/read its saved result and send a follow-up/)).toBeVisible()
  expect(screen.getByText('Try a starter task').closest('details')).not.toHaveAttribute('open')
  await user.click(screen.getByText('Delegate, resume, and reuse work'))
  expect(screen.getByText(/the parent’s Work tab/)).toBeVisible()
  expect(screen.getByText(/a server that supports schedules/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Open Skills' }))
  await user.click(screen.getByRole('button', { name: 'Hide guide' }))

  expect(props.onOpenSkills).toHaveBeenCalledTimes(1)
  expect(props.onDismiss).toHaveBeenCalledTimes(1)
  expect(props.onStart).not.toHaveBeenCalled()
})
