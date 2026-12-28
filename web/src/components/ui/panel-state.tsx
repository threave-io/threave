import type { ReactNode } from 'react'
import { CircleAlert, Loader2, WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'

type Props = {
  kind: 'loading' | 'empty' | 'offline' | 'error'
  title: string
  children?: ReactNode
  action?: ReactNode
  className?: string
}

export function PanelState({ kind, title, children, action, className }: Props) {
  const Icon = { loading: Loader2, empty: null, offline: WifiOff, error: CircleAlert }[kind]
  return (
    <section
      className={cn('flex size-full min-h-0 flex-col items-center justify-center gap-2 overflow-auto p-6 text-center', className)}
      role={kind === 'loading' ? 'status' : undefined}
    >
      {Icon && (
        <Icon
          className={cn('mb-1 size-5 text-muted-foreground', kind === 'loading' && 'motion-safe:animate-spin', kind === 'error' && 'text-destructive')}
          aria-hidden="true"
        />
      )}
      <h2 className="text-(length:--text-session) font-semibold">{title}</h2>
      {children && (
        <p role={kind === 'error' ? 'alert' : undefined} className={cn('max-w-sm text-sm text-muted-foreground', kind === 'error' && 'text-destructive')}>
          {children}
        </p>
      )}
      {action}
    </section>
  )
}
