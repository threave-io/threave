import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CreateSessionDialog } from '@/components/create-session-dialog'
import { APIError, CreatedSessionLoadError, UncertainSessionCreationError } from '@/lib/api'

afterEach(() => {
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

test('create session form submits default codex agent and optional title', async () => {
  const user = userEvent.setup()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === '/api/workspaces/roots') {
        return jsonResponse({
          roots: [{ id: 'root_1', name: 'repo', path: '/repo', default: true }],
        })
      }
      if (String(url) === '/api/workspaces/browse?root_id=root_1') {
        return jsonResponse({
          root_id: 'root_1',
          root_path: '/repo',
          path: '',
          entries: [],
        })
      }
      throw new Error(`unexpected URL ${String(url)}`)
    }),
  )
  const onCreate = vi.fn(async () => ({
    id: 'sess_1',
    title: 'Inspect repo',
    agent_type: 'codex' as const,
    status: 'idle' as const,
    workspace_path: '/repo',
    event_count: 0,
    tool_count: 0,
    created_at: '2026-06-12T16:00:00Z',
    updated_at: '2026-06-12T16:00:00Z',
    completed_at: null,
    archived_at: null,
  }))

  render(<CreateSessionDialog open onOpenChange={() => undefined} onCreate={onCreate} />)

  expect(await screen.findByText('/repo')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('/repo')).not.toBeInTheDocument()
  await user.click(screen.getByText('/repo'))
  await user.hover(screen.getByRole('button', { name: 'Workspace root help' }))
  expect((await screen.findAllByText(/--workspace \/path\/to\/repo/)).length).toBeGreaterThan(0)
  expect(screen.getAllByText(/--workspace-root \/path/).length).toBeGreaterThan(0)
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.type(screen.getByLabelText('Title'), 'Inspect repo')
  await user.click(screen.getByRole('button', { name: /^create$/i }))

  expect(onCreate).toHaveBeenCalledWith({
    agent_type: 'codex',
    title: 'Inspect repo',
    workspace_path: '/repo',
    agent_options: { codex: { permission_policy: 'ask' } },
  })
})

test('create session form can bypass codex permissions', async () => {
  const user = userEvent.setup()
  stubWorkspaceFetch()
  const onCreate = vi.fn(async () => ({
    id: 'sess_1',
    title: '',
    agent_type: 'codex' as const,
    status: 'idle' as const,
    workspace_path: '/repo',
    event_count: 0,
    tool_count: 0,
    created_at: '2026-06-12T16:00:00Z',
    updated_at: '2026-06-12T16:00:00Z',
    completed_at: null,
    archived_at: null,
  }))

  render(<CreateSessionDialog open onOpenChange={() => undefined} onCreate={onCreate} />)

  expect(await screen.findByText('/repo')).toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: 'Bypass' }))
  await user.click(screen.getByRole('button', { name: /^create$/i }))

  expect(onCreate).toHaveBeenCalledWith({
    agent_type: 'codex',
    title: undefined,
    workspace_path: '/repo',
    agent_options: { codex: { permission_policy: 'bypass' } },
  })
})

test('create session form can bypass claude permissions', async () => {
  const user = userEvent.setup()
  stubWorkspaceFetch()
  const onCreate = vi.fn(async () => ({
    id: 'sess_1',
    title: '',
    agent_type: 'claude' as const,
    status: 'idle' as const,
    workspace_path: '/repo',
    event_count: 0,
    tool_count: 0,
    created_at: '2026-06-12T16:00:00Z',
    updated_at: '2026-06-12T16:00:00Z',
    completed_at: null,
    archived_at: null,
  }))

  render(<CreateSessionDialog open onOpenChange={() => undefined} onCreate={onCreate} />)

  expect(await screen.findByText('/repo')).toBeInTheDocument()
  const nativeSelect = document.querySelector('select')
  if (!nativeSelect) throw new Error('expected native select')
  fireEvent.change(nativeSelect, { target: { value: 'claude' } })
  await user.click(screen.getByRole('radio', { name: 'Bypass' }))
  await user.click(screen.getByRole('button', { name: /^create$/i }))

  expect(onCreate).toHaveBeenCalledWith({
    agent_type: 'claude',
    title: undefined,
    workspace_path: '/repo',
    agent_options: { claude: { permission_policy: 'bypass' } },
  })
})

