import { FileText, Folder, Search } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { listSessionFiles, searchSessionFiles, type WorkspaceEntry } from '@/lib/api'

type Row = Pick<WorkspaceEntry, 'name' | 'path' | 'type'>
export function FileReferencePicker({ sessionID, initialPath, onPick, onClose }: {
  sessionID: string
  initialPath: string
  onPick: (path: string) => void
  onClose: () => void
}) {
  const [directory, setDirectory] = useState(initialPath)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [result, setResult] = useState<{ root: string; rows: Row[]; error?: string }>()
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const term = query.trim()
  const parent = directory.split('/').slice(0, -1).join('/')

  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const data = term
          ? await searchSessionFiles(sessionID, term, '', { pathsOnly: true, signal: controller.signal })
          : await listSessionFiles(sessionID, directory)
        if (controller.signal.aborted) return
        const rows: Row[] = 'entries' in data ? [...data.entries] : data.results
        if (!term && directory) rows.unshift({ name: '..', path: parent, type: 'directory' })
        setResult({ root: data.root_path, rows })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ root: '', rows: [], error: String(error) })
      }
    }, term ? 150 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [sessionID, directory, parent, term])

  useEffect(() => {
    document.getElementById(id + index)?.scrollIntoView?.({ block: 'nearest' })
  }, [id, index, result])

  function navigate(path: string) {
    setDirectory(path)
    setQuery('')
    setResult(undefined)
    setIndex(0)
    input.current?.focus()
  }

  function select(row: Row) {
    if (row.type === 'directory') navigate(row.path)
    else if (result?.root) onPick(result.root.replace(/\/$/, '') + '/' + row.path)
  }

  const rows = result?.rows ?? []
  return (
    <div role="dialog" aria-label="Reference a file"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onClose() }}
      className="absolute bottom-full left-0 z-50 mb-2 w-full max-w-md overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl">
      <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
        <Search className="size-4 text-muted-foreground" />
        <input autoFocus ref={input} role="combobox" aria-label="Search workspace" placeholder="Search workspace…"
          aria-expanded aria-controls={id} aria-activedescendant={rows[index] ? id + index : undefined}
          className="min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm" value={query}
          onChange={(event) => {
            if (event.target.value.trim() !== term) { setResult(undefined); setIndex(0) }
            setQuery(event.target.value)
          }}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') { event.preventDefault(); onClose() }
            if (event.key === 'Backspace' && !query && directory) { event.preventDefault(); navigate(parent) }
            if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey && rows[index])) {
              event.preventDefault()
              if (rows[index]) select(rows[index])
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              if (rows.length) setIndex((index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
            }
          }} />
      </div>
      <div className="truncate px-3 pt-2 text-xs text-muted-foreground">{term ? 'Workspace results' : directory || 'Workspace'}</div>
      <div role="listbox" id={id} aria-label="Workspace files" className="max-h-[min(18rem,32dvh)] overflow-y-auto p-1">
        {!rows.length && <div role="status" className="p-2 text-sm">{!result ? 'Loading…' : result.error || 'No files found'}</div>}
        {rows.map((row, i) => (
          <button type="button" key={row.path} id={id + i} role="option" aria-selected={index === i} tabIndex={-1}
            className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
            onMouseDown={(event) => event.preventDefault()} onMouseMove={() => setIndex(i)} onClick={() => select(row)}>
            {row.type === 'directory' ? <Folder className="size-4 shrink-0" /> : <FileText className="size-4 shrink-0" />}
            <span className="min-w-0 truncate">{row.name}{term && <small className="block truncate text-muted-foreground">{row.path}</small>}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
