import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PromptComposer } from './prompt-composer'
import type { InputRequest } from '@/hooks/use-input-response'
import type { PendingUserInputRequest } from '@/lib/events'

function Composer({ request, onAnswer }: { request: PendingUserInputRequest; onAnswer: InputRequest['onAnswer'] }) {
  return <PromptComposer disabled disabledReason="Running" sessionStatus="running"
    input={{ requests: [request], disabled: false, onAnswer }} onSubmit={vi.fn()} onCancel={vi.fn()} />
}

test('paged answers advance and submit only on explicit actions', async () => {
  const user = userEvent.setup()
  const onAnswer = vi.fn(async () => undefined)

  render(<Composer request={request()} onAnswer={onAnswer} />)

  expect(screen.getByText('Pick a deployment')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: /Moon Launch/i }))

  expect(onAnswer).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByText('Pick a scheduler')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: /Tiny Parade/i }))

  expect(onAnswer).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Submit' }))
  await waitFor(() => {
    expect(onAnswer).toHaveBeenCalledWith('call_test', {
      deployment: { answers: ['Moon Launch'] },
      scheduler: { answers: ['Tiny Parade'] },
    })
  })
})

test('typing spaces in the other-answer input does not advance the question', async () => {
  const user = userEvent.setup()
  const onAnswer = vi.fn(async () => undefined)

  render(<Composer request={requestWithOther()} onAnswer={onAnswer} />)

  const otherInput = screen.getByLabelText('Answer to Pick a deployment')
  await user.click(otherInput)
  await user.keyboard('custom answer with spaces')

  expect(screen.getByText('Pick a deployment')).toBeInTheDocument()
  expect(screen.queryByText('Pick a scheduler')).not.toBeInTheDocument()
  expect(otherInput).toHaveValue('custom answer with spaces')
  expect(onAnswer).not.toHaveBeenCalled()
})

test('long option copy wraps on mobile instead of truncating', () => {
  const onAnswer = vi.fn(async () => undefined)

  render(<Composer request={requestWithLongOption()} onAnswer={onAnswer} />)

  const label = screen.getByText('Conservative (Recommended)')
  const description = screen.getByText(/Do not pass --approve/)

  expect(label).toHaveClass('whitespace-pre-wrap', 'break-words')
  expect(label).not.toHaveClass('truncate')
  expect(description).toHaveClass('whitespace-pre-wrap', 'break-words')
  expect(description).not.toHaveClass('truncate')
})

test('async questions reuse the paged choices and send free text without preselecting', async () => {
  const user = userEvent.setup()
  const onAnswer = vi.fn(async () => undefined)
  const asyncRequest = requestWithOther()
  asyncRequest.delivery = 'async'
  asyncRequest.questions[1].is_other = true
  asyncRequest.questions[1].options = []
  render(<Composer request={asyncRequest} onAnswer={onAnswer} />)
  expect(screen.getByText('Still working')).toBeInTheDocument()
  expect(onAnswer).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: /Moon Launch/i }))
  await user.click(screen.getByRole('button', { name: 'Next' }))
  const input = screen.getByLabelText('Answer to Pick a scheduler')
  await user.type(input, 'Use my custom scheduler')
  await user.click(screen.getByRole('button', { name: 'Submit' }))
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('call_test', {
    deployment: { answers: ['Moon Launch'] }, scheduler: { answers: ['Use my custom scheduler'] },
  })
})

test('replayed sending and uncertain delivery states prevent duplicate answers', () => {
  const pending = { ...request(), delivery: 'async' as const, submitting: true }
  const onAnswer = vi.fn(async () => undefined)
  const view = render(<Composer request={pending} onAnswer={onAnswer} />)
  expect(screen.getByRole('button', { name: /Moon Launch/ })).toBeDisabled()
  expect(screen.getByText('Sending answer…')).toBeVisible()
  view.rerender(<Composer request={{ ...pending, submitting: false, deliveryError: 'Delivery was not confirmed.' }} onAnswer={onAnswer} />)
  expect(screen.getByRole('button', { name: /Moon Launch/ })).toBeDisabled()
  expect(screen.getByRole('alert')).toHaveTextContent('Delivery was not confirmed.')
  expect(screen.queryByText('Sending answer…')).not.toBeInTheDocument()
})

