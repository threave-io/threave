import { clipboardCopyErrorMessage, copyText } from '@/lib/clipboard'
import * as Menu from '@radix-ui/react-dropdown-menu'
import * as Popover from '@radix-ui/react-popover'
import { Check, Copy, Ellipsis, Info } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function SettingsPanel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex w-full min-w-0 flex-1 flex-col gap-4 p-4 pb-16 text-sm [overflow-wrap:anywhere] [&>*]:shrink-0', className)}>
      {children}
    </div>
  )
}

export function SettingsToolbar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2">{children}</div>
}

export function SettingsEmptyState({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>
}

export function SettingsInfo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" aria-label={label + ' help'}>
          <Info className="size-4" aria-hidden />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={label + ' help'}
          sideOffset={5}
          collisionPadding={12}
          className="z-50 max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-24px)] space-y-2 overflow-y-auto rounded-lg border border-border bg-popover p-3 text-sm leading-relaxed text-popover-foreground shadow-lg outline-none [overflow-wrap:anywhere]"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

type FieldProps = { label: string; htmlFor?: string; help?: ReactNode; children: ReactNode }

export function SettingsField({ label, htmlFor, help, children }: FieldProps) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex min-h-7 items-center gap-1 text-xs font-medium">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {help && <SettingsInfo label={label}>{help}</SettingsInfo>}
      </div>
      {children}
    </div>
  )
}

export function SettingsActions({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <Button type="button" size="icon" variant="ghost" aria-label={'Actions for ' + name}><Ellipsis /></Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={4} collisionPadding={8} className="z-50 min-w-40 rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg">
          {children}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

export function SettingsAction({ disabled, onSelect, children }: { disabled?: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <Menu.Item disabled={disabled} onSelect={onSelect} className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent [&_svg]:size-4">
      {children}
    </Menu.Item>
  )
}

export function CopyableDetailBox({ label, value, copyLabel, labelAction }: { label: string; value: string; copyLabel: string; labelAction?: ReactNode }) {
  const [state, setState] = useState<'idle' | 'copied' | 'error'>('idle')
  useEffect(() => {
    if (state !== 'copied') return
    const timer = window.setTimeout(() => setState('idle'), 1200)
    return () => window.clearTimeout(timer)
  }, [state])
  async function onCopy() {
    try {
      await copyText(value)
      setState('copied')
    } catch {
      setState('error')
    }
  }
  const displayValue = value || 'Unavailable'
  return (
    <div>
      <div className="flex min-h-7 items-center justify-between gap-2">
        <p className="text-xs font-medium">{label}</p>
        {labelAction}
      </div>
      <div className="mt-1.5 flex items-center gap-1 rounded-md border border-border/70 bg-surface-muted/55">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap px-3 py-2 font-mono text-xs text-foreground" title={value || undefined}>
          {displayValue}
        </code>
        <Button type="button" variant="ghost" size="icon" className="mr-1 size-7 shrink-0 text-muted-foreground hover:bg-background/80 hover:text-foreground [&_svg]:size-3.5" aria-label={copyLabel} disabled={!value} onClick={onCopy}>
          {state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </Button>
      </div>
      {state === 'error' && <p role="alert" className="mt-1 text-xs text-destructive">{clipboardCopyErrorMessage}</p>}
    </div>
  )
}
