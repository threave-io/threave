import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WorkspaceFileContentView } from '@/components/workspace-files'
import type { WorkspaceFileContent } from '@/lib/api'

const mermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}))

vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => <textarea aria-label="File editor" value={value} onChange={(event) => onChange(event.target.value)} />,
}))

vi.mock('mermaid', () => ({
  default: mermaidMocks,
}))

beforeEach(() => {
  window.localStorage.clear()
  mermaidMocks.initialize.mockReset()
  mermaidMocks.render.mockReset()
  mermaidMocks.render.mockImplementation((id: string) =>
    Promise.resolve({ svg: `<svg data-testid="rendered-mermaid" id="${id}"></svg>` }),
  )
})

test('unsaved file edits survive offline transitions and remount', () => {
  const file = { ...markdownFile('original'), name: 'notes.txt', path: 'notes.txt', media_type: 'text/plain' }
  const props = { sessionID: 'session', file, resolvedTheme: 'dark' as const, onFileSaved: vi.fn() }
  const view = render(<WorkspaceFileContentView {...props} />)
  fireEvent.change(screen.getByLabelText('File editor'), { target: { value: 'unsaved edits' } })
  view.rerender(<WorkspaceFileContentView {...props} offline />)
  expect(screen.getByLabelText('File editor')).toHaveValue('unsaved edits')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  view.unmount()
  render(<WorkspaceFileContentView {...props} />)
  expect(screen.getByLabelText('File editor')).toHaveValue('unsaved edits')
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
})

test('renders a linked README screenshot and opens the linked workspace file', () => {
  const alt = 'OpenDAC emulator showing Midnight Train on Now Playing with WAV bitrate, playback bars, and progress'
  renderFile(`[![${alt}](docs/simulator/emulator.png)](sim/README.md)`)

  const image = screen.getByRole('img', { name: alt })
  expect(image).toHaveAttribute('src', '/api/sessions/session-1/files/raw?path=docs%2Fsimulator%2Femulator.png')
  expect(image.closest('a')).toHaveAttribute('href', '/sessions/session-1/files/sim%2FREADME.md')
})

test('resolves nested Markdown images and preserves remote URLs', () => {
  renderWorkspaceFile({
    ...markdownFile('![Local](../images/my%20file.png?v=2) ![Remote](https://example.com/img.png) ![Outside](../../../outside.png)'),
    path: 'docs/sim/README.md',
  })
  expect(screen.getByAltText('Local')).toHaveAttribute('src', '/api/sessions/session-1/files/raw?path=docs%2Fimages%2Fmy+file.png')
  expect(screen.getByAltText('Remote')).toHaveAttribute('src', 'https://example.com/img.png')
  expect(screen.getByAltText('Outside')).not.toHaveAttribute('src')
})

test('renders Mermaid fences as diagrams with strict security', async () => {
  renderFile('# Architecture\n\n```mermaid\nflowchart LR\n  api --> db\n```\n\n```ts\nconst value = 1\n```')

  expect(screen.getByText('Rendering diagram')).toBeInTheDocument()
  expect(await screen.findByRole('img', { name: 'Mermaid diagram' })).toContainElement(
    screen.getByTestId('rendered-mermaid'),
  )
  expect(mermaidMocks.render).toHaveBeenCalledWith(expect.stringMatching(/^gorchestra-mermaid-\d+$/), 'flowchart LR\n  api --> db')
  expect(mermaidMocks.initialize).toHaveBeenCalledWith(
    expect.objectContaining({
      securityLevel: 'strict',
      startOnLoad: false,
      suppressErrorRendering: true,
      theme: 'dark',
    }),
  )
  expect(screen.getByText('const value = 1')).toBeInTheDocument()
})

test('uses a unique Mermaid render ID for every diagram', async () => {
  renderFile('```mermaid\ngraph TD\n  a --> b\n```\n\n```mermaid\ngraph TD\n  c --> d\n```')

  await waitFor(() => expect(mermaidMocks.render).toHaveBeenCalledTimes(2))
  const firstID = mermaidMocks.render.mock.calls[0]?.[0]
  const secondID = mermaidMocks.render.mock.calls[1]?.[0]
  expect(firstID).not.toBe(secondID)
})