test('failed submission preserves the free-text reply', async () => {
  const user = userEvent.setup()
  const req = { ...requestWithOther(), delivery: 'async' as const }
  req.questions = [req.questions[0]]
  render(<Composer request={req} onAnswer={vi.fn(async () => { throw new Error('Offline') })} />)
  const input = screen.getByLabelText('Answer to Pick a deployment')
  await user.type(input, 'Keep my answer')
  await user.click(screen.getByRole('button', { name: 'Submit' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Offline')
  expect(input).toHaveValue('Keep my answer')
})

test('multiple selections wait for confirmation and can include free text', async () => {
  const user = userEvent.setup()
  const onAnswer = vi.fn(async () => undefined)
  const req = request()
  req.provider = 'claude'
  req.questions = [{ ...req.questions[0], multi_select: true, is_other: true }]
  render(<Composer request={req} onAnswer={onAnswer} />)
  const confirm = screen.getByRole('button', { name: 'Submit' })
  expect(confirm).toBeDisabled()
  const moon = screen.getByRole('checkbox', { name: /Moon Launch/ })
  const jazz = screen.getByRole('checkbox', { name: /Jazz Mode/ })
  await user.click(moon)
  await user.click(jazz)
  expect(moon).toBeChecked()
  expect(jazz).toBeChecked()
  expect(onAnswer).not.toHaveBeenCalled()
  await user.click(moon)
  expect(moon).not.toBeChecked()
  await user.type(screen.getByLabelText('Answer to Pick a deployment'), 'Custom deployment')
  await user.click(confirm)
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('call_test', {
    deployment: { answers: ['Jazz Mode', 'Custom deployment'] },
  })
})

test('mixed questions require confirmation of a multi-select draft', async () => {
  const user = userEvent.setup()
  const onAnswer = vi.fn(async () => undefined)
  const req = request()
  req.questions[0].multi_select = true
  render(<Composer request={req} onAnswer={onAnswer} />)
  await user.click(screen.getByRole('checkbox', { name: /Moon Launch/ }))
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: /Tiny Parade/ }))
  expect(onAnswer).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Previous' }))
  expect(screen.getByText('Pick a deployment')).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: /Moon Launch/ })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'Submit' }))
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('call_test', {
    deployment: { answers: ['Moon Launch'] }, scheduler: { answers: ['Tiny Parade'] },
  })
})

