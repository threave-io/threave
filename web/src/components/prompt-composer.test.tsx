import { afterEach, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PromptComposer } from '@/components/prompt-composer'
import { subscribeComposerActivity } from '@/lib/composer-activity'
import { clearAPIRequestCachesForTest } from '@/lib/api'

beforeEach(() => clearAPIRequestCachesForTest())

afterEach(() => {
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

test('enter submits the prompt and clears the input', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)

  render(<PromptComposer disabled={false} disabledReason="" onSubmit={onSubmit} />)

  const prompt = screen.getByLabelText('Prompt')
  expect(prompt).toHaveAttribute('rows', '1')

  await user.type(prompt, 'Hello agent{enter}')

  expect(onSubmit).toHaveBeenCalledWith('Hello agent')
  expect(prompt).toHaveValue('')
  await waitFor(() => expect(prompt).toHaveFocus())
})

test('clears the submitted draft before the submit request resolves', async () => {
  let resolveSubmit: () => void = () => undefined
  const onSubmit = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        resolveSubmit = resolve
      }),
  )
  render(<PromptComposer disabled={false} disabledReason="" onSubmit={onSubmit} />)

  const prompt = screen.getByLabelText('Prompt')
  fireEvent.change(prompt, { target: { value: 'A tall submitted draft' } })
  fireEvent.keyDown(prompt, { key: 'Enter' })

  expect(onSubmit).toHaveBeenCalledWith('A tall submitted draft')
  expect(prompt).toHaveValue('')

  await act(async () => resolveSubmit())
})

test('submit errors are reported to the parent instead of rendering under the composer', async () => {
  const user = userEvent.setup()
  const onError = vi.fn()

  render(
    <PromptComposer
      disabled={false}
      disabledReason=""
      onSubmit={async () => {
        throw new Error('HTTP 502')
      }}
      onError={onError}
    />,
  )

  await user.type(screen.getByLabelText('Prompt'), 'Hello agent{enter}')

  await waitFor(() => expect(onError).toHaveBeenCalledWith('HTTP 502'))
  expect(screen.getByLabelText('Prompt')).toHaveValue('Hello agent')
  expect(screen.queryByText('HTTP 502')).not.toBeInTheDocument()
})

test('shift enter inserts a newline without submitting', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)

  render(<PromptComposer disabled={false} disabledReason="" onSubmit={onSubmit} />)

  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, 'Line one')
  await user.keyboard('{Shift>}{Enter}{/Shift}')
  await user.type(prompt, 'Line two')

  expect(onSubmit).not.toHaveBeenCalled()
  expect(prompt).toHaveValue('Line one\nLine two')
})

test('publishes local activity while the user edits a session prompt', async () => {
  const user = userEvent.setup()
  const subscriber = vi.fn()
  const unsubscribe = subscribeComposerActivity(subscriber)
  render(<PromptComposer sessionID="sess_1" disabled={false} disabledReason="" onSubmit={async () => undefined} />)

  await user.type(screen.getByLabelText('Prompt'), 'Hi')

  expect(subscriber).toHaveBeenCalledTimes(2)
  expect(subscriber).toHaveBeenLastCalledWith({ sessionID: 'sess_1', intensity: 0.5 })
  unsubscribe()
})

test('cmd or ctrl shift enter queues the draft on the server', async () => {
  const user = userEvent.setup()
  const queued = [] as ReturnType<typeof queuedMessage>[]
  const fetch = queueFetchMock(queued)
  vi.stubGlobal('fetch', fetch)
  const onSubmit = vi.fn(async (content: string) => {
    const message = queuedMessage(`queue_${queued.length + 1}`, content, queued.length + 1)
    queued.push(message)
    return {
      session_id: 'sess_1',
      status: 'running' as const,
      accepted_as: 'queued' as const,
      queued_message: message,
    }
  })

  render(<PromptComposer sessionID="sess_1" disabled={false} disabledReason="" onSubmit={onSubmit} />)
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))

  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, 'Queued prompt')
  await user.keyboard('{Meta>}{Shift>}{Enter}{/Shift}{/Meta}')

  expect(onSubmit).toHaveBeenCalledWith('Queued prompt', undefined, undefined, true)
  expect(prompt).toHaveValue('')
  expect(await screen.findByText('Queued prompt')).toBeInTheDocument()
  expect(fetch.mock.calls.filter(([url]) => String(url) === '/api/sessions/sess_1/queued-messages')).toHaveLength(1)
  await waitFor(() => expect(prompt).toHaveFocus())
})

test('queue button enqueues up to five server drafts and allows removal', async () => {
  const user = userEvent.setup()
  const queued = [] as ReturnType<typeof queuedMessage>[]
  const fetch = queueFetchMock(queued)
  vi.stubGlobal('fetch', fetch)
  const onSubmit = vi.fn(async (content: string) => {
    queued.push(queuedMessage(`queue_${queued.length + 1}`, content, queued.length + 1))
  })

  render(<PromptComposer sessionID="sess_1" sessionStatus="running" disabled disabledReason="" onSubmit={onSubmit} />)

  const prompt = screen.getByLabelText('Prompt')
  for (let index = 1; index <= 5; index += 1) {
    await user.type(prompt, `Queued ${index}`)
    await user.click(screen.getByRole('button', { name: /queue message/i }))
    await waitFor(() => expect(prompt).toHaveFocus())
  }

  expect(screen.getByRole('button', { name: /5 queued/ })).toHaveAttribute('aria-expanded', 'false')
  await user.click(screen.getByRole('button', { name: /5 queued/ }))
  expect(screen.getAllByRole('button', { name: /remove queued message/i })).toHaveLength(5)
  expect(screen.getByText('Queued 5')).toBeInTheDocument()
  await user.type(prompt, 'One too many')
  expect(screen.getByRole('button', { name: /queue message/i })).toBeDisabled()

  const queueReadsBeforeRemoval = fetch.mock.calls.filter(
    ([url]) => String(url) === '/api/sessions/sess_1/queued-messages',
  ).length
  await user.click(screen.getByRole('button', { name: 'Remove queued message 3' }))

  await waitFor(() => expect(screen.queryByText('Queued 3')).not.toBeInTheDocument())
  expect(screen.getAllByRole('button', { name: /remove queued message/i })).toHaveLength(4)
  expect(fetch.mock.calls.filter(([url]) => String(url) === '/api/sessions/sess_1/queued-messages')).toHaveLength(
    queueReadsBeforeRemoval,
  )
})

test('Direct sends text without offering image attachments', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn<(content: string) => Promise<void>>().mockResolvedValue(undefined)
  render(<PromptComposer agentType="direct" disabled={false} disabledReason="" onSubmit={onSubmit} />)
  expect(screen.queryByRole('button', { name: 'Attach images' })).not.toBeInTheDocument()
  await user.type(screen.getByPlaceholderText('Ask for code or text...'), 'Write a sorting function')
  await user.click(screen.getByRole('button', { name: 'Submit prompt' }))
  expect(onSubmit.mock.calls[0]?.[0]).toBe('Write a sorting function')
})