test('child session keeps the parent target and requires an explicit bypass choice', async () => {
  const user = userEvent.setup()
  const parentSession = {
    id: 'sess_parent',
    title: 'Parent work',
    agent_type: 'codex' as const,
    status: 'idle' as const,
    workspace_path: '/repo/parent-workspace',
    agent_options: { codex: { permission_policy: 'bypass' as const, model: 'gpt-6' } },
    event_count: 3,
    tool_count: 1,
    created_at: '2026-06-12T16:00:00Z',
    updated_at: '2026-06-12T16:10:00Z',
    completed_at: null,
    archived_at: null,
  }
  const onCreate = vi.fn(async () => ({
    ...parentSession,
    id: 'sess_child',
    parent_session_id: parentSession.id,
    title: 'Child work',
    agent_type: 'claude' as const,
  }))

  render(
    <CreateSessionDialog
      open
      parentSession={parentSession}
      onOpenChange={() => undefined}
      onCreate={onCreate}
    />,
  )

  expect(screen.getByRole('dialog', { name: 'Create child session' })).toBeInTheDocument()
  expect(screen.getByLabelText('Workspace')).toHaveValue('/repo/parent-workspace')
  expect(screen.getByLabelText('Workspace')).toHaveAttribute('readonly')
  expect(screen.getByRole('radio', { name: 'Ask' })).toBeChecked()
  await user.click(screen.getByRole('radio', { name: 'Bypass' }))
  expect(screen.getByRole('radio', { name: 'Bypass' })).toBeChecked()
  const nativeSelect = document.querySelector('select')
  if (!nativeSelect) throw new Error('expected native select')
  expect(nativeSelect).toHaveValue('codex')

  fireEvent.change(nativeSelect, { target: { value: 'claude' } })
  expect(screen.getByRole('radio', { name: 'Ask' })).toBeChecked()
  await user.click(screen.getByRole('radio', { name: 'Deny' }))
  await user.type(screen.getByLabelText('Title'), 'Child work')
  await user.click(screen.getByRole('button', { name: /^create$/i }))

  expect(onCreate).toHaveBeenCalledWith({
    agent_type: 'claude',
    title: 'Child work',
    agent_options: { claude: { permission_policy: 'deny' } },
    parent_session_id: 'sess_parent',
    workspace_path: '/repo/parent-workspace',
  })
})