test('re-renders Mermaid diagrams when the application theme changes', async () => {
  const file = markdownFile('```mermaid\nsequenceDiagram\n  Client->>Server: Request\n```')
  const view = render(
    <WorkspaceFileContentView
      sessionID="session-1"
      file={file}
      resolvedTheme="dark"
      onFileSaved={() => undefined}
    />,
  )

  await waitFor(() => expect(mermaidMocks.render).toHaveBeenCalledTimes(1))
  expect(mermaidMocks.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'dark' }))

  view.rerender(
    <WorkspaceFileContentView
      sessionID="session-1"
      file={file}
      resolvedTheme="light"
      onFileSaved={() => undefined}
    />,
  )

  await waitFor(() => expect(mermaidMocks.render).toHaveBeenCalledTimes(2))
  expect(mermaidMocks.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'default' }))
})

test('keeps invalid Mermaid source readable', async () => {
  mermaidMocks.render.mockRejectedValueOnce(new Error('Parse error on line 2'))

  renderFile('# Broken diagram\n\n```mermaid\ngraph TD\n  a --\n```')

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Unable to render Mermaid diagram: Parse error on line 2')
  expect(alert.nextElementSibling).toHaveTextContent(/graph TD\s+a --/)
  expect(screen.getByRole('heading', { name: 'Broken diagram' })).toBeInTheDocument()
})

