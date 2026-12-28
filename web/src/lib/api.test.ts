import {
  answerUserInput,
  archiveSession,
  browseWorkspace,
  cancelSession,
  clearSession,
  clearAPIRequestCachesForTest,
  compactSession,
  APIError,
  createSession,
  CreatedSessionLoadError,
  UncertainSessionCreationError,
  listAgents,
  eventStreamURL,
  fetchAgentOptions,
  fetchQueuedMessages,
  fetchSessionSkills,
  getSessionSnapshot,
  getHostStatus,
  getSessionFileContent,
  isAgentType,
  listEvents,
  listEventsBefore,
  listEventTurnsAfter,
  listEventTurnsBefore,
  listRecentEvents,
  listRecentEventTurns,
  listSessions,
  listSessionFiles,
  listHostLogs,
  listWorkspaceRoots,
  restoreSession,
  searchSpotlight,
	updateSessionPin,
  updateSessionParent,
  searchSessionFiles,
  sessionActivityStreamURL,
  sessionFileRawURL,
  removeQueuedMessage,
  restartHost,
  startHost,
  stopHost,
  submitMessage,
  updateSessionAgentOptions,
  updateSessionRuntimeAgentOptions,
  updateSessionFileContent,
  updateSessionTitle,
  updateSessionWorkspace,
  validateHost,
  watchSessionActivity,
  checkHost,
  hostLogStreamURL,
} from '@/lib/api'

beforeEach(() => clearAPIRequestCachesForTest())

