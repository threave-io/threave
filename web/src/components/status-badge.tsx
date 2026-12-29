import { Circle, CircleX, LoaderCircle, MessageCircleQuestion, ShieldQuestion } from 'lucide-react'
import type { SessionStatus } from '@/lib/api'
import type { SessionAttention } from '@/lib/session-attention'
import { cn } from '@/lib/utils'

type Props = {
  status: SessionStatus
  className?: string
  attention?: SessionAttention | null
  hasError?: boolean
}

export function StatusBadge({ status, className, attention = null, hasError = false }: Props) {
  const label = statusBadgeLabel(status, attention, hasError)

  const Icon = hasError ? CircleX : attention === 'pending-permission' ? ShieldQuestion
    : attention === 'pending-input' ? MessageCircleQuestion
      : status === 'failed' ? CircleX : status === 'running' ? LoaderCircle : Circle
  return (
    <span
      aria-label={label}
      role="img"
      title={label}
      className={cn('grid place-items-center', className)}
      data-state={hasError ? 'error' : attention ?? status}
    >
      <Icon
        aria-hidden="true"
        className={Icon === LoaderCircle ? 'motion-safe:animate-spin' : undefined}
        strokeWidth={Icon === LoaderCircle ? 2.5 : 1.8}
      />
    </span>
  )
}

function statusBadgeLabel(status: SessionStatus, attention: SessionAttention | null, hasError: boolean) {
  if (hasError) return 'Session has an error'
  if (attention === 'pending-permission') return 'Session pending approval'
  if (attention === 'pending-input') return 'Session pending user input'
  if (attention === 'unseen-idle') return 'Session has unseen results'
  return `Session status: ${status}`
}