test.each(['page.html', 'page.HTM'])('previews %s in a sandbox and reflects unsaved edits', (name) => {
  const content = '<h1>Original</h1><script>alert(1)</script>'
  renderWorkspaceFile({ ...markdownFile(content), name, path: name, media_type: 'text/html' })

  const frame = screen.getByTitle(`Preview ${name}`)
  expect(frame).toHaveAttribute('sandbox', '')
  expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'")
  expect(frame.getAttribute('srcdoc')).toContain(content)
  expect(screen.queryByText('Original')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  const editor = screen.getByLabelText('File editor')
  expect(editor).toHaveValue(content)
  fireEvent.change(editor, { target: { value: '<p>Draft</p>' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
  expect(screen.getByTitle(`Preview ${name}`).getAttribute('srcdoc')).toContain('<p>Draft</p>')
})

test('resolves HTML gallery images within the session and restricts image requests', () => {
  const content = `<img src="quick.png"><img src="../a%20b.png?v=2"><img src="../../../outside.png">
    <img src="data:image/png;base64,AAAA"><img src="https://example.org/image.png">`
  const path = '.tmp/input/index.html'
  renderWorkspaceFile({ ...markdownFile(content), name: 'index.html', path, media_type: 'text/html' })
  const html = screen.getByTitle(`Preview ${path}`).getAttribute('srcdoc')!
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const endpoint = '/api/sessions/session-1/files/raw'
  expect(doc.querySelector('meta')?.content).toContain(`img-src data: ${location.origin}${endpoint};`)
  expect(Array.from(doc.images, image => image.getAttribute('src'))).toEqual([
    endpoint + '?path=.tmp%2Finput%2Fquick.png',
    endpoint + '?path=.tmp%2Fa+b.png',
    null,
    'data:image/png;base64,AAAA',
    'https://example.org/image.png',
  ])
})

test('shows truncated HTML as read-only source', () => {
  renderWorkspaceFile({ ...markdownFile('<p>Partial'), name: 'page.html', path: 'page.html', truncated: true })
  expect(screen.getByText('<p>Partial')).toBeInTheDocument()
  expect(screen.queryByTitle('Preview page.html')).toBeNull()
})

test('refreshes a clean document in place without leaving source mode', () => {
  const props = { sessionID: 'session', resolvedTheme: 'dark' as const, onFileSaved: vi.fn() }
  const view = render(<WorkspaceFileContentView {...props} file={markdownFile('Original')} />)
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  view.rerender(<WorkspaceFileContentView {...props} file={markdownFile('External change')} />)
  expect(screen.getByLabelText('File editor')).toHaveValue('External change')
})

test('reloads a preview when the image changes at the same URL', () => {
  const file = binaryFile({ name: 'a.png', path: 'a.png', preview_kind: 'image' })
  const props = { sessionID: 'session', resolvedTheme: 'dark' as const, onFileSaved: vi.fn() }
  const view = render(<WorkspaceFileContentView {...props} file={file} />)
  const original = screen.getByRole('img')
  view.rerender(<WorkspaceFileContentView {...props} file={{ ...file, modified_at: '2026-12-20T00:00:00Z' }} />)
  expect(screen.getByRole('img')).not.toBe(original)
})

test('previews images and exposes open and download actions', () => {
  renderWorkspaceFile(
    binaryFile({
      name: 'image one.png',
      path: 'assets/image one.png',
      media_type: 'image/png',
      preview_kind: 'image',
    }),
  )

  expect(screen.getByRole('img', { name: 'image one.png' })).toHaveAttribute(
    'src',
    '/api/sessions/session-1/files/raw?path=assets%2Fimage+one.png',
  )
  expect(screen.getByRole('link', { name: 'Open raw image one.png in new tab' })).toHaveAttribute('target', '_blank')
  expect(screen.getByRole('link', { name: 'Open raw image one.png in new tab' })).toHaveAttribute(
    'href',
    '/api/sessions/session-1/files/raw?path=assets%2Fimage+one.png&raw=1',
  )
  expect(screen.getByRole('link', { name: 'Download image one.png' })).toHaveAttribute(
    'href',
    '/api/sessions/session-1/files/raw?path=assets%2Fimage+one.png&download=1',
  )
  expect(screen.getByRole('link', { name: 'Download image one.png' })).toHaveAttribute('download', 'image one.png')
})

test.each([
  ['audio', 'clip.mp3'],
  ['video', 'clip.mp4'],
  ['pdf', 'notes.pdf'],
] as const)('renders the browser-native %s viewer', (previewKind, name) => {
  renderWorkspaceFile(binaryFile({ name, path: name, media_type: mediaTypeFor(previewKind), preview_kind: previewKind }))

  expect(screen.getByLabelText(`Preview ${name}`)).toHaveAttribute(
    'src',
    `/api/sessions/session-1/files/raw?path=${encodeURIComponent(name)}`,
  )
})

test('shows a browser fallback when an image cannot be decoded', () => {
  renderWorkspaceFile(binaryFile({ name: 'photo.heic', path: 'photo.heic', media_type: 'image/heic', preview_kind: 'image' }))

  fireEvent.error(screen.getByRole('img', { name: 'photo.heic' }))

  expect(screen.getByRole('status')).toHaveTextContent('Preview unavailable in this browser')
  expect(screen.getByRole('link', { name: 'Open raw photo.heic in new tab' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Download photo.heic' })).toBeInTheDocument()
})

test('offers raw and download actions for unsupported binary and text files', () => {
  const view = renderWorkspaceFile(binaryFile({ preview_kind: 'none' }))

  expect(screen.getByText('No inline preview is available for this file type.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open raw archive.bin in new tab' })).toHaveAttribute(
    'href',
    '/api/sessions/session-1/files/raw?path=archive.bin&raw=1',
  )
  expect(screen.getByRole('link', { name: 'Download archive.bin' })).toBeInTheDocument()

  view.rerender(
    <WorkspaceFileContentView
      sessionID="session-1"
      file={markdownFile('# Notes')}
      resolvedTheme="dark"
      onFileSaved={() => undefined}
    />,
  )
  expect(screen.getByRole('link', { name: 'Open raw README.md in new tab' })).toHaveAttribute(
    'href',
    '/api/sessions/session-1/files/raw?path=README.md&raw=1',
  )
  expect(screen.getByRole('link', { name: 'Download README.md' })).toBeInTheDocument()
})

function renderFile(content: string) {
  return renderWorkspaceFile(markdownFile(content))
}

function renderWorkspaceFile(file: WorkspaceFileContent) {
  return render(
    <WorkspaceFileContentView
      sessionID="session-1"
      file={file}
      resolvedTheme="dark"
      onFileSaved={() => undefined}
    />,
  )
}

function binaryFile(overrides: Partial<WorkspaceFileContent> = {}): WorkspaceFileContent {
  return {
    name: 'archive.bin',
    path: 'archive.bin',
    size_bytes: 2048,
    modified_at: '2026-08-12T00:00:00Z',
    content: '',
    encoding: 'binary',
    media_type: 'application/octet-stream',
    preview_kind: 'none',
    truncated: false,
    ...overrides,
  }
}

function mediaTypeFor(previewKind: 'audio' | 'video' | 'pdf') {
  if (previewKind === 'audio') return 'audio/mpeg'
  if (previewKind === 'video') return 'video/mp4'
  return 'application/pdf'
}

function markdownFile(content: string): WorkspaceFileContent {
  return {
    name: 'README.md',
    path: 'README.md',
    size_bytes: content.length,
    modified_at: '2026-08-12T00:00:00Z',
    content,
    encoding: 'utf-8',
    media_type: 'text/markdown',
    preview_kind: 'none',
    truncated: false,
  }
}
