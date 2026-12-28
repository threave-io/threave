import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  Archive,
  Check,
  ExternalLink,
  Info,
  List,
  Monitor,
  Moon,
  Rows3,
  Settings2,
  Sun,
  Trees,
} from 'lucide-react'
import type { DensityPreference, ThemePreference } from '@/hooks/use-theme'
import type { ReleaseUpdate } from '@/lib/releases'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  themePreference: ThemePreference
  onThemeChange: (preference: ThemePreference) => void
  density: DensityPreference
  onDensityChange: (density: DensityPreference) => void
  showArchived: boolean
  onShowArchivedChange: (showArchived: boolean) => void
  release: ReleaseUpdate & { checking: boolean }
}

const menuItemClass =
  'flex min-h-(--control-size) cursor-pointer select-none items-center gap-3 rounded-md px-2.5 py-1.5 text-(length:--control-text) outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'

const themes: Array<{
  value: ThemePreference
  label: string
  icon: typeof Monitor
}> = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Paper', icon: Sun },
  { value: 'dark', label: 'Midnight', icon: Moon },
  { value: 'forest', label: 'Forest', icon: Trees },
]

const densities = [
  { value: 'compact', label: 'Compact', icon: List },
  { value: 'comfortable', label: 'Comfortable', icon: Rows3 },
] as const

function PreferenceGroup<T extends string>({ label, options, value, onChange }: {
  label: string
  options: readonly { value: T; label: string; icon: typeof Monitor }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <>
      <DropdownMenu.Label className="px-2.5 py-1.5 text-xs font-semibold text-muted-foreground">
        {label}
      </DropdownMenu.Label>
      <DropdownMenu.RadioGroup aria-label={label} value={value} onValueChange={(next) => onChange(next as T)}>
        {options.map(({ value, label, icon: Icon }) => (
          <DropdownMenu.RadioItem key={value} value={value} className={menuItemClass}>
            <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="flex-1">{label}</span>
            <DropdownMenu.ItemIndicator>
              <Check className="size-4" aria-hidden="true" />
            </DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>
        ))}
      </DropdownMenu.RadioGroup>
    </>
  )
}

export function AppMenu({
  open,
  onOpenChange,
  themePreference,
  onThemeChange,
  density,
  onDensityChange,
  showArchived,
  onShowArchivedChange,
  release,
}: Props) {
  const versionLabel = release.currentVersion === 'dev' ? 'Development build' : `Version ${release.currentVersion}`

  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          aria-label={release.updateAvailable ? 'App menu, update available' : 'App menu'}
          size="icon"
          variant="outline"
          className="relative shadow-sm"
        >
          <Settings2 />
          {release.updateAvailable ? (
            <span
              role="img"
              aria-label="Update available"
              className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-background bg-[hsl(var(--warning))]"
            />
          ) : null}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 max-h-(--radix-dropdown-menu-content-available-height) w-64 overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
        >
          <div className="mb-1 flex flex-col border-b border-border px-2.5 py-3">
            <div className="flex items-start gap-3">
              <img src="/icon.svg" alt="" className="sidebar-logo-mark mt-0.5 size-9 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold leading-5">Threave</p>
                  {release.updateAvailable && release.latestVersion ? (
                    <Badge variant="warning" className="min-h-5 px-1.5 py-0 text-[0.68rem]">
                      v{release.latestVersion} available
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {versionLabel}
                  {release.checking ? ' · Checking for updates…' : ''}
                </p>
              </div>
            </div>
          </div>

          <PreferenceGroup label="Appearance" options={themes} value={themePreference} onChange={onThemeChange} />
          <PreferenceGroup label="Density" options={densities} value={density} onChange={onDensityChange} />
          <DropdownMenu.Separator className="my-1.5 h-px bg-border" />
          <DropdownMenu.CheckboxItem
            checked={showArchived}
            onCheckedChange={(checked) => onShowArchivedChange(checked === true)}
            className={menuItemClass}
          >
            <Archive className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="flex-1">Show archived</span>
            <DropdownMenu.ItemIndicator>
              <Check className="size-4" aria-hidden="true" />
            </DropdownMenu.ItemIndicator>
          </DropdownMenu.CheckboxItem>

          <DropdownMenu.Separator className="my-1.5 h-px bg-border/70" />

          {release.updateAvailable && release.releaseURL ? (
            <DropdownMenu.Item className={menuItemClass} asChild>
              <a href={release.releaseURL} target="_blank" rel="noreferrer">
                <ExternalLink className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="flex-1">View update</span>
                <span className="text-xs text-muted-foreground">v{release.latestVersion}</span>
              </a>
            </DropdownMenu.Item>
          ) : (
            <DropdownMenu.Item
              className={cn(menuItemClass, 'text-muted-foreground')}
              asChild
            >
              <a href="https://github.com/threave-io/threave/releases" target="_blank" rel="noreferrer">
                <Info className="size-4" aria-hidden="true" />
                <span className="flex-1">Release notes</span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