test('attaches image files with previews, removal, and submit payloads', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  const firstImage = new File(['first'], 'first.png', { type: 'image/png' })
  const secondImage = new File(['second'], 'second.jpg', { type: 'image/jpeg' })

  render(<PromptComposer disabled={false} disabledReason="" onSubmit={onSubmit} />)

  await user.upload(screen.getByLabelText('Image attachments'), firstImage)
  expect(await screen.findByAltText('first.png')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Remove first.png' }))
  expect(screen.queryByAltText('first.png')).not.toBeInTheDocument()

  fireEvent.dragOver(screen.getByTestId('prompt-composer-dropzone'), {
    dataTransfer: { types: ['Files'] },
  })
  fireEvent.drop(screen.getByTestId('prompt-composer-dropzone'), {
    dataTransfer: { types: ['Files'], files: [secondImage] },
  })
  expect(await screen.findByAltText('second.jpg')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Submit prompt' }))

  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith('', undefined, [
      expect.objectContaining({
        name: 'second.jpg',
        media_type: 'image/jpeg',
        size_bytes: secondImage.size,
      }),
    ])
  })
  expect(screen.queryByAltText('second.jpg')).not.toBeInTheDocument()
})

test('pastes image clipboard items into attachments', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  const pastedImage = new File(['pasted'], 'pasted.png', { type: 'image/png' })

  render(<PromptComposer disabled={false} disabledReason="" onSubmit={onSubmit} />)

  fireEvent.paste(screen.getByLabelText('Prompt'), {
    clipboardData: {
      files: [],
      items: [
        {
          kind: 'file',
          type: 'image/png',
          getAsFile: () => pastedImage,
        },
      ],
    },
  })

  expect(await screen.findByAltText('pasted.png')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Submit prompt' }))

  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith('', undefined, [
      expect.objectContaining({
        name: 'pasted.png',
        media_type: 'image/png',
        size_bytes: pastedImage.size,
      }),
    ])
  })
})

test('prompt composer queues enter submissions while running', async () => {
  const user = userEvent.setup()
  const queued = [] as ReturnType<typeof queuedMessage>[]
  vi.stubGlobal('fetch', queueFetchMock(queued))
  const onSubmit = vi.fn(async (content: string) => {
    queued.push(queuedMessage(`queue_${queued.length + 1}`, content, queued.length + 1))
  })
  const onCancel = vi.fn(async () => undefined)

  render(
    <PromptComposer
      disabled
      disabledReason="This session is running."
      sessionID="sess_1"
      sessionStatus="running"
      onSubmit={onSubmit}
      onCancel={onCancel}
    />,
  )

  const prompt = screen.getByLabelText('Prompt')
  expect(prompt).toBeEnabled()
  expect(screen.queryByLabelText('Submit prompt')).not.toBeInTheDocument()

  await user.type(prompt, 'Draft next message{enter}')

  expect(onSubmit).toHaveBeenCalledWith('Draft next message', undefined, undefined, true)
  expect(prompt).toHaveValue('')
  expect(await screen.findByText('Draft next message')).toBeInTheDocument()
  await waitFor(() => expect(prompt).toHaveFocus())

  const cancelButton = screen.getByRole('button', { name: 'Cancel running session' })
  expect(cancelButton).toHaveClass('running-stop-button')

  await user.click(cancelButton)

  expect(onCancel).toHaveBeenCalledOnce()
})

test('queue shortcut reports an error when attachments are present', async () => {
  const user = userEvent.setup()
  const onError = vi.fn()
  const image = new File(['first'], 'first.png', { type: 'image/png' })

  render(<PromptComposer disabled={false} disabledReason="" onSubmit={async () => undefined} onError={onError} />)

  await user.upload(screen.getByLabelText('Image attachments'), image)
  await user.type(screen.getByLabelText('Prompt'), 'Queued prompt')
  await user.keyboard('{Control>}{Shift>}{Enter}{/Shift}{/Control}')

  expect(onError).toHaveBeenCalledWith('Queued messages cannot include image attachments.')
  expect(screen.getByLabelText('Prompt')).toHaveValue('Queued prompt')
})

test('composer exposes one compact provider control containing the mode switch', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(codexOptionsResponse())))
  render(<PromptComposer agentType="codex" disabled={false} disabledReason="" onSubmit={async () => undefined} />)

  const optionsButton = screen.getByRole('button', { name: 'Composer options' })
  expect(optionsButton).toHaveTextContent('Codex')
  expect(screen.queryByRole('button', { name: 'Model' })).not.toBeInTheDocument()
  expect(planSwitch()).toHaveTextContent('Agent')
  openComposerOptions()

  const dialog = screen.getByRole('dialog', { name: 'Composer options' })
  expect(await within(dialog).findByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5.5')
  expect(within(dialog).getByRole('button', { name: 'Reasoning' })).toHaveTextContent('medium')
  expect(within(dialog).getByRole('switch', { name: 'Plan' })).toBeInTheDocument()
  expect(screen.getAllByRole('switch', { name: 'Plan' })).toHaveLength(1)
})

test('codex options remain editable while a run is active', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(codexOptionsResponse())),
  )

  render(
    <PromptComposer
      agentType="codex"
      sessionStatus="running"
      disabled
      disabledReason="This session is running."
      onSubmit={onSubmit}
    />,
  )

  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Model' }))
  await user.click(screen.getByRole('option', { name: /GPT-5 Mini/ }))
  await user.click(screen.getByRole('button', { name: 'Reasoning' }))
  await user.click(screen.getByRole('option', { name: /xhigh/ }))
  await user.click(screen.getByRole('button', { name: 'Fast' }))
  await user.click(planSwitch())

  await user.type(screen.getByLabelText('Prompt'), 'Queued with options{enter}')

  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith(
      'Queued with options',
      {
        codex: {
          model: 'gpt-5-mini',
          reasoning_effort: 'xhigh',
          fast_mode: true,
          planning_mode: true,
          service_tier: 'priority',
        },
      },
      undefined,
      true,
    )
  })
})

test('codex skill browser discovers metadata and submits a structured skill reference', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  const fetchMock = codexSkillFetchMock()
  vi.stubGlobal('fetch', fetchMock)

  render(
    <PromptComposer
      sessionID="sess_1"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={onSubmit}
    />,
  )

  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5.5')
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/skills'))).toBe(false)
  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, 'Use my ')
  await user.click(screen.getByRole('button', { name: 'Add to prompt' }))
  await user.click(screen.getByRole('menuitem', { name: 'Skills' }))
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/skills'))).toBe(true))
  const browser = screen.getByRole('dialog', { name: 'Available skills' })
  expect(within(browser).getByText('Official product guidance')).toBeInTheDocument()
  expect(within(browser).getByText('user')).toBeInTheDocument()

  await user.type(within(browser).getByLabelText('Search skills'), 'openai')
  await user.click(within(browser).getByText('OpenAI Docs'))

  expect(prompt).toHaveValue('Use my $openai-docs ')
  expect(screen.queryByLabelText('Selected skills')).not.toBeInTheDocument()
  expect(screen.getByTestId('inline-skill-chip')).toHaveAttribute('data-skill-name', 'openai-docs')
  expect(screen.getByTestId('inline-skill-chip')).toHaveClass('rounded-md', 'ring-1')
  await user.type(prompt, 'skill to find the official docs{enter}')

  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith(
      'Use my $openai-docs skill to find the official docs',
      {
        codex: {
          model: 'gpt-5.5',
          reasoning_effort: 'medium',
          fast_mode: false,
          planning_mode: false,
          service_tier: undefined,
        },
      },
      undefined,
      false,
      [{ name: 'openai-docs', path: '/skills/user/openai-docs/SKILL.md' }],
    )
  })
})

