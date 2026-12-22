import { Check, ChevronDown, Search } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

type Choice = { value: string; label: string; shortLabel?: string; description?: string }

export function OptionMenu({
  label,
  value,
  open,
  onOpenChange,
  options,
  disabled,
  onSelect,
  buttonClassName,
  valueClassName,
  menuLayout = 'floating',
}: {
  label: string
  value: string
  open: boolean
  onOpenChange: (open: boolean) => void
  options: Choice[]
  disabled: boolean
  onSelect: (value: string) => void
  buttonClassName?: string
  valueClassName?: string
  menuLayout?: 'floating' | 'inline'
}) {
  const selected = options.find((option) => option.label === value)
  const trigger = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) onOpenChange(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open, onOpenChange])

  function close() {
    onOpenChange(false)
    trigger.current?.focus()
  }

  return (
    <div ref={root} className="relative" onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        event.stopPropagation()
        close()
      }
    }}>
      <button
        ref={trigger}
        title={label === 'Model' ? selected?.value || value : undefined}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => onOpenChange(!open)}
        className={cn(
          'inline-flex h-8 items-center gap-1 rounded-md px-1.5 text-sm font-semibold text-foreground/78 transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50',
          buttonClassName,
        )}
      >
        <span className={cn('max-w-40 truncate', valueClassName)}>
          {selected?.shortLabel ?? value}
        </span>
        <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
      </button>
      {open && (
        <OptionPanel
          label={label}
          value={value}
          inline={menuLayout === 'inline'}
          options={options}
          choose={(next) => {
            onSelect(next)
            close()
          }}
        />
      )}
    </div>
  )
}

function OptionPanel({ label, value, inline, options, choose }: {
  label: string
  value: string
  inline: boolean
  options: Choice[]
  choose: (value: string) => void
}) {
  const id = useId()
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState<number | null>(null)
  const models = label === 'Model'
  const terms = query.toLowerCase().trim().split(/\s+/)
  const groups = new Map<string, Choice[]>()
  for (const option of options) {
    const text = [option.label, option.value, option.description].join(' ').toLowerCase()
    if (!terms.every((term) => text.includes(term))) continue
    const split = models ? option.label.lastIndexOf('/') : -1
    const provider = split < 0 ? '' : option.label.slice(0, split)
    const group = groups.get(provider) ?? []
    group.push(option)
    groups.set(provider, group)
  }
  const matches = Array.from(groups.values()).flat()
  const selected = matches.findIndex((option) => option.label === value)
  const active = Math.min(cursor ?? Math.max(0, selected), matches.length - 1)
  const activeId = active < 0 ? undefined : `${id}-${active}`

  useLayoutEffect(() => {
    if (!inline) search.current?.focus({ preventScroll: true })
  }, [inline])

  useLayoutEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId, query])

  let index = 0
  const placeholder = models ? 'Search models or providers' : `Search ${label.toLowerCase()} levels`
  return (
    <div className={cn(
      'z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl',
      inline ? 'mt-2 max-h-[min(17rem,40dvh)] w-full' :
        'absolute bottom-full left-0 mb-2 max-h-[min(24rem,55dvh)] w-72',
      !inline && models && 'w-[min(24rem,80vw)]',
    )}>
      <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2.5 text-muted-foreground">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <input
          ref={search}
          role="combobox"
          aria-label={placeholder}
          aria-controls={id}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent text-base font-normal text-foreground outline-none placeholder:text-muted-foreground md:text-sm"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setCursor(0)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              event.preventDefault()
              if (matches[active]) choose(matches[active].value)
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              if (matches.length) setCursor((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
            }
          }}
        />
        <span className="text-xs tabular-nums" aria-live="polite">{matches.length}</span>
      </div>
      <div id={id} role="listbox" aria-label={label} className="min-h-0 overflow-y-auto overscroll-contain p-1.5">
        {Array.from(groups, ([provider, choices]) => (
          <div key={provider} role={provider ? 'group' : undefined} aria-label={provider || undefined}>
            {provider && (
              <div className="sticky -top-1.5 z-10 bg-popover px-2.5 py-2 text-xs font-semibold text-muted-foreground">
                {provider.split('/').join(' / ')}
              </div>
            )}
            {choices.map((option) => {
              const position = index++
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  id={`${id}-${position}`}
                  aria-selected={position === selected}
                  title={option.value}
                  onClick={() => choose(option.value)}
                  className={cn(
                    'flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent/70 pointer-coarse:min-h-11',
                    provider && 'scroll-mt-9',
                    position === active && 'bg-accent/70',
                    position === selected && 'text-primary',
                  )}
                >
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="block font-medium">{option.shortLabel ?? option.label}</span>
                    {option.description && <span className="block text-xs font-normal text-muted-foreground">{option.description}</span>}
                  </span>
                  {position === selected && <Check className="size-4 shrink-0" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
        ))}
        {!matches.length && <p className="p-4 text-center text-sm text-muted-foreground">No matches found</p>}
      </div>
    </div>
  )
}