test('session API helpers build the expected URLs', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    if (String(url) === '/api/sessions?limit=25') {
      return jsonResponse({ sessions: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?after_seq=4&limit=20') {
      return jsonResponse({ events: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?tail=true&limit=25') {
      return jsonResponse({ events: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?before_seq=100&limit=25') {
      return jsonResponse({ events: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?after_seq=6&limit=30&include_debug=true') {
      return jsonResponse({ events: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?tail=true&limit=35&include_debug=true') {
      return jsonResponse({ events: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?before_seq=90&limit=40&include_debug=true') {
      return jsonResponse({ events: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?tail=true&turns=2') {
      return jsonResponse({ events: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?before_seq=80&turns=3&include_debug=true') {
      return jsonResponse({ events: [] })
    }
    if (String(url) === '/api/sessions/sess_1/events?after_seq=80&turns=3&include_debug=true') {
      return jsonResponse({ events: [] })
    }
    throw new Error(`unexpected URL ${String(url)}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  await listSessions(25)
  await listEvents('sess_1', 4, 20)
  await listRecentEvents('sess_1', 25)
  await listEventsBefore('sess_1', 100, 25)
  await listEvents('sess_1', 6, 30, { includeDebug: true })
  await listRecentEvents('sess_1', 35, { includeDebug: true })
  await listEventsBefore('sess_1', 90, 40, { includeDebug: true })
  await listRecentEventTurns('sess_1')
  await listEventTurnsBefore('sess_1', 80, 3, { includeDebug: true })
  await listEventTurnsAfter('sess_1', 80, 3, { includeDebug: true })

  expect(eventStreamURL('sess_1', 4)).toBe('/api/sessions/sess_1/events/stream?after_seq=4')
  expect(eventStreamURL('sess_1', 4, { includeDebug: true })).toBe(
    '/api/sessions/sess_1/events/stream?after_seq=4&include_debug=true',
  )
  expect(sessionActivityStreamURL()).toBe('/api/sessions/activity/stream')
  expect(sessionActivityStreamURL(42)).toBe('/api/sessions/activity/stream?after_cursor=42')
  expect(sessionActivityStreamURL(42, {
    clientID: 'browser-one',
    watchSessionID: 'sess_1',
    includeDebug: true,
  })).toBe('/api/sessions/activity/stream?after_cursor=42&client_id=browser-one&watch_session_id=sess_1&include_debug=true')
  expect(sessionActivityStreamURL(42, { clientID: 'browser-one', liveScope: 'all' })).toBe(
    '/api/sessions/activity/stream?after_cursor=42&client_id=browser-one&live_scope=all',
  )
})

test('session list helper includes status filters', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    expect(String(url)).toBe('/api/sessions?limit=25&status=running')
    return jsonResponse({ sessions: [] })
  })
  vi.stubGlobal('fetch', fetchMock)

  await listSessions({ limit: 25, status: 'running' })
})

test('cancel helper identifies the web stop button as its source', async () => {
  const fetchMock = vi.fn(async () => jsonResponse({ session_id: 'sess_1', status: 'cancelling' }))
  vi.stubGlobal('fetch', fetchMock)

  await cancelSession('sess_1')

  expect(fetchMock).toHaveBeenCalledWith('/api/sessions/sess_1/cancel', expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ source: 'web_ui', reason: 'stop_button' }),
  }))
})

test('session snapshot returns the durable global event cursor', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ sessions: [], event_cursor: 73 })))

  await expect(getSessionSnapshot()).resolves.toEqual({ sessions: [], eventCursor: 73 })
})

test('coalesces concurrent requests for the same session snapshot', async () => {
  let resolveFetch: ((response: Response) => void) | undefined
  const fetchMock = vi.fn(
    () => new Promise<Response>((resolve) => {
      resolveFetch = resolve
    }),
  )
  vi.stubGlobal('fetch', fetchMock)

  const first = getSessionSnapshot()
  const second = getSessionSnapshot()
  expect(fetchMock).toHaveBeenCalledTimes(1)

  resolveFetch?.(jsonResponse({ sessions: [], event_cursor: 81 }))
  await expect(Promise.all([first, second])).resolves.toEqual([
    { sessions: [], eventCursor: 81 },
    { sessions: [], eventCursor: 81 },
  ])
})

test('session list helper includes archived toggle', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    expect(String(url)).toBe('/api/sessions?limit=25&include_archived=true')
    return jsonResponse({ sessions: [] })
  })
  vi.stubGlobal('fetch', fetchMock)

  await listSessions({ limit: 25, include_archived: true })
})

test('spotlight search merges streamed result batches with sessions first', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    expect(String(url)).toBe('/api/search/stream?q=Release&session_id=sess_1')
    return new Response([
      JSON.stringify({
        type: 'results',
        source: 'sessions',
        query: 'Release',
        results: [{ id: 'session:sess_1:0', kind: 'session', scope: 'global', title: 'Release work', session_id: 'sess_1', session_title: 'Release work' }],
      }),
      JSON.stringify({
        type: 'results',
        source: 'history',
        query: 'Release',
        results: [{ id: 'tool:sess_1:4', kind: 'tool_call', scope: 'global', title: 'Release command', session_id: 'sess_1', session_title: 'Release work' }],
      }),
      JSON.stringify({ type: 'done', query: 'Release' }),
      '',
    ].join('\n'), { headers: { 'Content-Type': 'application/x-ndjson' } })
  })
  vi.stubGlobal('fetch', fetchMock)

  const updates: string[][] = []
  const response = await searchSpotlight('Release', 'sess_1', undefined, (update) => {
    updates.push(update.results.map((result) => result.id))
  })

  expect(response.results.map((result) => result.id)).toEqual(['session:sess_1:0', 'tool:sess_1:4'])
  expect(updates).toEqual([
    ['session:sess_1:0'],
    ['session:sess_1:0', 'tool:sess_1:4'],
    ['session:sess_1:0', 'tool:sess_1:4'],
  ])
})

test('title update helper patches the session title', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1')
    expect(init?.method).toBe('PATCH')
    expect(init?.body).toBe(JSON.stringify({ title: 'New title' }))
    return jsonResponse({
      id: 'sess_1',
      title: 'New title',
      agent_type: 'fake',
      status: 'idle',
      workspace_path: '/repo',
      event_count: 0,
      tool_count: 0,
      created_at: '2026-06-12T16:00:00Z',
      updated_at: '2026-06-12T16:01:00Z',
      completed_at: null,
      archived_at: null,
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await updateSessionTitle('sess_1', 'New title')

  expect(session.title).toBe('New title')
})

test('pin update helper patches the server-owned pin state', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1')
    expect(init?.method).toBe('PATCH')
    expect(init?.body).toBe(JSON.stringify({ pinned: true }))
    return jsonResponse({
      id: 'sess_1',
      title: 'Pinned session',
      agent_type: 'fake',
      status: 'idle',
      workspace_path: '/repo',
      event_count: 1,
      tool_count: 0,
      created_at: '2026-06-12T16:00:00Z',
      updated_at: '2026-06-12T16:01:00Z',
      completed_at: null,
      archived_at: null,
      pinned_at: '2026-06-12T16:20:00Z',
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await updateSessionPin('sess_1', true)

  expect(session.pinned_at).toBe('2026-06-12T16:20:00Z')
})

test('parent update helper attaches and detaches a session', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1')
    expect(init?.method).toBe('PATCH')
    const body = JSON.parse(String(init?.body)) as { parent_session_id: string }
    return jsonResponse({
      id: 'sess_1',
      parent_session_id: body.parent_session_id || undefined,
      lineage_depth: body.parent_session_id ? 1 : 0,
      title: 'Moved session',
      agent_type: 'fake',
      status: 'idle',
      workspace_path: '/repo',
      event_count: 0,
      tool_count: 0,
      created_at: '2026-06-12T16:00:00Z',
      updated_at: '2026-06-12T16:01:00Z',
      completed_at: null,
      archived_at: null,
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  await expect(updateSessionParent('sess_1', 'sess_parent')).resolves.toMatchObject({
    parent_session_id: 'sess_parent',
    lineage_depth: 1,
  })
  await expect(updateSessionParent('sess_1', null)).resolves.toMatchObject({ lineage_depth: 0 })
  expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/sessions/sess_1', expect.objectContaining({
    body: JSON.stringify({ parent_session_id: 'sess_parent' }),
  }))
  expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/sessions/sess_1', expect.objectContaining({
    body: JSON.stringify({ parent_session_id: '' }),
  }))
})

test('workspace update helper patches the session workspace', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1')
    expect(init?.method).toBe('PATCH')
    expect(init?.body).toBe(JSON.stringify({ workspace_path: '/repo/next' }))
    return jsonResponse({
      id: 'sess_1',
      title: 'Inspect repo',
      agent_type: 'fake',
      status: 'idle',
      workspace_path: '/repo/next',
      event_count: 1,
      tool_count: 0,
      created_at: '2026-06-12T16:00:00Z',
      updated_at: '2026-06-12T16:01:00Z',
      completed_at: null,
      archived_at: null,
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await updateSessionWorkspace('sess_1', '/repo/next')

  expect(session.workspace_path).toBe('/repo/next')
})

test('agent options update helper patches the session options', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1')
    expect(init?.method).toBe('PATCH')
    expect(init?.body).toBe(JSON.stringify({ agent_options: { codex: { run_dangerously: true } } }))
    return jsonResponse({
      id: 'sess_1',
      title: 'Codex',
      agent_type: 'codex',
      status: 'idle',
      workspace_path: '/repo',
      agent_options: { codex: { run_dangerously: true } },
      event_count: 0,
      tool_count: 0,
      created_at: '2026-06-12T16:00:00Z',
      updated_at: '2026-06-12T16:01:00Z',
      completed_at: null,
      archived_at: null,
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await updateSessionAgentOptions('sess_1', { codex: { run_dangerously: true } })

  expect(session.agent_options?.codex?.run_dangerously).toBe(true)
})

test('runtime agent options helper updates the server-side session selection', async () => {
  const options = {
    codex: {
      model: 'gpt-5.6',
      reasoning_effort: 'xhigh',
      fast_mode: true,
      planning_mode: false,
    },
  }
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1/agent-options/runtime')
    expect(init?.method).toBe('PUT')
    expect(init?.body).toBe(JSON.stringify({ options, initialize_if_absent: true }))
    return jsonResponse({
      applied: true,
      session: {
        id: 'sess_1',
        title: 'Codex',
        agent_type: 'codex',
        status: 'idle',
        workspace_path: '/repo',
        agent_options: options,
        event_count: 1,
        last_event_seq: 1,
        tool_count: 0,
        created_at: '2026-06-12T16:00:00Z',
        updated_at: '2026-06-12T16:01:00Z',
        completed_at: null,
        archived_at: null,
      },
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const response = await updateSessionRuntimeAgentOptions('sess_1', options, true)

  expect(response.applied).toBe(true)
  expect(response.session.agent_options).toEqual(options)
})

test('create session posts agent type and optional title', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === '/api/sessions') {
      expect(init?.method).toBe('POST')
      expect(init?.body).toBe(JSON.stringify({ agent_type: 'fake', title: 'Inspect repo' }))
      return jsonResponse({ session_id: 'sess_1' })
    }
    if (String(url) === '/api/sessions/sess_1') {
      return jsonResponse({
        id: 'sess_1',
        title: 'Inspect repo',
        agent_type: 'fake',
        status: 'idle',
        workspace_path: '/repo',
        event_count: 0,
        tool_count: 0,
        created_at: '2026-06-12T16:00:00Z',
        updated_at: '2026-06-12T16:00:00Z',
        completed_at: null,
        archived_at: null,
      })
    }
    throw new Error(`unexpected URL ${String(url)}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await createSession({
    agent_type: 'fake',
    title: 'Inspect repo',
  })

  expect(session.id).toBe('sess_1')
})

test('create session can post agent options', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === '/api/sessions') {
      expect(init?.method).toBe('POST')
      expect(init?.body).toBe(
        JSON.stringify({
          agent_type: 'codex',
          agent_options: { codex: { run_dangerously: true } },
        }),
      )
      return jsonResponse({ session_id: 'sess_1' })
    }
    if (String(url) === '/api/sessions/sess_1') {
      return jsonResponse({
        id: 'sess_1',
        title: '',
        agent_type: 'codex',
        status: 'idle',
        workspace_path: '/repo',
        agent_options: { codex: { run_dangerously: true } },
        event_count: 0,
        tool_count: 0,
        created_at: '2026-06-12T16:00:00Z',
        updated_at: '2026-06-12T16:00:00Z',
        completed_at: null,
        archived_at: null,
      })
    }
    throw new Error(`unexpected URL ${String(url)}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await createSession({
    agent_type: 'codex',
    agent_options: { codex: { run_dangerously: true } },
  })

  expect(session.agent_options?.codex?.run_dangerously).toBe(true)
  expect(session.event_count).toBe(0)
  expect(session.tool_count).toBe(0)
})

test('create session can create a blank child from only its parent id', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === '/api/sessions') {
      expect(init?.method).toBe('POST')
      expect(init?.body).toBe(JSON.stringify({ parent_session_id: 'sess_parent' }))
      return jsonResponse({ session_id: 'sess_child' })
    }
    if (String(url) === '/api/sessions/sess_child') {
      return jsonResponse({
        id: 'sess_child',
        parent_session_id: 'sess_parent',
        lineage_depth: 1,
        title: '',
        agent_type: 'codex',
        status: 'idle',
        workspace_path: '/repo',
        event_count: 0,
        tool_count: 0,
        created_at: '2026-09-17T14:00:00Z',
        updated_at: '2026-09-17T14:00:00Z',
        completed_at: null,
        archived_at: null,
      })
    }
    throw new Error(`unexpected URL ${String(url)}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await createSession({ parent_session_id: 'sess_parent' })

  expect(session.id).toBe('sess_child')
  expect(session.parent_session_id).toBe('sess_parent')
})

test('archive session posts to the archive endpoint', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1/archive')
    expect(init?.method).toBe('POST')
    return jsonResponse({
      id: 'sess_1',
      title: 'Inspect repo',
      agent_type: 'fake',
      status: 'idle',
      workspace_path: '/repo',
      event_count: 0,
      tool_count: 0,
      created_at: '2026-06-12T16:00:00Z',
      updated_at: '2026-06-12T16:05:00Z',
      completed_at: null,
      archived_at: '2026-06-12T16:05:00Z',
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await archiveSession('sess_1')

  expect(session.archived_at).toBe('2026-06-12T16:05:00Z')
})

test('restore session posts to the restore endpoint', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1/restore')
    expect(init?.method).toBe('POST')
    return jsonResponse({
      id: 'sess_1',
      title: 'Inspect repo',
      agent_type: 'fake',
      status: 'idle',
      workspace_path: '/repo',
      event_count: 0,
      tool_count: 0,
      created_at: '2026-06-12T16:00:00Z',
      updated_at: '2026-06-12T16:06:00Z',
      completed_at: null,
      archived_at: null,
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const session = await restoreSession('sess_1')

  expect(session.archived_at).toBeNull()
})

test('session action helpers post to clear and compact endpoints', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.method).toBe('POST')
    if (String(url) === '/api/sessions/sess_1/clear') {
      return jsonResponse({ session_id: 'sess_1', status: 'running' })
    }
    if (String(url) === '/api/sessions/sess_1/compact') {
      return jsonResponse({ session_id: 'sess_1', status: 'running' })
    }
    throw new Error(`unexpected URL ${String(url)}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  await expect(clearSession('sess_1')).resolves.toMatchObject({ status: 'running' })
  await expect(compactSession('sess_1')).resolves.toMatchObject({ status: 'running' })
})

test('workspace helpers build the expected URLs', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    switch (String(url)) {
      case '/api/workspaces/roots':
        return jsonResponse({
          roots: [{ id: 'root_1', name: 'repo', path: '/repo', default: true }],
        })
      case '/api/workspaces/browse?root_id=root_1&path=src':
        return jsonResponse({
          root_id: 'root_1',
          root_path: '/repo',
          path: 'src',
          entries: [],
        })
      case '/api/sessions/sess_1/files?path=src':
        return jsonResponse({ root_path: '/repo', path: 'src', entries: [] })
      case '/api/sessions/sess_1/files/search?q=main&path=src':
        return jsonResponse({ query: 'main', path: 'src', results: [] })
      case '/api/sessions/sess_1/files/content?path=src%2Fmain.go':
        return jsonResponse({
          name: 'main.go',
          path: 'src/main.go',
          size_bytes: 13,
          modified_at: '2026-06-12T16:00:00Z',
          content: 'package main\n',
          encoding: 'utf-8',
          truncated: false,
        })
      default:
        throw new Error(`unexpected URL ${String(url)}`)
    }
  })
  vi.stubGlobal('fetch', fetchMock)

  await listWorkspaceRoots()
  await browseWorkspace('root_1', 'src')
  await listSessionFiles('sess_1', 'src')
  await searchSessionFiles('sess_1', 'main', 'src')
  const content = await getSessionFileContent('sess_1', 'src/main.go')

  expect(content.content).toBe('package main\n')
  expect(sessionFileRawURL('sess_1', 'src/image one.png')).toBe(
    '/api/sessions/sess_1/files/raw?path=src%2Fimage+one.png',
  )
  expect(sessionFileRawURL('sess_1', 'src/image one.png', { download: true })).toBe(
    '/api/sessions/sess_1/files/raw?path=src%2Fimage+one.png&download=1',
  )
  expect(sessionFileRawURL('sess_1', 'src/image one.png', { raw: true })).toBe(
    '/api/sessions/sess_1/files/raw?path=src%2Fimage+one.png&raw=1',
  )
})

test('workspace file content update helper writes content', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1/files/content?path=src%2Fmain.go')
    expect(init?.method).toBe('PUT')
    expect(init?.body).toBe(JSON.stringify({ content: 'package main\n' }))
    return jsonResponse({
      name: 'main.go',
      path: 'src/main.go',
      size_bytes: 13,
      modified_at: '2026-06-12T16:00:00Z',
      content: 'package main\n',
      encoding: 'utf-8',
      truncated: false,
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const content = await updateSessionFileContent('sess_1', 'src/main.go', 'package main\n')

  expect(content.content).toBe('package main\n')
})

test('agent options helper fetches codex options', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    expect(String(url)).toBe('/api/agents/codex/options')
    return jsonResponse({
      default_model: 'gpt-5.5',
      models: [],
      collaboration_modes: [],
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const options = await fetchAgentOptions('codex')
  const cached = await fetchAgentOptions('codex')

  expect(options.default_model).toBe('gpt-5.5')
  expect(cached).toBe(options)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test('activity watch helper updates the multiplexed session without reopening SSE', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/activity/watch')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({
      client_id: 'browser-one',
      session_id: 'sess_2',
      include_debug: true,
    })
    return jsonResponse({ connected: true, session_id: 'sess_2' })
  })
  vi.stubGlobal('fetch', fetchMock)

  await expect(watchSessionActivity('browser-one', 'sess_2', true)).resolves.toEqual({
    connected: true,
    session_id: 'sess_2',
  })
})

test('submit message posts codex agent options when provided', async () => {
  const agentOptions = {
    codex: {
      model: 'gpt-5.5',
      reasoning_effort: 'xhigh',
      fast_mode: true,
      planning_mode: true,
      service_tier: 'priority',
    },
  }
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1/messages')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(JSON.stringify({ content: 'Hello', agent_options: agentOptions }))
    return jsonResponse({ session_id: 'sess_1', status: 'running' })
  })
  vi.stubGlobal('fetch', fetchMock)

  const response = await submitMessage('sess_1', 'Hello', agentOptions)

  expect(response.status).toBe('running')
})

test('submit message posts image attachments when provided', async () => {
  const attachments = [
    {
      name: 'diagram.png',
      media_type: 'image/png',
      data_url: 'data:image/png;base64,aGVsbG8=',
      size_bytes: 5,
    },
  ]
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1/messages')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(JSON.stringify({
      content: '',
      attachments,
      client_submission_id: 'client-submit-1',
    }))
    return jsonResponse({ session_id: 'sess_1', status: 'running' })
  })
  vi.stubGlobal('fetch', fetchMock)

  const response = await submitMessage('sess_1', '', undefined, attachments, false, [], 'client-submit-1')

  expect(response.status).toBe('running')
})

test('submit message can request server queueing', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1/messages')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(JSON.stringify({ content: 'Next', queue: true }))
    return jsonResponse({
      session_id: 'sess_1',
      status: 'running',
      accepted_as: 'queued',
      queued_message: {
        id: 'queue_1',
        session_id: 'sess_1',
        seq: 1,
        content: 'Next',
        created_at: '2026-06-12T16:00:00Z',
      },
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const response = await submitMessage('sess_1', 'Next', undefined, [], true)

  expect(response.accepted_as).toBe('queued')
  expect(response.queued_message?.content).toBe('Next')
})

test('session skills and structured submission use the skill API contract', async () => {
  const skill = {
    name: 'openai-docs',
    description: 'Use official OpenAI documentation.',
    display_name: 'OpenAI Docs',
    short_description: 'Official product guidance',
    brand_color: '#10A37F',
    path: '/skills/user/openai-docs/SKILL.md',
    scope: 'user' as const,
    enabled: true,
  }
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === '/api/sessions/sess_1/skills?refresh=true') {
      expect(init?.method).toBeUndefined()
      return jsonResponse({ skills: [skill], errors: [] })
    }
    if (String(url) === '/api/sessions/sess_1/messages') {
      expect(init?.method).toBe('POST')
      expect(init?.body).toBe(
        JSON.stringify({
          content: 'Use the docs',
          skills: [{ name: skill.name, path: skill.path }],
        }),
      )
      return jsonResponse({ session_id: 'sess_1', status: 'running' })
    }
    throw new Error(`unexpected URL ${String(url)}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  const catalog = await fetchSessionSkills('sess_1', true)
  const response = await submitMessage('sess_1', 'Use the docs', undefined, [], false, [
    { name: skill.name, path: skill.path },
  ])

  expect(catalog.skills).toEqual([skill])
  expect(response.status).toBe('running')
})

test('queued message helpers use session queue endpoints', async () => {
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === '/api/sessions/sess_1/queued-messages') {
      expect(init?.method).toBeUndefined()
      return jsonResponse({
        messages: [
          {
            id: 'queue_1',
            session_id: 'sess_1',
            seq: 1,
            content: 'Next',
            created_at: '2026-06-12T16:00:00Z',
          },
        ],
      })
    }
    if (String(url) === '/api/sessions/sess_1/queued-messages/queue_1') {
      expect(init?.method).toBe('DELETE')
      return jsonResponse({
        id: 'queue_1',
        session_id: 'sess_1',
        seq: 1,
        content: 'Next',
        created_at: '2026-06-12T16:00:00Z',
      })
    }
    throw new Error(`unexpected URL ${String(url)}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  const response = await fetchQueuedMessages('sess_1')
  const cached = await fetchQueuedMessages('sess_1')
  const removed = await removeQueuedMessage('sess_1', 'queue_1')

  expect(response.messages).toHaveLength(1)
  expect(cached.messages).toHaveLength(1)
  expect(fetchMock.mock.calls.filter(([url]) => String(url) === '/api/sessions/sess_1/queued-messages')).toHaveLength(1)
  expect(removed.id).toBe('queue_1')
})

test.each([true, false])('queue removal invalidates the cached list even if its response is lost (success: %s)', async (success) => {
  const queueURL = '/api/sessions/sess_1/queued-messages'
  const message = { id: 'queue_1', session_id: 'sess_1', seq: 1, content: 'Next', created_at: '2026-09-08T12:00:00Z' }
  let messages = [message]
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'DELETE') {
      messages = []
      if (!success) throw new TypeError('Failed to fetch')
      return jsonResponse(message)
    }
    return jsonResponse({ messages })
  })
  vi.stubGlobal('fetch', fetchMock)
  expect((await fetchQueuedMessages('sess_1')).messages).toEqual([message])
  const removal = removeQueuedMessage('sess_1', message.id)
  if (success) await removal
  else await expect(removal).rejects.toThrow('Failed to fetch')
  expect((await fetchQueuedMessages('sess_1')).messages).toEqual([])
  expect(fetchMock.mock.calls.filter(([url]) => url === queueURL)).toHaveLength(2)
})

test('answer user input posts selected answers', async () => {
  const answers = {
    question_test: {
      answers: ['Beta'],
    },
  }
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toBe('/api/sessions/sess_1/requests/call_test/answer')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(JSON.stringify({ answers }))
    return jsonResponse({
      session_id: 'sess_1',
      request_id: 'call_test',
      status: 'answered',
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const response = await answerUserInput('sess_1', 'call_test', answers)

  expect(response.status).toBe('answered')
})

test('agent type validation only accepts known agents', () => {
  expect(isAgentType('fake')).toBe(true)
  expect(isAgentType('codex')).toBe(true)
  expect(isAgentType('claude')).toBe(true)
  expect(isAgentType('opencode')).toBe(true)
  expect(isAgentType('pi')).toBe(true)
  expect(isAgentType('other')).toBe(false)
})

test('host API helpers use the session host endpoints', async () => {
  const status = {
    session_id: 'sess_1',
    config: { path: '.gorchestra/host.yaml', present: true, valid: true, stale: false, errors: [] },
    runtime: { status: 'stopped' },
    services: [],
    log_cursor: 0,
  }
  const expectedPosts = new Set(['validate', 'start', 'stop', 'restart', 'check'])
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url)
    if (path === '/api/sessions/sess_1/host') {
      expect(init?.method).toBeUndefined()
      return jsonResponse(status)
    }
    if (path === '/api/sessions/sess_1/host/logs?after_seq=4&limit=200&service=web') {
      expect(init?.method).toBeUndefined()
      return jsonResponse({ chunks: [], first_seq: 0, last_seq: 0, truncated: false })
    }
    const action = path.slice('/api/sessions/sess_1/host/'.length)
    if (expectedPosts.has(action)) {
      expect(init?.method).toBe('POST')
      return jsonResponse(status)
    }
    throw new Error(`unexpected URL ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  await getHostStatus('sess_1')
  await validateHost('sess_1')
  await startHost('sess_1')
  await stopHost('sess_1')
  await restartHost('sess_1')
  await checkHost('sess_1')
  await listHostLogs('sess_1', { afterSeq: 4, limit: 200, service: 'web' })

  expect(hostLogStreamURL('sess_1', 4, 'web')).toBe(
    '/api/sessions/sess_1/host/logs/stream?after_seq=4&service=web',
  )
})

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('agent availability distinguishes unknown catalogs from no supported providers', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ agents: [
      { type: 'claude', available: false, error: 'Missing' },
      { type: 'codex', available: true },
      { type: 'unrecognized', available: true },
    ] }))
    .mockResolvedValueOnce(jsonResponse({ agents: [] }))
    .mockResolvedValueOnce(jsonResponse({}))
  vi.stubGlobal('fetch', fetch)
  expect(await listAgents()).toEqual([
    { type: 'claude', available: false, error: 'Missing' },
    { type: 'codex', available: true },
  ])
  expect(await listAgents()).toEqual([])
  await expect(listAgents()).rejects.toThrow('Agent availability is unknown')
  expect(fetch.mock.calls.every(([url]) => url === '/api/agents')).toBe(true)
})

test('a failed detail lookup preserves the created session ID without another POST', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ session_id: 'created' }))
    .mockResolvedValueOnce(new Response('', { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  const result = createSession({ agent_type: 'codex' })
  await expect(result).rejects.toBeInstanceOf(CreatedSessionLoadError)
  await expect(result).rejects.toMatchObject({ sessionID: 'created' })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/sessions', '/api/sessions/created'])
})

test.each([
  ['5xx', () => Promise.resolve(new Response('{"error":"Unavailable"}', { status: 503 }))],
  ['transport failure', () => Promise.reject(new TypeError('Connection lost'))],
  ['malformed JSON', () => Promise.resolve(new Response('{', { status: 201 }))],
  ['null response', () => Promise.resolve(jsonResponse(null))],
  ['missing ID', () => Promise.resolve(jsonResponse({}))],
  ['blank ID', () => Promise.resolve(jsonResponse({ session_id: '   ' }))],
  ['non-string ID', () => Promise.resolve(jsonResponse({ session_id: 42 }))],
])('holds a creation POST with %s and no known session ID', async (_, respond) => {
  const fetch = vi.fn(respond)
  vi.stubGlobal('fetch', fetch)
  await expect(createSession({ agent_type: 'codex' })).rejects.toBeInstanceOf(UncertainSessionCreationError)
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/sessions', expect.objectContaining({ method: 'POST' }))
})

test('creation validation errors preserve their status and message', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('{"error":"Invalid workspace"}', { status: 400 }))
  vi.stubGlobal('fetch', fetch)
  const result = createSession({ agent_type: 'codex' })
  await expect(result).rejects.toBeInstanceOf(APIError)
  await expect(result).rejects.toMatchObject({ status: 400, message: 'Invalid workspace' })
  expect(fetch).toHaveBeenCalledTimes(1)
})
