import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkspaceFileBrowser } from './workspace-files'
import type { Session } from '@/lib/api'
import { PromptComposer } from './prompt-composer'
import { FileDirectory, displayDraft, fileLink } from '@/lib/file-references'
import { clearAPIRequestCachesForTest } from '@/lib/api'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  clearAPIRequestCachesForTest()
})

function setup(running = false) {
  const user = userEvent.setup()
  const onSubmit = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined)
  const requests: URL[] = []
  const file = (path: string) => ({ path, name: path.split('/').pop(), type: 'file' })
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input, location.href)
    requests.push(url)
    const path = url.searchParams.get('path') || ''
    return Response.json({
      messages: [], skills: [], errors: [], models: [], collaboration_modes: [], root_path: '/repo', path,
      ...(url.pathname.endsWith('/search')
        ? { results: [file('lib/a.ts'), file('other/a.ts')] }
        : { entries: path ? [file('src/a.ts')] : [{ name: 'src', path: 'src', type: 'directory' }] }),
    })
  }))
  const view = <FileDirectory.Provider value={{ current: { sessionID: 's1', path: 'src' } }}>
    <PromptComposer sessionStatus={running ? 'running' : 'idle'} agentType="codex" steeringRunID="run1" sessionID="s1" disabled={false} disabledReason="" onSubmit={onSubmit} />
  </FileDirectory.Provider>
  return { user, onSubmit, requests, view, ...render(view) }
}

test('starts in the minibar directory, searches globally and submits the selected Markdown link', async () => {
  const { user, requests, onSubmit, rerender } = setup()
  rerender(<FileDirectory.Provider value={{ current: { sessionID: '', path: '' } }}>
    <WorkspaceFileBrowser session={{ id: 's1', workspace_path: '/repo' } as Session} refreshKey={0} />
    <PromptComposer sessionID="s1" disabled={false} disabledReason="" onSubmit={onSubmit} />
  </FileDirectory.Provider>)
  await user.click(await screen.findByRole('button', { name: 'src' }))
  await screen.findByRole('button', { name: 'a.ts' })
  requests.length = 0
  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, 'Review @')
  expect(await screen.findByRole('combobox', { name: 'Search workspace' })).toHaveFocus()
  await screen.findByRole('option', { name: 'a.ts' })
  expect(requests.some(url => url.searchParams.get('path') === 'src')).toBe(true)
  await user.keyboard('a.ts')
  await screen.findByText('other/a.ts')
  const query = requests.find(url => url.pathname.endsWith('/search'))!.searchParams
  expect(query.get('mode')).toBe('paths')
  expect(query.has('path')).toBe(false)
  await user.keyboard('{ArrowDown}{ArrowUp}{ArrowDown}{Enter}')
  expect(onSubmit).not.toHaveBeenCalled()
  await waitFor(() => expect(prompt).toHaveFocus())
  expect(prompt).toHaveValue('Review @a.ts')
  expect(screen.getByTestId('inline-file-chip')).toHaveAttribute('data-file-path', '/repo/other/a.ts')
  await user.keyboard(' now{Enter}')
  expect(onSubmit.mock.calls.at(0)?.at(0)).toBe('Review [@a.ts](/repo/other/a.ts) now')
})

test('Tab opens the highlighted folder and completes the highlighted file without submitting', async () => {
  const { user, onSubmit } = setup()
  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, 'Review @')
  await screen.findByRole('option', { name: '..' })
  await user.tab()
  await screen.findByRole('option', { name: 'src' })
  expect(screen.getByRole('combobox', { name: 'Search workspace' })).toHaveFocus()
  await user.keyboard('a.ts')
  await screen.findByText('other/a.ts')
  await user.keyboard('{ArrowDown}')
  await user.tab()
  await waitFor(() => expect(prompt).toHaveFocus())
  expect(prompt).toHaveValue('Review @a.ts')
  expect(screen.getByTestId('inline-file-chip')).toHaveAttribute('data-file-path', '/repo/other/a.ts')
  expect(onSubmit).not.toHaveBeenCalled()
})

test('browses folders, restores a draft and removes a whole tag', async () => {
  const { user, view, unmount } = setup()
  await user.type(screen.getByLabelText('Prompt'), 'me@example.org @')
  await screen.findByRole('option', { name: '..' })
  await user.keyboard('{Backspace}')
  await screen.findByRole('option', { name: 'src' })
  await user.keyboard('{Enter}')
  await user.click(await screen.findByRole('option', { name: 'a.ts' }))
  await waitFor(() => expect(screen.getByLabelText('Prompt')).toHaveFocus())
  unmount()
  render(view)
  expect(screen.getByTestId('inline-file-chip')).toHaveAttribute('data-file-path', '/repo/src/a.ts')
  const prompt = screen.getByLabelText('Prompt')
  await user.click(prompt)
  await user.keyboard('{End}{Backspace}')
  expect(prompt).toHaveValue('me@example.org ')
  await user.keyboard('@{Escape}')
  await waitFor(() => expect(prompt).toHaveFocus())
  expect(prompt).toHaveValue('me@example.org @')
})

test('edits preserve distinct destinations for duplicate labels and special characters', () => {
  const first = fileLink('/repo/a/test [1](x)#.ts')
  const second = fileLink('/repo/b/test [1](x)#.ts')
  const draft = displayDraft(first + ' ' + second)
  expect(draft.text).toBe('@test [1](x)#.ts @test [1](x)#.ts')
  expect(draft.edit(draft.text.slice(draft.tags[1].start), 0)).toBe(second)
  expect(draft.edit('see ' + draft.text, 4)).toBe('see ' + first + ' ' + second)
})

test.each(['queue', 'steer'])('keeps Markdown when using %s', async (mode) => {
  const { user, onSubmit } = setup(true)
  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, '@')
  await user.click(await screen.findByRole('option', { name: 'a.ts' }))
  await waitFor(() => expect(prompt).toHaveFocus())
  await user.keyboard(mode === 'queue' ? '{Control>}{Shift>}{Enter}{/Shift}{/Control}' : '{Enter}')
  const args = onSubmit.mock.calls[0]
  expect(args[0]).toBe('[@a.ts](/repo/src/a.ts)')
  expect(args[3]).toBe(mode === 'queue')
  if (mode === 'steer') expect(args[6]).toBe('run1')
})

test('restores the compact tag after a failed send', async () => {
  const { user, onSubmit } = setup()
  onSubmit.mockRejectedValueOnce(new Error('offline'))
  const prompt = screen.getByLabelText('Prompt')
  await user.type(prompt, '@')
  await user.click(await screen.findByRole('option', { name: 'a.ts' }))
  await waitFor(() => expect(prompt).toHaveFocus())
  await user.keyboard('{Enter}')
  await waitFor(() => expect(prompt).toHaveValue('@a.ts'))
  expect(screen.getByTestId('inline-file-chip')).toHaveAttribute('data-file-path', '/repo/src/a.ts')
})
