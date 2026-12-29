import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { sessionDescendants, type Session } from '@/lib/api'
import { reviewSubagents } from '@/lib/subagent-review'
import type { SubagentAction } from './session-list'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'

type Props = {
  parent: Session
  action: SubagentAction
  offline: boolean
  onClose: () => void
  onRead: (id: string, seq: number) => Promise<void>
  onArchive: (parent: string, id: string, seq: number) => Promise<void>
  onRefresh: () => Promise<boolean>
}

export function SubagentDialog({ parent, action, offline, onClose, onRead, onArchive, onRefresh }: Props) {
  const archive = action === 'archive'
  const [review, setReview] = useState<ReturnType<typeof reviewSubagents>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [results, setResults] = useState<Map<string, string>>()
  const started = useRef(false)
  const active = useRef(false)
  const disconnected = useRef(false)
  useLayoutEffect(() => {
    if (offline && started.current) disconnected.current = true
  }, [offline])

  useEffect(() => {
    const controller = new AbortController()
    active.current = true
    sessionDescendants(parent.id, controller.signal)
      .then(children => reviewSubagents(parent.id, children, archive))
      .then(rows => { if (!controller.signal.aborted) setReview(rows) })
      .catch(reason => { if (!controller.signal.aborted) setError(String(reason)) })
    return () => {
      active.current = false
      controller.abort()
    }
  }, [archive, parent.id])

  const eligible = review?.filter(row => !row.issue) ?? []
  // Keep failed writes visible without changing the reviewed execution order.
  const displayed = [...(review ?? [])].sort((a, b) =>
    Number(results?.has(b.id) ?? false) - Number(results?.has(a.id) ?? false)
    || Number(Boolean(a.issue)) - Number(Boolean(b.issue)))
  async function confirm() {
    if (started.current || offline || !eligible.length) return
    started.current = true
    setBusy(true)
    const failures = new Map<string, string>()
    const blocked = new Set<string>()
    for (const row of eligible) {
      if (!active.current) return
      try {
        if (disconnected.current) throw new Error('Skipped after disconnect.')
        if (archive) {
          if (blocked.has(row.id)) throw new Error('A nested archive was not confirmed.')
          await onArchive(row.parent, row.id, row.seq)
        } else {
          await onRead(row.id, row.seq)
        }
      } catch (reason) {
        failures.set(row.id, reason instanceof Error ? reason.message : String(reason))
        blocked.add(row.parent)
      }
      setProgress(value => value + 1)
    }
    if (archive && !await onRefresh().catch(() => false)) {
      setError('Could not refresh sessions. Reload to check archive status.')
    }
    setResults(failures)
    setBusy(false)
    if (!archive && !failures.size) onClose()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogContent showClose={!busy} className="max-h-[90dvh] grid-cols-1 overflow-y-auto p-4 sm:p-6">
        <DialogHeader className="pr-5">
          <DialogTitle>{results ? (archive ? 'Archive results' : 'Read results') : archive ? 'Archive all subagents?' : 'Mark all subagents as read?'}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            Includes nested subagents. The parent <strong>{parent.title || parent.id}</strong> stays unchanged.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">{archive
          ? 'Archiving keeps history and files, removes pins, stops hosted previews, pauses schedules and cancels queued scheduled work. Running sessions, pending requests and their ancestors are skipped.'
          : 'Marks the listed results as read across devices. Newer results stay unread. Approvals, questions and failures remain visible.'}</p>
        <p role="status" className="text-sm font-medium">
          {busy ? `Processing ${progress} of ${eligible.length}…`
            : results ? `${eligible.length - results.size} ${archive ? 'archived' : 'marked as read'} · ${results.size} unconfirmed`
            : review ? `${eligible.length} to ${archive ? 'archive' : 'mark as read'} · ${review.length - eligible.length} skipped`
            : !error && 'Checking subagents…'}
        </p>
        {review?.length ? <ul className="max-h-[32dvh] divide-y divide-border overflow-y-auto text-sm" tabIndex={0} aria-label="Subagents">
          {displayed.map(row => (
            <li key={row.id} className="flex flex-wrap justify-between gap-x-3 py-1.5 wrap-anywhere">
              <span title={row.id}>{row.title}</span>
              <span className={results?.has(row.id) ? 'text-destructive' : 'text-xs text-muted-foreground self-center'}>
                {row.issue ?? results?.get(row.id) ?? (results ? (archive ? 'Archived' : 'Read') : (archive ? 'Archive' : 'Mark as read'))}
              </span>
            </li>
          ))}
        </ul> : null}
        {(error || offline) && <p role="alert" className="text-sm text-destructive">{error || 'Offline. Reconnect to continue.'}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>{results || error || review && !eligible.length ? 'Done' : 'Cancel'}</Button>
          {!results && eligible.length > 0 && (
            <Button variant={archive ? 'destructive' : 'default'} disabled={busy || offline} onClick={() => void confirm()}>
              {archive ? 'Archive' : 'Mark as read'} ({eligible.length})
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