test('workspace picker dot folders hide at root and navigate from subfolders', async () => {
  const user = userEvent.setup()
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    switch (String(url)) {
      case '/api/workspaces/roots':
        return jsonResponse({
          roots: [{ id: 'root_1', name: 'repo', path: '/repo', default: true }],
        })
      case '/api/workspaces/browse?root_id=root_1':
        return jsonResponse({
          root_id: 'root_1',
          root_path: '/repo',
          path: '',
          entries: [
            {
              name: 'src',
              path: 'src',
              type: 'directory',
              size_bytes: 0,
              modified_at: '2026-06-12T16:00:00Z',
            },
          ],
        })
      case '/api/workspaces/browse?root_id=root_1&path=src':
        return jsonResponse({
          root_id: 'root_1',
          root_path: '/repo',
          path: 'src',
          entries: [
            {
              name: 'nested',
              path: 'src/nested',
              type: 'directory',
              size_bytes: 0,
              modified_at: '2026-06-12T16:00:00Z',
            },
          ],
        })
      case '/api/workspaces/browse?root_id=root_1&path=src%2Fnested':
        return jsonResponse({
          root_id: 'root_1',
          root_path: '/repo',
          path: 'src/nested',
          entries: [],
        })
      default:
        throw new Error(`unexpected URL ${String(url)}`)
    }
  })
  vi.stubGlobal('fetch', fetchMock)
  const requestedURLs = () => fetchMock.mock.calls.map(([url]) => String(url))

  render(<CreateSessionDialog open onOpenChange={() => undefined} onCreate={asyncSession} />)

  const path = await screen.findByText('/repo')
  expect(requestedURLs()).toEqual(['/api/workspaces/roots'])
  await user.click(path)
  expect(await screen.findByRole('button', { name: 'src' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Go to parent directory' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Go to parent folder' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Go to workspace root' })).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'src' }))
  expect(await screen.findByText('/repo/src')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Go to parent folder' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Go to workspace root' })).toBeInTheDocument()

  await user.click(await screen.findByRole('button', { name: 'nested' }))
  await waitFor(() => expect(requestedURLs()).toContain('/api/workspaces/browse?root_id=root_1&path=src%2Fnested'))

  await user.click(screen.getByRole('button', { name: 'Go to parent folder' }))
  await waitFor(() =>
    expect(requestedURLs().filter((url) => url === '/api/workspaces/browse?root_id=root_1&path=src')).toHaveLength(2),
  )

  await user.click(screen.getByRole('button', { name: 'Go to workspace root' }))
  await waitFor(() =>
    expect(requestedURLs().filter((url) => url === '/api/workspaces/browse?root_id=root_1')).toHaveLength(2),
  )
  expect(screen.queryByRole('button', { name: 'Go to parent folder' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Go to workspace root' })).not.toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: 'src' }))
  await screen.findByText('/repo/src')
  await user.click(screen.getByRole('button', { name: 'Select folder' }))
  await user.click(screen.getByRole('button', { name: '/repo/src' }))
  await user.click(await screen.findByRole('button', { name: 'nested' }))
  await screen.findByText('/repo/src/nested')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('button', { name: '/repo/src' })).toBeInTheDocument()
})

test('loads worker controls dynamically and preserves the browser default after a session override', async () => {
  const user = userEvent.setup()
  stubWorkspaceFetch({
    codex: {
      default_model: 'worker-default',
      models: [
        { model: 'worker-default', display_name: 'Default worker', supported_reasoning_efforts: [{ reasoning_effort: 'low' }] },
        { model: 'worker-fast', display_name: 'Fast worker', supported_reasoning_efforts: [{ reasoning_effort: 'high' }] },
      ],
    },
  })
  const onCreate = vi.fn(asyncSession)
  const props = { open: true, onOpenChange: () => undefined, onCreate }
  const dialog = render(<CreateSessionDialog {...props} />)
  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: /Subagents/ }))
  await user.selectOptions(screen.getByLabelText('Delegation mode'), 'encouraged')
  await user.selectOptions(screen.getByLabelText('Preferred worker'), 'codex')
  await screen.findByRole('option', { name: 'Fast worker' })
  await user.selectOptions(screen.getByLabelText('Thinking effort'), 'low')
  await user.selectOptions(screen.getByLabelText('Worker model'), 'worker-fast')
  expect(screen.getByLabelText('Thinking effort')).toHaveValue('')
  await user.selectOptions(screen.getByLabelText('Thinking effort'), 'high')
  await user.selectOptions(screen.getByLabelText('Concurrent workers'), '8')
  await user.click(screen.getByLabelText('Prefer Threave for subagent runs'))
  await user.click(screen.getByRole('button', { name: 'Save as browser default' }))

  const reopen = () => {
    dialog.rerender(<CreateSessionDialog {...props} open={false} />)
    dialog.rerender(<CreateSessionDialog {...props} />)
    return user.click(screen.getByRole('button', { name: /Subagents/ }))
  }

  await reopen()
  await user.selectOptions(screen.getByLabelText('Delegation mode'), 'disabled')
  await user.click(screen.getByRole('button', { name: /^create$/i }))
  expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({
    agent_options: {
      codex: { permission_policy: 'ask' },
      delegation: { mode: 'disabled' },
    },
  }))
  await waitFor(() => expect(screen.getByRole('button', { name: /^create$/i })).toBeEnabled())
  await reopen()
  await user.click(screen.getByRole('button', { name: /^create$/i }))
  expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({
    agent_options: {
      codex: { permission_policy: 'ask' },
      delegation: {
        mode: 'encouraged',
        agent: 'codex',
        model: 'worker-fast',
        thinking: 'high',
        max_concurrent: 8,
        prefer_threave: true,
      },
    },
  }))
})