test('codex skill browser filters by scope and All restores every skill', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', codexSkillFetchMock())

  render(
    <PromptComposer
      sessionID="sess_1"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
    />,
  )

  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Add to prompt' }))
  await user.click(screen.getByRole('menuitem', { name: 'Skills' }))
  const browser = screen.getByRole('dialog', { name: 'Available skills' })

  expect(within(browser).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
  expect(within(browser).getByText('Repository Release')).toBeInTheDocument()
  expect(within(browser).getByText('OpenAI Docs')).toBeInTheDocument()
  expect(within(browser).getByText('Image Gen')).toBeInTheDocument()

  await user.click(within(browser).getByRole('button', { name: 'Repo skills (1)' }))
  expect(within(browser).getByText('Repository Release')).toBeInTheDocument()
  expect(within(browser).queryByText('OpenAI Docs')).not.toBeInTheDocument()
  expect(within(browser).queryByText('Image Gen')).not.toBeInTheDocument()

  await user.click(within(browser).getByRole('button', { name: 'System skills (1)' }))
  expect(within(browser).queryByText('Repository Release')).not.toBeInTheDocument()
  expect(within(browser).getByText('Image Gen')).toBeInTheDocument()

  await user.click(within(browser).getByRole('button', { name: 'All' }))
  expect(within(browser).getByText('Repository Release')).toBeInTheDocument()
  expect(within(browser).getByText('OpenAI Docs')).toBeInTheDocument()
  expect(within(browser).getByText('Image Gen')).toBeInTheDocument()
})

test('dollar typeahead selects a skill and allows a skill-only submission', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  vi.stubGlobal('fetch', codexSkillFetchMock())

  render(
    <PromptComposer
      sessionID="sess_1"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={onSubmit}
    />,
  )

  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toBeEnabled()
  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, '$open')
  expect(await screen.findByRole('option', { name: /OpenAI Docs/ })).toHaveAttribute('aria-selected', 'true')

  await user.keyboard('{Enter}')
  expect(prompt).toHaveValue('$openai-docs ')
  expect(screen.queryByLabelText('Selected skills')).not.toBeInTheDocument()
  expect(screen.getByTestId('inline-skill-chip')).toHaveTextContent('$openai-docs')

  await user.keyboard('{Enter}')
  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith(
      '$openai-docs',
      expect.objectContaining({ codex: expect.objectContaining({ model: 'gpt-5.5' }) }),
      undefined,
      false,
      [{ name: 'openai-docs', path: '/skills/user/openai-docs/SKILL.md' }],
    )
  })
})

test('removing an inline skill slug also removes its structured invocation', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  vi.stubGlobal('fetch', codexSkillFetchMock())

  render(
    <PromptComposer
      sessionID="sess_1"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={onSubmit}
    />,
  )

  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toBeEnabled()
  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, '$open{enter}')
  expect(prompt).toHaveValue('$openai-docs ')

  await user.clear(prompt)
  expect(screen.queryByTestId('inline-skill-chip')).not.toBeInTheDocument()
  await user.type(prompt, 'Continue without a skill{enter}')

  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith('Continue without a skill', expect.any(Object))
  })
  expect(onSubmit.mock.calls[0]).toHaveLength(2)
})

test('an unmatched dollar token remains ordinary prompt text', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  vi.stubGlobal('fetch', codexSkillFetchMock())

  render(
    <PromptComposer
      sessionID="sess_1"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={onSubmit}
    />,
  )

  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toBeEnabled()
  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, '$not-a-skill')
  expect(screen.queryByTestId('inline-skill-chip')).not.toBeInTheDocument()
  await user.keyboard('{Enter}')

  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('$not-a-skill', expect.any(Object)))
})

test('draft messages persist per session', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', queueFetchMock([]))

  const first = render(
    <PromptComposer sessionID="sess_1" disabled={false} disabledReason="" onSubmit={async () => undefined} />,
  )
  await user.type(screen.getByLabelText('Prompt'), 'First draft')
  await waitFor(() => {
    expect(window.localStorage.getItem('gorchestra.session-composer.sess_1')).toContain('First draft')
  })
  first.unmount()

  const second = render(
    <PromptComposer sessionID="sess_2" disabled={false} disabledReason="" onSubmit={async () => undefined} />,
  )
  expect(screen.getByLabelText('Prompt')).toHaveValue('')
  await user.type(screen.getByLabelText('Prompt'), 'Second draft')
  second.unmount()

  render(<PromptComposer sessionID="sess_1" disabled={false} disabledReason="" onSubmit={async () => undefined} />)

  expect(screen.getByLabelText('Prompt')).toHaveValue('First draft')
})

test('reconciles queued messages from queue lifecycle events without refetching', async () => {
  const fetch = queueFetchMock([])
  vi.stubGlobal('fetch', fetch)
  const { rerender } = render(
    <PromptComposer
      sessionID="sess_1"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
    />,
  )

  expect(screen.queryByText('Queued follow-up')).not.toBeInTheDocument()
  rerender(
    <PromptComposer
      sessionID="sess_1"
      disabled={false}
      disabledReason=""
      sessionStatus="idle"
      latestQueueEvent={{
        id: 'evt_9',
        session_id: 'sess_1',
        seq: 9,
        type: 'user.message.queued',
        role: 'user',
        status: 'completed',
        payload: { queue_item_id: 'queue_1', text: 'Queued follow-up', agent_options: {}, skills: [] },
        created_at: '2026-06-12T16:00:00Z',
      }}
      onSubmit={async () => undefined}
    />,
  )

  expect(await screen.findByText('Queued follow-up')).toBeInTheDocument()
  expect(fetch.mock.calls.filter(([url]) => String(url) === '/api/sessions/sess_1/queued-messages')).toHaveLength(1)

  rerender(
    <PromptComposer
      sessionID="sess_1"
      disabled={false}
      disabledReason=""
      sessionStatus="idle"
      latestQueueEvent={{
        id: 'evt_10',
        session_id: 'sess_1',
        seq: 10,
        type: 'user.message.queue.removed',
        role: 'user',
        status: 'completed',
        payload: { queue_item_id: 'queue_1', text: 'Queued follow-up' },
        created_at: '2026-06-12T16:00:01Z',
      }}
      onSubmit={async () => undefined}
    />,
  )

  await waitFor(() => expect(screen.queryByText('Queued follow-up')).not.toBeInTheDocument())
  expect(fetch.mock.calls.filter(([url]) => String(url) === '/api/sessions/sess_1/queued-messages')).toHaveLength(1)
})

test('hydrates all cached queue lifecycle events at mount', async () => {
  vi.stubGlobal('fetch', queueFetchMock([]))

  render(
    <PromptComposer
      sessionID="sess_1"
      disabled={false}
      disabledReason=""
      queueEvents={[
        {
          id: 'evt_9',
          session_id: 'sess_1',
          seq: 9,
          type: 'user.message.queued',
          role: 'user',
          status: 'completed',
          payload: { queue_item_id: 'queue_1', text: 'Cached follow-up' },
          created_at: '2026-06-12T16:00:00Z',
        },
      ]}
      onSubmit={async () => undefined}
    />,
  )

  expect(await screen.findByText('Cached follow-up')).toBeInTheDocument()
})