test('failed multi-select submission retains choices for an explicit retry', async () => {
  const user = userEvent.setup()
  const onAnswer = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(undefined)
  const req = request()
  req.questions = [{ ...req.questions[0], multi_select: true }]
  render(<Composer request={req} onAnswer={onAnswer} />)
  await user.click(screen.getByRole('checkbox', { name: /Jazz Mode/ }))
  await user.click(screen.getByRole('button', { name: 'Submit' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Offline')
  expect(screen.getByRole('checkbox', { name: /Jazz Mode/ })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Submit' }))
  expect(onAnswer).toHaveBeenCalledTimes(2)
})

function request(): PendingUserInputRequest {
  return {
    requestID: 'call_test',
    provider: 'codex',
    providerEventType: 'item/tool/requestUserInput',
    threadID: 'thread_test',
    turnID: 'turn_test',
    itemID: 'call_test',
    createdAt: '2026-06-14T12:00:00Z',
    seq: 10,
    questions: [
      {
        id: 'deployment',
        header: 'Test Choice',
        question: 'Pick a deployment',
        is_other: false,
        is_secret: false,
        options: [
          { label: 'Moon Launch', description: 'Lunar release pipeline.' },
          { label: 'Jazz Mode', description: 'Improvisational orchestration flow.' },
        ],
      },
      {
        id: 'scheduler',
        header: 'Test Choice',
        question: 'Pick a scheduler',
        is_other: false,
        is_secret: false,
        options: [
          { label: 'Tiny Parade', description: 'Miniature marching-band scheduler.' },
          { label: 'Night Train', description: 'Late release queue.' },
        ],
      },
    ],
  }
}

function requestWithLongOption(): PendingUserInputRequest {
  return {
    ...request(),
    questions: [
      {
        id: 'trust',
        header: 'Trust',
        question:
          'How should Gorchestra start Pi with respect to project-local Pi resources like .pi/settings.json, extensions, skills, and packages?',
        is_other: false,
        is_secret: false,
        options: [
          {
            label: 'Conservative (Recommended)',
            description:
              'Do not pass --approve; Pi RPC follows saved/global trust settings and asks for long project-local resources.',
          },
        ],
      },
    ],
  }
}

function requestWithOther(): PendingUserInputRequest {
  return {
    ...request(),
    questions: [
      {
        id: 'deployment',
        header: 'Test Choice',
        question: 'Pick a deployment',
        is_other: true,
        is_secret: false,
        options: [{ label: 'Moon Launch', description: 'Lunar release pipeline.' }],
      },
      ...request().questions.slice(1),
    ],
  }
}

test('custom text survives selecting a preset, collapsing and switching sessions', async () => {
  const user = userEvent.setup()
  const drafts: NonNullable<InputRequest['drafts']> = new Map()
  const onAnswer = vi.fn(async () => undefined)
  const onSubmit = vi.fn()
  const req = requestWithOther()
  req.questions = [req.questions[0]]
  const show = (id: string) => <PromptComposer key={id} sessionID={id} disabled disabledReason="Running"
    sessionStatus="running" input={{ requests: [req], disabled: false, drafts, onAnswer }}
    onSubmit={onSubmit} onCancel={vi.fn()} />
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ messages: [] })))
  try {
    const view = render(show('alpha'))
    const field = () => screen.getByPlaceholderText('Or type your own answer…')
    await user.type(field(), 'Custom{Control>}{Shift>}{Enter}{/Shift}{/Control}')
    await user.click(screen.getByRole('button', { name: /Moon Launch/ }))
    await user.click(screen.getByRole('button', { name: 'Use my typed answer' }))
    expect(field()).toHaveValue('Custom')
    await user.click(screen.getByRole('button', { name: /Needs input/ }))
    await user.type(screen.getByLabelText('Prompt'), 'Ordinary draft')
    view.rerender(show('beta'))
    expect(field()).toHaveValue('')
    view.rerender(show('alpha'))
    expect(field()).toHaveValue('Custom')
    await user.click(screen.getByRole('button', { name: /Needs input/ }))
    expect(screen.getByLabelText('Prompt')).toHaveValue('Ordinary draft')
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onAnswer).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    localStorage.clear()
  }
})

test('concurrent requests retain independent drafts and a sent answer stays locked until acknowledged', async () => {
  const user = userEvent.setup()
  const first = requestWithOther()
  first.questions = [first.questions[0]]
  const second = { ...first, requestID:'second', seq:11 }
  const onAnswer = vi.fn(async () => undefined)
  const show = (requests: PendingUserInputRequest[]) => <PromptComposer disabled disabledReason="Running"
    sessionStatus="running" input={{ requests, disabled:false, onAnswer }} onSubmit={vi.fn()} onCancel={vi.fn()} />
  const view = render(show([first,second]))
  await user.type(screen.getByPlaceholderText('Or type your own answer…'), 'First')
  await user.selectOptions(screen.getByLabelText('Pending request'), '11')
  await user.type(screen.getByPlaceholderText('Or type your own answer…'), 'Second')
  await user.dblClick(screen.getByRole('button',{name:'Submit'}))
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('second',{ deployment:{ answers:['Second'] } })
  view.rerender(show([first]))
  expect(screen.getByPlaceholderText('Or type your own answer…')).toHaveValue('First')
})