test('uses the Direct model catalog for workers and standalone sessions without allowing Direct to delegate', async () => {
  const user = userEvent.setup()
  stubWorkspaceFetch({ direct: { models: [{ model: 'direct-model', display_name: 'Direct model' }] } })
  const onCreate = vi.fn(asyncSession)
  render(<CreateSessionDialog open onOpenChange={() => undefined} onCreate={onCreate} />)

  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: /Subagents/ }))
  await user.selectOptions(screen.getByLabelText('Delegation mode'), 'auto')
  await user.selectOptions(screen.getByLabelText('Preferred worker'), 'direct')
  await screen.findByRole('option', { name: 'Direct model' })
  await user.selectOptions(screen.getByLabelText('Worker model'), 'direct-model')
  await user.click(screen.getByRole('button', { name: /^create$/i }))
  expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({
    agent_options: expect.objectContaining({
      delegation: { mode: 'auto', agent: 'direct', model: 'direct-model' },
    }),
  }))

  const agent = document.querySelector('select')
  if (!agent) throw new Error('expected native agent select')
  fireEvent.change(agent, { target: { value: 'direct' } })
  expect(screen.queryByRole('button', { name: /Subagents/ })).not.toBeInTheDocument()
  expect(screen.getByText(/code or text only/)).toBeInTheDocument()
  await screen.findByRole('option', { name: 'Direct model' })
  await user.selectOptions(screen.getByLabelText('Model'), 'direct-model')
  await user.click(screen.getByRole('button', { name: /^create$/i }))
  expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({
    agent_type: 'direct',
    agent_options: { direct: { model: 'direct-model' } },
  }))
})

function stubWorkspaceFetch(agentOptions: Record<string, unknown> = {}, folder?: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === '/api/workspaces/roots') {
        return jsonResponse({
          roots: [{ id: 'root_1', name: 'repo', path: '/repo', default: true }],
        })
      }
      if (String(url) === '/api/workspaces/browse?root_id=root_1') {
        return jsonResponse({
          root_id: 'root_1',
          root_path: '/repo',
          path: '',
          entries: folder ? [{ name: folder, path: folder, type: 'directory' }] : [],
        })
      }
      if (folder && String(url) === `/api/workspaces/browse?root_id=root_1&path=${folder}`) {
        return jsonResponse({ root_id: 'root_1', root_path: '/repo', path: folder, entries: [] })
      }
      const agent = String(url).match(/^\/api\/agents\/([^/]+)\/options$/)?.[1]
      if (agent && agent in agentOptions) return jsonResponse(agentOptions[agent])
      throw new Error(`unexpected URL ${String(url)}`)
    }),
  )
}