test('does not auto-submit server queued messages after failed or completed runs', async () => {
  const onSubmit = vi.fn(async () => undefined)
  vi.stubGlobal('fetch', queueFetchMock([queuedMessage('queue_1', 'Queued follow-up')]))
  const terminalBase = {
    id: 'evt_10',
    session_id: 'sess_1',
    role: 'assistant' as const,
    payload: {},
    created_at: '2026-06-12T16:00:00Z',
  }

  const { rerender } = render(
    <PromptComposer
      sessionID="sess_1"
      disabled
      disabledReason="This session is running."
      sessionStatus="running"
      onSubmit={onSubmit}
    />,
  )

  rerender(
    <PromptComposer
      sessionID="sess_1"
      disabled={false}
      disabledReason=""
      sessionStatus="failed"
      latestTerminalEvent={{ ...terminalBase, seq: 10, type: 'agent.run.failed', status: 'failed' }}
      onSubmit={onSubmit}
    />,
  )

  await waitFor(() => expect(onSubmit).not.toHaveBeenCalled())

  rerender(
    <PromptComposer
      sessionID="sess_1"
      disabled
      disabledReason="This session is running."
      sessionStatus="running"
      onSubmit={onSubmit}
    />,
  )

  rerender(
    <PromptComposer
      sessionID="sess_1"
      disabled={false}
      disabledReason=""
      sessionStatus="idle"
      hasPendingUserInput
      latestTerminalEvent={{ ...terminalBase, seq: 11, type: 'agent.run.completed', status: 'completed' }}
      onSubmit={onSubmit}
    />,
  )

  await waitFor(() => expect(onSubmit).not.toHaveBeenCalled())
  expect(await screen.findByText('Queued follow-up')).toBeInTheDocument()
})

test('codex toolbar submits selected options with the prompt', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toBe('/api/agents/codex/options')
      return jsonResponse({
        default_model: 'gpt-5.5',
        models: [
          {
            id: 'gpt-5.5',
            model: 'gpt-5.5',
            display_name: 'GPT-5.5',
            description: 'Default Codex model',
            hidden: false,
            supported_reasoning_efforts: [
              { reasoning_effort: 'medium', description: 'Medium' },
              { reasoning_effort: 'xhigh', description: 'Extra high' },
            ],
            default_reasoning_effort: 'medium',
            service_tiers: [{ id: 'priority', name: 'Fast', description: '1.5x speed' }],
            default_service_tier: '',
            is_default: true,
          },
        ],
        collaboration_modes: [
          { name: 'Plan', mode: 'plan', reasoning_effort: 'medium' },
          { name: 'Default', mode: 'default' },
        ],
      })
    }),
  )

  render(<PromptComposer agentType="codex" disabled={false} disabledReason="" onSubmit={onSubmit} />)

  openComposerOptions()
  expect(screen.getByText('Loading Codex options...')).toBeInTheDocument()
  expect(await screen.findByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5.5')
  expect(screen.getByRole('button', { name: 'Reasoning' })).toHaveTextContent('medium')

  await user.click(screen.getByRole('button', { name: 'Fast' }))
  await user.click(planSwitch())

  expect(planSwitch()).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByLabelText('Prompt').closest('.codex-plan-composer')).toBeInTheDocument()

  await user.type(screen.getByLabelText('Prompt'), 'Hello Codex{enter}')

  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith('Hello Codex', {
      codex: {
        model: 'gpt-5.5',
        reasoning_effort: 'medium',
        fast_mode: true,
        planning_mode: true,
        service_tier: 'priority',
      },
    })
  })
})

test('claude toolbar submits selected options with the prompt', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)

  render(<PromptComposer agentType="claude" disabled={false} disabledReason="" onSubmit={onSubmit} />)

  openComposerOptions()
  await user.click(screen.getByRole('button', { name: 'Model' }))
  await user.click(screen.getByRole('option', { name: 'Opus' }))
  await user.click(screen.getByRole('button', { name: 'Effort' }))
  await user.click(screen.getByRole('option', { name: 'high' }))
  await user.click(planSwitch())

  expect(screen.getByLabelText('Prompt').closest('.codex-plan-composer')).toBeInTheDocument()

  await user.type(screen.getByLabelText('Prompt'), 'Hello Claude{enter}')

  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith('Hello Claude', {
      claude: {
        model: 'opus',
        effort: 'high',
        planning_mode: true,
      },
    })
  })
})

test('pi toolbar submits selected options with the prompt', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(piOptionsResponse())),
  )

  render(<PromptComposer agentType="pi" disabled={false} disabledReason="" onSubmit={onSubmit} />)

  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toHaveTextContent('Claude Sonnet 4.5')
  expect(screen.getByRole('button', { name: 'Thinking' })).toHaveTextContent('medium')

  await user.click(screen.getByRole('button', { name: 'Model' }))
  await user.click(screen.getByRole('option', { name: 'GPT-5.5' }))
  await user.click(screen.getByRole('button', { name: 'Thinking' }))
  await user.click(screen.getByRole('option', { name: 'high' }))

  await user.type(screen.getByLabelText('Prompt'), 'Hello Pi{enter}')

  await waitFor(() => {
    expect(onSubmit).toHaveBeenCalledWith('Hello Pi', {
      pi: {
        model: 'openai/gpt-5.5',
        thinking_level: 'high',
      },
    })
  })
})

test('codex toolbar settings persist per session', async () => {
  const user = userEvent.setup()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(codexOptionsResponse())),
  )

  const first = render(
    <PromptComposer
      sessionID="sess_codex_1"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
    />,
  )
  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5.5')

  await user.click(screen.getByRole('button', { name: 'Model' }))
  await user.click(screen.getByRole('option', { name: /GPT-5 Mini/ }))
  await user.click(screen.getByRole('button', { name: 'Reasoning' }))
  await user.click(screen.getByRole('option', { name: /xhigh/ }))
  await user.click(screen.getByRole('button', { name: 'Fast' }))
  await user.click(planSwitch())

  openComposerOptions()
  expect(screen.getByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5 Mini')
  expect(screen.getByRole('button', { name: 'Reasoning' })).toHaveTextContent('xhigh')
  expect(screen.getByRole('button', { name: 'Fast' })).toHaveAttribute('aria-pressed', 'true')
  expect(planSwitch()).toHaveAttribute('aria-checked', 'true')
  first.unmount()

  const second = render(
    <PromptComposer
      sessionID="sess_codex_2"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
    />,
  )
  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5.5')
  expect(screen.getByRole('button', { name: 'Reasoning' })).toHaveTextContent('medium')
  expect(screen.getByRole('button', { name: 'Fast' })).toHaveAttribute('aria-pressed', 'false')
  expect(planSwitch()).toHaveAttribute('aria-checked', 'false')
  second.unmount()

  render(
    <PromptComposer
      sessionID="sess_codex_1"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
    />,
  )
  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5 Mini')
  expect(screen.getByRole('button', { name: 'Reasoning' })).toHaveTextContent('xhigh')
  expect(screen.getByRole('button', { name: 'Fast' })).toHaveAttribute('aria-pressed', 'true')
  expect(planSwitch()).toHaveAttribute('aria-checked', 'true')
}, 10_000)

test('imports legacy composer settings into the server once and preserves the draft', async () => {
  window.localStorage.setItem('gorchestra.session-composer.sess_codex_import', JSON.stringify({
    draft: 'Keep this draft',
    codexSelection: {
      model: 'gpt-5-mini',
      reasoning_effort: 'xhigh',
      fast_mode: true,
      planning_mode: true,
    },
  }))
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(codexOptionsResponse())))
  const onUpdateRuntimeAgentOptions = vi.fn(async (
    _sessionID: string,
    options: Parameters<NonNullable<Parameters<typeof PromptComposer>[0]['onUpdateRuntimeAgentOptions']>>[1],
  ) => runtimeOptionsUpdateResponse(options, 1))

  render(
    <PromptComposer
      sessionID="sess_codex_import"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
      onUpdateRuntimeAgentOptions={onUpdateRuntimeAgentOptions}
    />,
  )

  await waitFor(() => {
    expect(onUpdateRuntimeAgentOptions).toHaveBeenCalledWith('sess_codex_import', {
      codex: {
        model: 'gpt-5-mini',
        reasoning_effort: 'xhigh',
        fast_mode: true,
        planning_mode: true,
      },
    }, true)
  })
  await waitFor(() => {
    const stored = JSON.parse(window.localStorage.getItem('gorchestra.session-composer.sess_codex_import') ?? '{}')
    expect(stored).toMatchObject({ draft: 'Keep this draft' })
    expect(stored.codexSelection).toBeUndefined()
  })
  expect(screen.getByLabelText('Prompt')).toHaveValue('Keep this draft')
})

