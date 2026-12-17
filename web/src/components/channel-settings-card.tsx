import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

type Props = {
  title: string
  state?: string
  busy: boolean
  error: string
  onRefresh?: () => void
  children: ReactNode
}

export function ChannelSettingsCard({ title, state, busy, error, onRefresh, children }: Props) {
  return <section aria-label={title} className="min-w-0 space-y-4 rounded-lg border border-border/80 bg-surface-muted/25 p-3 sm:p-4">
    <header className="flex flex-wrap items-center gap-2">
      <h2 className="font-medium">{title}</h2>
      {state && <Badge className="capitalize" variant={state === 'connected' ? 'success' : state === 'failed' ? 'destructive' : 'outline'}>{state}</Badge>}
      {onRefresh && <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Refresh ${title} status`} disabled={busy} onClick={onRefresh}>Refresh</Button>}
    </header>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!state && !error && <p role="status" className="text-muted-foreground">Loading {title} connection…</p>}
    {children}
  </section>
}