async function asyncSession() {
  return {
    id: 'sess_1',
    title: '',
    agent_type: 'codex' as const,
    status: 'idle' as const,
    workspace_path: '/repo',
    event_count: 0,
    tool_count: 0,
    created_at: '2026-06-12T16:00:00Z',
    updated_at: '2026-06-12T16:00:00Z',
    completed_at: null,
    archived_at: null,
  }
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('focuses the seeded task, inserts an editable starter, and starts only on explicit keyboard submission', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn(asyncSession)
  const onFirstPrompt = vi.fn(async () => {})
  const onOpenChange = vi.fn()

  render(<CreateSessionDialog open {...{ onCreate, onFirstPrompt, onOpenChange }} />)

  const task = screen.getByRole('textbox', { name: 'What do you want to work on?' })
  expect(task).toHaveFocus()
  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: 'Investigate a bug' }))
  expect(task).toHaveFocus()
  expect(screen.getByLabelText('Title')).toHaveValue('Investigate this bug and explain how to reproduce it:')
  await user.type(task, 'Search hangs{Enter}on mobile')
  expect(onCreate).not.toHaveBeenCalled()
  await user.clear(screen.getByLabelText('Title'))
  await user.type(screen.getByLabelText('Title'), 'Mobile search')
  await user.click(task)
  fireEvent.keyDown(task, { key: 'Enter', ctrlKey: true, isComposing: true })
  expect(onCreate).not.toHaveBeenCalled()

  await user.keyboard('{Control>}{Enter}{/Control}')
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  expect(onCreate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Mobile search' }))
  expect(onFirstPrompt).toHaveBeenCalledExactlyOnceWith(
    'sess_1', 'Investigate this bug and explain how to reproduce it: Search hangs\non mobile', expect.any(String),
  )
})

test('creates an empty session even when first-prompt submission is wired', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn(asyncSession)
  const onFirstPrompt = vi.fn(async () => {})
  render(<CreateSessionDialog open onOpenChange={() => {}} {...{ onCreate, onFirstPrompt }} />)

  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: 'Create' }))
  expect(onCreate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: undefined }))
  expect(onFirstPrompt).not.toHaveBeenCalled()
})

test('distinguishes a loading, empty, unavailable and unknown catalog without changing agents', async () => {
  stubWorkspaceFetch()
  const props = { open: true, onOpenChange: vi.fn(), onCreate: vi.fn(asyncSession) }
  const { rerender } = render(<CreateSessionDialog {...props} agents={undefined} />)
  const create = screen.getByRole('button', { name: 'Create' })
  await screen.findByText('/repo')
  expect(screen.getByText('Checking agent availability…')).toBeInTheDocument()
  expect(create).toBeDisabled()

  rerender(<CreateSessionDialog {...props} agents={[]} />)
  expect(screen.getByText('No supported agent is available.')).toBeInTheDocument()
  expect(create).toBeDisabled()

  rerender(<CreateSessionDialog {...props} agents={[
    { type: 'claude', available: true }, { type: 'codex', available: false, error: 'Codex command was unavailable.' },
  ]} />)
  expect(screen.getByText('Codex command was unavailable.')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Agent' })).toHaveTextContent('Codex')
  expect(create).toBeDisabled()

  rerender(<CreateSessionDialog {...props} agents={null} />)
  expect(screen.getByText(/Agent availability is unknown/)).toBeInTheDocument()
  expect(create).toBeEnabled()
  expect(props.onCreate).not.toHaveBeenCalled()
})

test('requires explicit confirmation of a fallback workspace and preserves the task on a failed create', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn(async () => { throw new Error('workspace is unavailable') })
  const onFirstPrompt = vi.fn(async () => {})
  render(<CreateSessionDialog open initialWorkspace="/removed" initialTask="Inspect navigation" onOpenChange={() => {}} {...{ onCreate, onFirstPrompt }} />)

  expect(await screen.findByText(/outside the current roots/)).toBeInTheDocument()
  const create = screen.getByRole('button', { name: 'Create and start' })
  expect(create).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Use this workspace' }))
  await user.click(create)
  expect(await screen.findByRole('alert')).toHaveTextContent('workspace is unavailable')
  expect(screen.getByRole('textbox', { name: 'What do you want to work on?' })).toHaveValue('Inspect navigation')
  expect(onCreate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspace_path: '/repo' }))
  expect(onFirstPrompt).not.toHaveBeenCalled()
})

test('changing the workspace clears a previously selected bypass', async () => {
  stubWorkspaceFetch({}, 'src')
  const user = userEvent.setup()
  render(<CreateSessionDialog open onOpenChange={() => {}} onCreate={asyncSession} />)
  const workspace = await screen.findByRole('button', { name: '/repo' })
  await user.click(screen.getByRole('radio', { name: 'Bypass' }))
  await user.click(workspace)
  await user.click(await screen.findByRole('button', { name: 'src' }))
  await screen.findByText('/repo/src')
  await user.click(screen.getByRole('button', { name: 'Select folder' }))
  expect(screen.getByRole('radio', { name: 'Ask' })).toBeChecked()
})