test('uses server settings and adopts a newer settings event without writing it back', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(codexOptionsResponse())))
  const onUpdateRuntimeAgentOptions = vi.fn(async (
    _sessionID: string,
    options: Parameters<NonNullable<Parameters<typeof PromptComposer>[0]['onUpdateRuntimeAgentOptions']>>[1],
  ) => runtimeOptionsUpdateResponse(options, 3))
  const initialOptions = {
    codex: {
      model: 'gpt-5.5',
      reasoning_effort: 'medium',
      fast_mode: false,
      planning_mode: false,
    },
  }
  const view = render(
    <PromptComposer
      sessionID="sess_codex_server"
      agentType="codex"
      sessionAgentOptions={initialOptions}
      sessionAgentOptionsSeq={1}
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
      onUpdateRuntimeAgentOptions={onUpdateRuntimeAgentOptions}
    />,
  )

  openComposerOptions()
  expect(await screen.findByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5.5')
  expect(onUpdateRuntimeAgentOptions).not.toHaveBeenCalled()

  view.rerender(
    <PromptComposer
      sessionID="sess_codex_server"
      agentType="codex"
      sessionAgentOptions={{
        codex: {
          model: 'gpt-5-mini',
          reasoning_effort: 'xhigh',
          fast_mode: true,
          planning_mode: true,
        },
      }}
      sessionAgentOptionsSeq={2}
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
      onUpdateRuntimeAgentOptions={onUpdateRuntimeAgentOptions}
    />,
  )

  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Model' })).toHaveTextContent('GPT-5 Mini')
    expect(screen.getByRole('button', { name: 'Reasoning' })).toHaveTextContent('xhigh')
    expect(screen.getByRole('button', { name: 'Fast' })).toHaveAttribute('aria-pressed', 'true')
    expect(planSwitch()).toHaveAttribute('aria-checked', 'true')
  })
  expect(onUpdateRuntimeAgentOptions).not.toHaveBeenCalled()
})

test('persists a composer control change to the session', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(codexOptionsResponse())))
  const onUpdateRuntimeAgentOptions = vi.fn(async (
    _sessionID: string,
    options: Parameters<NonNullable<Parameters<typeof PromptComposer>[0]['onUpdateRuntimeAgentOptions']>>[1],
  ) => runtimeOptionsUpdateResponse(options, 2))

  render(
    <PromptComposer
      sessionID="sess_codex_server"
      agentType="codex"
      sessionAgentOptions={{
        codex: {
          model: 'gpt-5.5',
          reasoning_effort: 'medium',
          fast_mode: false,
          planning_mode: false,
        },
      }}
      sessionAgentOptionsSeq={1}
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
      onUpdateRuntimeAgentOptions={onUpdateRuntimeAgentOptions}
    />,
  )

  openComposerOptions()
  await user.click(await screen.findByRole('button', { name: 'Fast' }))

  await waitFor(() => {
    expect(onUpdateRuntimeAgentOptions).toHaveBeenCalledWith('sess_codex_server', {
      codex: {
        model: 'gpt-5.5',
        reasoning_effort: 'medium',
        fast_mode: true,
        planning_mode: false,
      },
    }, false)
  })
})

test('codex model and reasoning menus are mutually exclusive', async () => {
  const user = userEvent.setup()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(codexOptionsResponse())),
  )

  render(
    <PromptComposer
      sessionID="sess_codex"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
    />,
  )

  openComposerOptions()
  await user.click(await screen.findByRole('button', { name: 'Model' }))
  expect(screen.getByRole('listbox', { name: 'Model' })).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Reasoning' }))

  expect(screen.queryByRole('listbox', { name: 'Model' })).not.toBeInTheDocument()
  expect(screen.getByRole('listbox', { name: 'Reasoning' })).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Model' }))

  expect(screen.getByRole('listbox', { name: 'Model' })).toBeInTheDocument()
  expect(screen.queryByRole('listbox', { name: 'Reasoning' })).not.toBeInTheDocument()
})

test('composer settings menus close when the prompt regains focus', async () => {
  const user = userEvent.setup()
  const onFocus = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(codexOptionsResponse())),
  )

  render(
    <PromptComposer
      sessionID="sess_codex"
      agentType="codex"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
      onFocus={onFocus}
    />,
  )

  openComposerOptions()
  await user.click(await screen.findByRole('button', { name: 'Model' }))
  expect(screen.getByRole('listbox', { name: 'Model' })).toBeInTheDocument()

  await user.click(screen.getByRole('textbox', { name: 'Prompt' }))

  expect(screen.queryByRole('listbox', { name: 'Model' })).not.toBeInTheDocument()
  expect(onFocus).toHaveBeenCalled()
})

test('composer acknowledges focus when the browser regains focus', () => {
  const onFocus = vi.fn()
  render(
    <PromptComposer
      sessionID="sess_focus"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
      onFocus={onFocus}
    />,
  )

  act(() => screen.getByRole('textbox', { name: 'Prompt' }).focus())
  onFocus.mockClear()
  fireEvent.focus(window)

  expect(onFocus).toHaveBeenCalledTimes(1)
})

test('composer focus requests focus the prompt on desktop-style input devices', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))

  render(
    <PromptComposer
      sessionID="sess_desktop_focus"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
      focusRequest={1}
    />,
  )

  expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveFocus()
})

test('composer focus requests do not open the keyboard on touch input devices', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))

  render(
    <PromptComposer
      sessionID="sess_touch_focus"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
      focusRequest={1}
    />,
  )

  const prompt = screen.getByRole('textbox', { name: 'Prompt' })
  expect(prompt).not.toHaveFocus()

  await user.click(prompt)
  expect(prompt).toHaveFocus()
})

test('pi thinking menu closes when the prompt regains focus', async () => {
  const user = userEvent.setup()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(piOptionsResponse())),
  )

  render(
    <PromptComposer
      sessionID="sess_pi"
      agentType="pi"
      disabled={false}
      disabledReason=""
      onSubmit={async () => undefined}
    />,
  )

  openComposerOptions()
  await screen.findByRole('button', { name: 'Thinking' })
  await user.click(screen.getByRole('button', { name: 'Thinking' }))
  expect(screen.getByRole('listbox', { name: 'Thinking' })).toBeInTheDocument()

  await user.click(screen.getByRole('textbox', { name: 'Prompt' }))

  expect(screen.queryByRole('listbox', { name: 'Thinking' })).not.toBeInTheDocument()
})

