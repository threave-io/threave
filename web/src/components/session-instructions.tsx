import { ArrowUpRight, ChevronDown, Loader2, Pin, X } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import type { SessionInstruction } from '@/lib/api'
import { formatTokenCount } from '@/lib/token-count'
import { cn } from '@/lib/utils'

type Props = {
  instructions: SessionInstruction[]
  pendingSeq?: number
  disabled: boolean
  onJump?: (messageSeq: number) => void
  onRemove: (messageSeq: number) => void
}

export function SessionInstructions({ instructions, pendingSeq, disabled, onJump, onRemove }: Props) {
  const [expanded, setExpanded] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const listID = useId()
  const ordered = [...instructions].sort((a, b) => a.pin_seq - b.pin_seq)
  if (ordered.length === 0) return null

  const approximateTokens = formatTokenCount(ordered.reduce((sum, instruction) =>
    sum + Math.ceil(instruction.text.length / 4), 0))

  return (
    <section aria-label="Pinned instructions" className="mx-3 shrink-0 rounded-lg border border-border/85 bg-surface/95 shadow-sm backdrop-blur">
      <button
        ref={toggleRef}
        type="button"
        aria-expanded={expanded}
        aria-controls={listID}
        aria-label={`Pinned instructions (${ordered.length})`}
        onClick={() => setExpanded((current) => !current)}
        className="flex min-h-9 w-full min-w-0 items-center gap-2 rounded-lg px-3 text-left text-xs hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      >
        <Pin className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span className="shrink-0 font-medium">Pinned instructions <span className="text-muted-foreground">({ordered.length})</span></span>
        {!expanded ? <span className="min-w-0 truncate text-muted-foreground">{ordered[0].text}</span> : null}
        <ChevronDown className={cn('ml-auto size-3.5 shrink-0 text-muted-foreground', expanded && 'rotate-180')} aria-hidden="true" />
      </button>
      <div id={listID} hidden={!expanded}>
        {expanded ? <>
        <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 border-t border-border/70 px-3 py-1.5 text-xs text-muted-foreground">
          <p>Included with each new turn.</p>
          <p>Approximately {approximateTokens} tokens</p>
        </div>
        <ul className="max-h-[min(14rem,30dvh)] divide-y divide-border/70 overflow-y-auto overscroll-contain px-3 pb-1">
          {ordered.map((instruction) => (
            <li key={instruction.message_seq} className="flex items-start gap-2 py-1.5">
              <p className="min-w-0 flex-1 whitespace-pre-wrap py-1.5 text-xs leading-relaxed [overflow-wrap:anywhere]">{instruction.text}</p>
              <div className="flex shrink-0 items-center">
                {onJump ? (
                  <button
                    type="button"
                    aria-label={`Jump to message ${instruction.message_seq}`}
                    title="Jump to message"
                    className={actionClassName}
                    onClick={() => {
                      setExpanded(false)
                      toggleRef.current?.focus()
                      onJump(instruction.message_seq)
                    }}
                  >
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={`Remove pinned instruction from message ${instruction.message_seq}`}
                  title="Remove pinned instruction"
                  className={actionClassName}
                  aria-busy={pendingSeq === instruction.message_seq}
                  disabled={disabled}
                  onClick={() => onRemove(instruction.message_seq)}
                >
                  {pendingSeq === instruction.message_seq ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <X className="size-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </li>
          ))}
        </ul>
        </> : null}
      </div>
    </section>
  )
}

const actionClassName = 'inline-flex size-8 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50 pointer-coarse:size-11'