test('retries an uncertain first prompt with the same content and ID on the created session', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn(asyncSession)
  const onFirstPrompt = vi.fn<(id: string, text: string, submissionID: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error('Connection lost before receipt.'))
    .mockResolvedValueOnce(undefined)
  const onOpenChange = vi.fn()
  render(<CreateSessionDialog open initialTask="Inspect navigation" {...{ onCreate, onFirstPrompt, onOpenChange }} />)

  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: 'Create and start' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost before receipt.')
  expect(screen.getByRole('status')).toHaveTextContent('Session sess_1 was created.')
  expect(screen.getByRole('textbox', { name: 'What do you want to work on?' })).toHaveAttribute('readonly')
  expect(onFirstPrompt).toHaveBeenCalledTimes(1)
  expect(onOpenChange).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'Retry first prompt' }))
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  expect(onCreate).toHaveBeenCalledTimes(1)
  expect(onFirstPrompt).toHaveBeenCalledTimes(2)
  expect(onFirstPrompt.mock.calls[0]).toEqual(['sess_1', 'Inspect navigation', expect.any(String)])
  expect(onFirstPrompt.mock.calls[1]).toEqual([...onFirstPrompt.mock.calls[0], true])
})

test('loads the existing session after a partial create and waits for explicit first-prompt submission', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn().mockRejectedValue(new CreatedSessionLoadError('sess_1', new Error('GET failed')))
  const onResumeCreated = vi.fn<(id: string) => ReturnType<typeof asyncSession>>()
    .mockRejectedValueOnce(new Error('Session details are still unavailable.'))
    .mockImplementation(asyncSession)
  const onFirstPrompt = vi.fn(async () => {})
  const props = { open: true, initialTask: 'Inspect navigation', onCreate, onResumeCreated, onFirstPrompt, onOpenChange: () => {} }
  const { rerender } = render(<CreateSessionDialog {...props} />)

  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: 'Create and start' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Session created, but its details could not be loaded.')
  rerender(<CreateSessionDialog {...props} offline />)
  expect(screen.getByRole('button', { name: 'Load existing session' })).toBeDisabled()
  fireEvent.submit(screen.getByRole('textbox', { name: 'What do you want to work on?' }).closest('form')!)
  expect(onResumeCreated).not.toHaveBeenCalled()
  rerender(<CreateSessionDialog {...props} />)
  expect(onResumeCreated).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Load existing session' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Session details are still unavailable.')
  await user.click(screen.getByRole('button', { name: 'Load existing session' }))
  const send = await screen.findByRole('button', { name: 'Send first prompt' })
  expect(onResumeCreated.mock.calls).toEqual([['sess_1'], ['sess_1']])
  expect(onCreate).toHaveBeenCalledTimes(1)
  expect(onFirstPrompt).not.toHaveBeenCalled()

  await user.click(send)
  expect(onFirstPrompt).toHaveBeenCalledExactlyOnceWith('sess_1', 'Inspect navigation', expect.any(String))
})

test.each(['Inspect navigation', ''])('holds uncertain creation for review with task "%s"', async (initialTask) => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn().mockRejectedValue(new UncertainSessionCreationError(new Error('Lost receipt')))
  const onFirstPrompt = vi.fn(async () => {})
  const onReviewCreated = vi.fn()
  const onOpenChange = vi.fn()
  const props = { open: true, initialTask, onCreate, onFirstPrompt, onReviewCreated, onOpenChange }
  const { rerender } = render(<CreateSessionDialog {...props} />)

  const task = screen.getByRole('textbox', { name: 'What do you want to work on?' })
  const action = initialTask ? 'Create and start' : 'Create'
  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: action }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Check Sessions before creating again. No prompt was sent.')
  expect(task).toHaveValue(initialTask)
  expect(task).toHaveAttribute('readonly')
  expect(task).toBeEnabled()
  expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument()
  rerender(<CreateSessionDialog {...props} offline />)
  expect(screen.getByRole('status')).toHaveTextContent('Offline')
  rerender(<CreateSessionDialog {...props} offline={false} />)

  task.focus()
  await user.keyboard('{Control>}{Enter}{/Control}{Meta>}{Enter}{/Meta}')
  fireEvent.submit(task.closest('form')!)
  expect(onCreate).toHaveBeenCalledTimes(1)
  expect(onReviewCreated).toHaveBeenCalledTimes(1)
  expect(onFirstPrompt).not.toHaveBeenCalled()
  expect(onOpenChange).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Close' }))
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
})