function codexOptionsResponse() {
  return {
    default_model: 'gpt-5.5',
    models: [
      {
        id: 'gpt-5.5',
        model: 'gpt-5.5',
        display_name: 'GPT-5.5',
        description: 'Default Codex model',
        hidden: false,
        supported_reasoning_efforts: [
          { reasoning_effort: 'medium', description: 'Medium' },
          { reasoning_effort: 'xhigh', description: 'Extra high' },
        ],
        default_reasoning_effort: 'medium',
        service_tiers: [{ id: 'priority', name: 'Fast', description: '1.5x speed' }],
        default_service_tier: '',
        is_default: true,
      },
      {
        id: 'gpt-5-mini',
        model: 'gpt-5-mini',
        display_name: 'GPT-5 Mini',
        description: 'Small Codex model',
        hidden: false,
        supported_reasoning_efforts: [
          { reasoning_effort: 'medium', description: 'Medium' },
          { reasoning_effort: 'xhigh', description: 'Extra high' },
        ],
        default_reasoning_effort: 'medium',
        service_tiers: [{ id: 'priority', name: 'Fast', description: '1.5x speed' }],
        default_service_tier: '',
        is_default: false,
      },
    ],
    collaboration_modes: [
      { name: 'Plan', mode: 'plan', reasoning_effort: 'medium' },
      { name: 'Default', mode: 'default' },
    ],
  }
}

function piOptionsResponse() {
  return {
    default_model: 'anthropic/claude-sonnet-4-5',
    models: [
      {
        id: 'anthropic/claude-sonnet-4-5',
        model: 'anthropic/claude-sonnet-4-5',
        display_name: 'Claude Sonnet 4.5',
        description: 'Default Pi model',
        hidden: false,
        supported_reasoning_efforts: [
          { reasoning_effort: 'medium', description: 'Medium' },
          { reasoning_effort: 'high', description: 'High' },
        ],
        default_reasoning_effort: 'medium',
        service_tiers: [],
        default_service_tier: '',
        is_default: true,
      },
      {
        id: 'openai/gpt-5.5',
        model: 'openai/gpt-5.5',
        display_name: 'GPT-5.5',
        description: 'OpenAI model',
        hidden: false,
        supported_reasoning_efforts: [
          { reasoning_effort: 'medium', description: 'Medium' },
          { reasoning_effort: 'high', description: 'High' },
        ],
        default_reasoning_effort: 'medium',
        service_tiers: [],
        default_service_tier: '',
        is_default: false,
      },
    ],
    collaboration_modes: [],
  }
}

function runtimeOptionsUpdateResponse(
  options: Parameters<NonNullable<Parameters<typeof PromptComposer>[0]['onUpdateRuntimeAgentOptions']>>[1],
  sequence: number,
) {
  return {
    applied: true,
    session: {
      id: 'sess_codex_server',
      title: 'Codex',
      agent_type: 'codex' as const,
      status: 'idle' as const,
      workspace_path: '/repo',
      agent_options: options,
      event_count: sequence,
      last_event_seq: sequence,
      tool_count: 0,
      created_at: '2026-06-12T16:00:00Z',
      updated_at: '2026-06-12T16:01:00Z',
      completed_at: null,
      archived_at: null,
    },
  }
}

function codexSkillFetchMock() {
  return vi.fn(async (url: RequestInfo | URL) => {
    const path = String(url)
    if (path === '/api/agents/codex/options') {
      return jsonResponse(codexOptionsResponse())
    }
    if (path === '/api/sessions/sess_1/skills') {
      return jsonResponse({
        skills: [
          {
            name: 'openai-docs',
            description: 'Use official OpenAI documentation.',
            display_name: 'OpenAI Docs',
            short_description: 'Official product guidance',
            brand_color: '#10A37F',
            path: '/skills/user/openai-docs/SKILL.md',
            scope: 'user',
            enabled: true,
          },
          {
            name: 'repo-release',
            description: 'Prepare a repository release.',
            display_name: 'Repository Release',
            short_description: 'Release this repository',
            path: '/repo/.agents/skills/repo-release/SKILL.md',
            scope: 'repo',
            enabled: true,
          },
          {
            name: 'imagegen',
            description: 'Generate or edit images.',
            display_name: 'Image Gen',
            short_description: 'Create visual assets',
            path: '/skills/system/imagegen/SKILL.md',
            scope: 'system',
            enabled: true,
          },
        ],
        errors: [],
      })
    }
    if (path === '/api/sessions/sess_1/queued-messages') {
      return jsonResponse({ messages: [] })
    }
    throw new Error(`unexpected URL ${path}`)
  })
}

function queuedMessage(id: string, content: string, seq = 1) {
  return {
    id,
    session_id: 'sess_1',
    seq,
    content,
    agent_options: {},
    created_at: '2026-06-12T16:00:00Z',
  }
}

function openComposerOptions() {
  const trigger = screen.getByRole('button', { name: 'Composer options' })
  if (trigger.getAttribute('aria-expanded') === 'false') fireEvent.click(trigger)
}

function planSwitch() {
  openComposerOptions()
  return screen.getAllByRole('switch', { name: 'Plan' })[0]
}

