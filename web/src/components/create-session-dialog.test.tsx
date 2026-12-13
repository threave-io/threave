import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CreateSessionDialog } from '@/components/create-session-dialog'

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

test('child session form inherits parent settings and lets the user change supported options', async () => {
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
  expect(screen.getByRole('radio', { name: 'Bypass' })).toHaveAttribute('aria-checked', 'true')
  const nativeSelect = document.querySelector('select')
  if (!nativeSelect) throw new Error('expected native select')
  expect(nativeSelect).toHaveValue('codex')

  fireEvent.change(nativeSelect, { target: { value: 'claude' } })
  await user.click(screen.getByRole('radio', { name: 'Deny' }))
  await user.type(screen.getByLabelText('Title'), 'Child work')
  await user.click(screen.getByRole('button', { name: /^create$/i }))

  expect(onCreate).toHaveBeenCalledWith({
    agent_type: 'claude',
    title: 'Child work',
    agent_options: { claude: { permission_policy: 'deny' } },
    parent_session_id: 'sess_parent',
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

function stubWorkspaceFetch(agentOptions: Record<string, unknown> = {}) {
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