test('keeps a validation rejection editable and allows manual retry', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn(asyncSession).mockRejectedValueOnce(new APIError(400, 'Invalid workspace'))
  const onReviewCreated = vi.fn()
  const onFirstPrompt = vi.fn(async () => {})
  render(<CreateSessionDialog open initialTask="Inspect navigation" onOpenChange={() => {}} {...{ onCreate, onFirstPrompt, onReviewCreated }} />)

  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: 'Create and start' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid workspace')
  const task = screen.getByRole('textbox', { name: 'What do you want to work on?' })
  await user.type(task, ' again')
  await user.click(screen.getByRole('button', { name: 'Create and start' }))
  expect(onCreate).toHaveBeenCalledTimes(2)
  expect(onFirstPrompt).toHaveBeenCalledExactlyOnceWith('sess_1', 'Inspect navigation again', expect.any(String))
  expect(onReviewCreated).not.toHaveBeenCalled()
})

test('keeps the creation draft and first-prompt retry visible while offline', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn(asyncSession)
  const onFirstPrompt = vi.fn(async () => {}).mockRejectedValueOnce(new Error('Lost prompt receipt'))
  const props = { open: true, initialTask: 'Inspect navigation', onCreate, onFirstPrompt, onOpenChange: vi.fn() }
  const { rerender } = render(<CreateSessionDialog {...props} offline />)
  const task = screen.getByRole('textbox', { name: 'What do you want to work on?' })
  const form = task.closest('form')!

  await screen.findByText('/repo')
  expect(screen.getByText(/^Offline/, { selector: '[role=status]' })).toBeVisible()
  expect(task).toHaveValue(props.initialTask)
  expect(screen.getByRole('button', { name: 'Create and start' })).toBeDisabled()
  await user.keyboard('{Control>}{Enter}{/Control}')
  fireEvent.submit(form)
  expect(onCreate).not.toHaveBeenCalled()

  rerender(<CreateSessionDialog {...props} />)
  expect(onCreate).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Create and start' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Lost prompt receipt')

  rerender(<CreateSessionDialog {...props} offline />)
  expect(screen.getByText(/^Offline/, { selector: '[role=status]' })).toBeVisible()
  expect(screen.getByText(/was created/)).toHaveTextContent('Session sess_1 was created.')
  expect(task).toHaveValue(props.initialTask)
  expect(screen.getByRole('button', { name: 'Retry first prompt' })).toBeDisabled()
  fireEvent.submit(form)
  expect(onFirstPrompt).toHaveBeenCalledTimes(1)

  rerender(<CreateSessionDialog {...props} />)
  expect(onFirstPrompt).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: 'Retry first prompt' }))
  expect(onCreate).toHaveBeenCalledTimes(1)
  expect(onFirstPrompt.mock.calls[1]).toEqual([...onFirstPrompt.mock.calls[0], true])
})