function queueFetchMock(queued: ReturnType<typeof queuedMessage>[]) {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url)
    if (path === '/api/sessions/sess_1/queued-messages') {
      return jsonResponse({ messages: queued })
    }
    if (path.startsWith('/api/sessions/sess_1/queued-messages/') && init?.method === 'DELETE') {
      const id = decodeURIComponent(path.slice('/api/sessions/sess_1/queued-messages/'.length))
      const index = queued.findIndex((message) => message.id === id)
      const removed = index >= 0 ? queued.splice(index, 1)[0] : queuedMessage(id, '')
      return jsonResponse(removed)
    }
    throw new Error(`unexpected URL ${path}`)
  })
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('Claude skills support discovery, refresh, inline selection and structured submission', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  const skill = { name: 'review', description: 'Review this repository', path: '/repo/.claude/skills/review/SKILL.md', scope: 'repo', enabled: true }
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    const path = String(url)
    if (path.startsWith('/api/sessions/sess_1/skills')) return jsonResponse({ skills: [skill], errors: [] })
    if (path.endsWith('/queued-messages')) return jsonResponse({ messages: [] })
    throw new Error(`unexpected URL ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<PromptComposer sessionID="sess_1" agentType="claude" disabled={false} disabledReason="" onSubmit={onSubmit} />)
  await user.click(screen.getByRole('button', { name: 'Add to prompt' }))
  await user.click(screen.getByRole('menuitem', { name: 'Skills' }))
  const browser = await screen.findByRole('dialog', { name: 'Available skills' })
  expect(await within(browser).findByText('Review this repository')).toBeInTheDocument()
  await user.click(within(browser).getByRole('button', { name: /Refresh/ }))
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/skills?refresh=true'))).toBe(true))
  await user.click(within(browser).getByText('review'))
  expect(screen.getByLabelText('Prompt')).toHaveValue('$review ')
  await user.type(screen.getByLabelText('Prompt'), 'check this{enter}')
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('$review check this', expect.objectContaining({ claude: expect.any(Object) }), undefined, false, [{ name: skill.name, path: skill.path }]))
})

test('Claude saves a model selected from Default and retains it across runs and remounts', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ messages: [] })))
  const onSubmit = vi.fn(async () => undefined)
  const onUpdate = vi.fn(async (
    _sessionID: string,
    options: Parameters<NonNullable<Parameters<typeof PromptComposer>[0]['onUpdateRuntimeAgentOptions']>>[1],
  ) => runtimeOptionsUpdateResponse(options, 2))
  const props = {
    sessionID: 'sess_claude_persist', agentType: 'claude' as const,
    disabled: false, disabledReason: '', onSubmit, onUpdateRuntimeAgentOptions: onUpdate,
  }
  const view = render(<PromptComposer {...props} sessionAgentOptions={{ claude: { effort: 'medium', planning_mode: false } }} sessionAgentOptionsSeq={1} />)
  openComposerOptions()
  await user.click(screen.getByRole('button', { name: 'Model' }))
  await user.click(screen.getByRole('option', { name: 'Opus' }))
  const saved = { claude: { model: 'opus', effort: 'medium', planning_mode: false } }
  await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(props.sessionID, saved, false))
  await user.type(screen.getByLabelText('Prompt'), 'First run{enter}')
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('First run', saved))
  view.rerender(<PromptComposer {...props} sessionAgentOptions={saved} sessionAgentOptionsSeq={3} sessionStatus="running" />)
  view.rerender(<PromptComposer {...props} sessionAgentOptions={saved} sessionAgentOptionsSeq={4} sessionStatus="idle" />)
  openComposerOptions()
  expect(screen.getByRole('button', { name: 'Model' })).toHaveTextContent('Opus')
  await user.type(screen.getByLabelText('Prompt'), 'Second run{enter}')
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('Second run', saved))
  view.unmount()
  render(<PromptComposer {...props} sessionAgentOptions={saved} sessionAgentOptionsSeq={4} />)
  openComposerOptions()
  expect(screen.getByRole('button', { name: 'Model' })).toHaveTextContent('Opus')
  expect(onUpdate).toHaveBeenCalledTimes(1)
})

test('Claude can return to Default and then save another model when the server omits empty defaults', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ messages: [] })))
  let seq = 1
  const onUpdate = vi.fn(async (
    _sessionID: string,
    options: Parameters<NonNullable<Parameters<typeof PromptComposer>[0]['onUpdateRuntimeAgentOptions']>>[1],
  ) => runtimeOptionsUpdateResponse({ claude: {
    ...(options.claude?.model ? { model: options.claude.model } : {}),
    effort: options.claude?.effort, planning_mode: options.claude?.planning_mode ?? false,
  } }, ++seq))
  render(<PromptComposer sessionID="sess_claude_defaults" agentType="claude" sessionAgentOptions={{ claude: { model: 'opus', planning_mode: false } }} sessionAgentOptionsSeq={1} disabled={false} disabledReason="" onSubmit={async () => undefined} onUpdateRuntimeAgentOptions={onUpdate} />)
  openComposerOptions()
  await user.click(screen.getByRole('button', { name: 'Model' }))
  await user.click(screen.getByRole('option', { name: 'Default' }))
  await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('sess_claude_defaults', { claude: { model: '', effort: 'medium', planning_mode: false } }, false))
  await user.click(screen.getByRole('button', { name: 'Model' }))
  await user.click(screen.getByRole('option', { name: 'Sonnet' }))
  await waitFor(() => expect(onUpdate).toHaveBeenLastCalledWith('sess_claude_defaults', { claude: { model: 'sonnet', effort: 'medium', planning_mode: false } }, false))
  expect(screen.getByRole('button', { name: 'Model' })).toHaveTextContent('Sonnet')
  expect(onUpdate).toHaveBeenCalledTimes(2)
})

test.each(['idle', 'running'] as const)('sends /telegram directly while %s', async (sessionStatus) => {
  const onSubmit = vi.fn()
  const fetch = vi.fn(async (url: string) => Response.json(url.endsWith('/telegram/send') ? { sent: true } : { messages: [] }))
  vi.stubGlobal('fetch', fetch)
  render(<PromptComposer sessionID="sess_1" sessionStatus={sessionStatus} disabled={sessionStatus === 'running'} disabledReason="" onCancel={vi.fn()} onSubmit={onSubmit} />)
  const prompt = screen.getByLabelText('Prompt')
  fireEvent.change(prompt, { target: { value: '/telegram First line\nsecond line' } })
  expect(screen.getByRole('button', { name: 'Send to Telegram' })).toBeEnabled()
  if (sessionStatus === 'running') expect(screen.getByRole('button', { name: /Queue message/ })).toBeDisabled()
  fireEvent.keyDown(prompt, { key: 'Enter' })
  expect(await screen.findByText('Sent to Telegram')).toBeVisible()
  expect(fetch).toHaveBeenCalledWith('/api/sessions/sess_1/telegram/send', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ text: 'First line\nsecond line' }),
  }))
  expect(onSubmit).not.toHaveBeenCalled()
  expect(prompt).toHaveValue('')
})

test('keeps a failed Telegram draft and never sends it to the agent', async () => {
  const onSubmit = vi.fn()
  const onError = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/telegram/send')
    ? Response.json({ error: 'Connect Telegram first' }, { status: 409 })
    : Response.json({ messages: [] })))
  render(<PromptComposer sessionID="sess_1" disabled={false} disabledReason="" onSubmit={onSubmit} onError={onError} />)
  const prompt = screen.getByLabelText('Prompt')
  fireEvent.change(prompt, { target: { value: '/telegram hello' } })
  fireEvent.keyDown(prompt, { key: 'Enter' })
  await waitFor(() => expect(onError).toHaveBeenCalledWith('Connect Telegram first'))
  expect(prompt).toHaveValue('/telegram hello')
  expect(onSubmit).not.toHaveBeenCalled()
})

test('sends an image-only Telegram message without running an agent', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  const fetch = vi.fn(async (url: string) => Response.json(url.endsWith('/telegram/send') ? { sent: true } : { messages: [] }))
  vi.stubGlobal('fetch', fetch)
  render(<PromptComposer sessionID="sess_1" disabled={false} disabledReason="" onSubmit={onSubmit} />)
  await user.upload(screen.getByLabelText('Image attachments'), new File(['photo'], 'sample.png', { type: 'image/png' }))
  await screen.findByAltText('sample.png')
  fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: '/telegram' } })
  await user.click(screen.getByRole('button', { name: 'Send to Telegram' }))
  expect(await screen.findByText('Sent to Telegram')).toBeVisible()
  expect(fetch).toHaveBeenCalledWith('/api/sessions/sess_1/telegram/send', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ text: '', image: btoa('photo') }),
  }))
  expect(onSubmit).not.toHaveBeenCalled()
  expect(screen.queryByAltText('sample.png')).toBeNull()
})

test('model search groups provider paths and selects the original model without submitting', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn(async () => undefined)
  const options = {
    collaboration_modes: [],
    models: [
      { model: 'direct/flash', display_name: 'Direct/Flash' },
      { model: 'openrouter/google/flash-2', display_name: 'OpenRouter/Google/Flash' },
      { model: 'openrouter/google/pro-3', display_name: 'OpenRouter/Google/Pro' },
      { model: 'openrouter/~google/gemini-neon-latest', display_name: 'OpenRouter/~google/gemini Neon Latest' },
    ],
  }
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(options)))
  render(<PromptComposer sessionID="sess_search" agentType="opencode" disabled={false} disabledReason="" onSubmit={onSubmit} />)
  openComposerOptions()
  const button = screen.getByRole('button', { name: 'Model' })
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
  const search = screen.getByRole('combobox', { name: /Search models/ })
  expect(within(screen.getByRole('group', { name: 'OpenRouter/Google' })).getAllByRole('option')).toHaveLength(2)
  await user.type(search, 'unknown{enter}')
  expect(screen.getByText('No matches found')).toBeInTheDocument()
  await user.clear(search)
  await user.type(search, 'GOOGLE flash-2')
  expect(screen.getAllByRole('option')).toHaveLength(1)
  await user.keyboard('{Enter}')
  expect(button).toHaveTextContent(/^Flash$/)
  expect(button).toHaveAttribute('title', 'openrouter/google/flash-2')
  expect(onSubmit).not.toHaveBeenCalled()
  await user.click(button)
  expect(screen.getAllByRole('option')).toHaveLength(4)
  await user.keyboard('{ArrowDown}{Enter}')
  expect(button).toHaveTextContent(/^Pro$/)
  await user.click(button)
  await user.type(screen.getByRole('combobox', { name: /Search models/ }), 'gemini neon')
  await user.click(screen.getByRole('option', { name: 'Neon' }))
  expect(button).toHaveTextContent(/^Neon$/)
  expect(button).toHaveAttribute('title', 'openrouter/~google/gemini-neon-latest')
})

test('the plus menu opens the image chooser and pastes at the draft selection', async () => {
  const user = userEvent.setup()
  vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('new')
  vi.spyOn(navigator.clipboard, 'read').mockResolvedValue([])
  render(<PromptComposer disabled={false} disabledReason="" onSubmit={vi.fn()} />)
  const prompt = screen.getByLabelText<HTMLTextAreaElement>('Prompt')
  await user.type(prompt, 'keep old text')
  prompt.setSelectionRange(5, 8)
  fireEvent.select(prompt)

  const plus = screen.getByRole('button', { name: 'Add to prompt' })
  const choose = vi.spyOn(screen.getByLabelText('Image attachments'), 'click')
  await user.click(plus)
  await user.click(screen.getByRole('menuitem', { name: 'Attach images' }))
  expect(choose).toHaveBeenCalledTimes(1)
  await user.click(plus)
  await user.click(screen.getByRole('menuitem', { name: 'Paste from clipboard' }))
  await waitFor(() => expect(prompt).toHaveValue('keep new text'))
})

test('/skills opens discovery without submitting the slash command', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ messages: [], skills: [] })))
  render(<PromptComposer sessionID="slash" agentType="claude" disabled={false} disabledReason="" onSubmit={onSubmit} />)
  const input = screen.getByLabelText('Prompt')
  await user.type(input, '/')
  expect(screen.getByRole('button', { name: /Browse skills/ })).toBeVisible()
  await user.type(input, 'skills{enter}')
  expect(screen.getByRole('dialog', { name: 'Available skills' })).toBeVisible()
  expect(input).toHaveValue('')
  expect(onSubmit).not.toHaveBeenCalled()
})

test.each(['submit', 'queue'] as const)('same-tick %s and shortcuts send a draft once', async (action) => {
  let finish!: () => void
  const onSubmit = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
  render(<PromptComposer sessionStatus={action === 'queue' ? 'running' : 'idle'} disabled={action === 'queue'} disabledReason="" onSubmit={onSubmit} />)
  const input = screen.getByLabelText('Prompt')
  fireEvent.change(input, { target: { value: 'Only once' } })
  const button = screen.getByRole('button', { name: action === 'queue' ? /Queue message/ : 'Submit prompt' })
  act(() => {
    button.click()
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true, shiftKey: true })
    fireEvent.keyDown(input, { key: 'Enter' })
  })
  expect(onSubmit).toHaveBeenCalledTimes(1)
  await act(async () => finish())
})

test('IME Enter keeps the draft until composition has finished', () => {
  const onSubmit = vi.fn()
  render(<PromptComposer disabled={false} disabledReason="" onSubmit={onSubmit} />)
  const input = screen.getByLabelText('Prompt')
  fireEvent.change(input, { target: { value: '日本語' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
  expect(input).toHaveValue('日本語')
  expect(onSubmit).not.toHaveBeenCalled()
})

test('catalog insertion targets one draft, preserves text and refuses conflicting paths', async () => {
  const onSubmit = vi.fn(async () => undefined)
  const onPromptInserted = vi.fn()
  const props = { sessionID: 'target', disabled: false, disabledReason: '', onSubmit, onPromptInserted }
  const insertion = { sessionID: 'target', prompt: '', skill: { name: 'review', path: '/repo/review/SKILL.md' } }
  const { rerender } = render(<PromptComposer {...props} />)
  const prompt = screen.getByLabelText('Prompt')
  fireEvent.change(prompt, { target: { value: 'Check this' } })
  rerender(<PromptComposer {...props} promptInsertion={{ ...insertion, sessionID: 'other' }} />)
  expect(onPromptInserted).not.toHaveBeenCalled()
  rerender(<PromptComposer {...props} promptInsertion={insertion} />)
  expect(prompt).toHaveValue('Check this $review ')
  rerender(<PromptComposer {...props} promptInsertion={{ ...insertion }} />)
  expect(prompt).toHaveValue('Check this $review ')
  const conflict = { ...insertion, skill: { name: 'review', path: '/user/review/SKILL.md' } }
  rerender(<PromptComposer {...props} promptInsertion={conflict} />)
  expect(onPromptInserted).toHaveBeenLastCalledWith(conflict, expect.stringContaining('another path'))
  expect(prompt).toHaveValue('Check this $review ')
  expect(onSubmit).not.toHaveBeenCalled()
})

test('slash suggestions prepare context commands and require explicit submission', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ messages: [], skills: [] })))
  render(<PromptComposer sessionID="commands" agentType="claude" hasProviderSession disabled={false} disabledReason="" onSubmit={onSubmit} />)
  const input = screen.getByLabelText('Prompt')
  await user.type(input, '/c')
  expect(screen.queryByRole('button', { name: /Browse skills/ })).toBeNull()
  await user.click(screen.getByRole('button', { name: /\/clear/ }))
  await waitFor(() => expect(input).toHaveFocus())
  expect(input).toHaveValue('/clear')
  expect(onSubmit).not.toHaveBeenCalled()
  await user.keyboard('{Enter}')
  expect(onSubmit.mock.calls.map(([text]) => text)).toEqual(['/clear'])
  await user.type(input, '/co{ArrowDown}')
  expect(screen.getByRole('button', { name: /\/compact/ })).toHaveFocus()
  await user.keyboard('{Enter}')
  await waitFor(() => expect(input).toHaveFocus())
  expect(input).toHaveValue('/compact')
  expect(onSubmit).toHaveBeenCalledTimes(1)
  await user.keyboard('{Enter}')
  expect(onSubmit.mock.calls.map(([text]) => text)).toEqual(['/clear', '/compact'])
})

test('running context commands queue instead of steering', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ messages: [] })))
  render(<PromptComposer sessionID="queue-context" agentType="claude" sessionStatus="running" steeringRunID="run" disabled disabledReason="Running" onSubmit={onSubmit} />)
  await user.type(screen.getByLabelText('Prompt'), '/compact')
  expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull()
  await user.keyboard('{Enter}')
  expect(onSubmit).toHaveBeenCalledTimes(1)
  expect(onSubmit.mock.calls[0][0]).toBe('/compact')
  expect(onSubmit.mock.calls[0][3]).toBe(true)
})

test.each(['opencode','claude'] as const)('only offers supported context actions in a fresh %s session', async agentType => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ messages: [], models: [], collaboration_modes: [] })))
  render(<PromptComposer sessionID="fresh" agentType={agentType} disabled={false} disabledReason="" onSubmit={vi.fn()} />)
  const input = screen.getByLabelText('Prompt')
  await user.type(input, '/')
  expect(screen.getByRole('button', { name: /\/clear/ })).toBeVisible()
  expect(screen.queryByRole('button', { name: /\/compact/ })).toBeNull()
  await user.keyboard('{ArrowUp}{Escape}')
  expect(screen.queryByRole('group', { name: 'Slash commands' })).toBeNull()
  expect(input).toHaveValue('/')
  expect(input).toHaveFocus()
})