test('pauses the first prompt when the creation response arrives while offline', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  let finish!: (session: Awaited<ReturnType<typeof asyncSession>>) => void
  const onCreate = vi.fn(() => new Promise<Awaited<ReturnType<typeof asyncSession>>>((resolve) => { finish = resolve }))
  const onFirstPrompt = vi.fn(async () => {})
  const props = { open: true, initialTask: 'Inspect navigation', onCreate, onFirstPrompt, onOpenChange: vi.fn() }
  const { rerender } = render(<CreateSessionDialog {...props} />)

  await screen.findByText('/repo')
  await user.click(screen.getByRole('button', { name: 'Create and start' }))
  rerender(<CreateSessionDialog {...props} offline />)
  await act(async () => finish(await asyncSession()))
  expect(screen.getByRole('button', { name: 'Send first prompt' })).toBeDisabled()
  expect(onFirstPrompt).not.toHaveBeenCalled()

  rerender(<CreateSessionDialog {...props} />)
  expect(onFirstPrompt).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Send first prompt' }))
  expect(onCreate).toHaveBeenCalledTimes(1)
  expect(onFirstPrompt).toHaveBeenCalledExactlyOnceWith('sess_1', 'Inspect navigation', expect.any(String))
})

test('blocks repeated submission and closing while a create request is unresolved', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  let finish!: (session: Awaited<ReturnType<typeof asyncSession>>) => void
  const onCreate = vi.fn(() => new Promise<Awaited<ReturnType<typeof asyncSession>>>((resolve) => { finish = resolve }))
  const onFirstPrompt = vi.fn(async () => {})
  const onOpenChange = vi.fn()
  render(<CreateSessionDialog open initialTask="Inspect navigation" {...{ onCreate, onFirstPrompt, onOpenChange }} />)

  await screen.findByText('/repo')
  const task = screen.getByRole('textbox', { name: 'What do you want to work on?' })
  await user.keyboard('{Control>}{Enter}{Enter}{/Control}{Escape}')
  fireEvent.submit(task.closest('form')!)
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(onOpenChange).not.toHaveBeenCalled()
  expect(onCreate).toHaveBeenCalledTimes(1)
  expect(onFirstPrompt).not.toHaveBeenCalled()

  await act(async () => finish(await asyncSession()))
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
})

test('Escape cancels a seeded draft without submitting and returns focus', async () => {
  stubWorkspaceFetch()
  const user = userEvent.setup()
  const onCreate = vi.fn(asyncSession)
  const onFirstPrompt = vi.fn(async () => {})
  const onOpenChange = vi.fn()
  const renderDialog = (open: boolean) => (
    <>
      <button type="button">New session</button>
      <CreateSessionDialog {...{ open, onCreate, onFirstPrompt, onOpenChange }} initialTask="Inspect navigation" />
    </>
  )
  const { rerender } = render(renderDialog(false))
  const opener = screen.getByRole('button', { name: 'New session' })
  opener.focus()
  rerender(renderDialog(true))
  const task = screen.getByRole('textbox', { name: 'What do you want to work on?' })
  expect(task).toHaveValue('Inspect navigation')
  expect(task).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  rerender(renderDialog(false))
  await waitFor(() => expect(opener).toHaveFocus())
  expect(onCreate).not.toHaveBeenCalled()
  expect(onFirstPrompt).not.toHaveBeenCalled()
})

test('keeps the dialog in the visual viewport when the mobile keyboard opens', async () => {
  stubWorkspaceFetch()
  const viewport = Object.assign(new EventTarget(), { width: 320, height: 640, offsetTop: 0 })
  vi.stubGlobal('visualViewport', viewport)
  render(<CreateSessionDialog open initialTask="Inspect navigation" onCreate={asyncSession} onFirstPrompt={async () => {}} onOpenChange={() => {}} />)
  await screen.findByText('/repo')
  const dialog = screen.getByRole('dialog')
  const task = screen.getByRole('textbox', { name: 'What do you want to work on?' })
  expect(task).toHaveFocus()

  viewport.height = 300
  viewport.offsetTop = 90
  viewport.dispatchEvent(new Event('resize'))
  expect(dialog.style.getPropertyValue('--create-viewport-height')).toBe('300px')
  expect(dialog.style.getPropertyValue('--create-viewport-center')).toBe('240px')
  expect(task).toHaveValue('Inspect navigation')
  expect(task).toHaveFocus()
})
