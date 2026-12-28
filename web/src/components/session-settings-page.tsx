import type { SkillReference } from '@/lib/api'
import { Activity, BookOpen, CalendarClock, Loader2, MessagesSquare, Server, SlidersHorizontal } from 'lucide-react'
import { lazy, Suspense, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { isSessionSettingsView, type SessionSettingsSection } from '@/lib/routes'

const ChannelsSettings = lazy(() => import('./channels-settings'))
const GeneralSettings = lazy(() => import('./session-settings').then((module) => ({ default: module.SessionSettings })))
const SessionSchedules = lazy(() => import('./session-schedules').then((module) => ({ default: module.SessionSchedules })))
const RepositorySkills = lazy(() => import('./repository-skills').then((module) => ({ default: module.RepositorySkills })))
const HostPreview = lazy(() => import('./host-preview').then((module) => ({ default: module.HostPreview })))

const sections = [
  { value: 'activity', label: 'Activity', icon: Activity, mobileOnly: true },
  { value: 'settings', label: 'General', icon: SlidersHorizontal, mobileOnly: false },
  { value: 'schedules', label: 'Scheduled tasks', icon: CalendarClock, mobileOnly: false },
  { value: 'channels', label: 'Channels', icon: MessagesSquare, mobileOnly: false },
  { value: 'skills', label: 'Skills', icon: BookOpen, mobileOnly: false },
  { value: 'host', label: 'Hosting', icon: Server, mobileOnly: false },
] as const

type Props = ComponentProps<typeof GeneralSettings> & {
  onInsertSkill?: (sessionID: string, skill: SkillReference) => void
  section: SessionSettingsSection
  onSelectSection: (section: SessionSettingsSection) => void
  scheduleRefreshKey: number
  onOpenFile: (path: string) => void
  mobileSessionOverview: ReactNode
}

export function SessionSettingsPage({ onInsertSkill, section, onSelectSection, scheduleRefreshKey, onOpenFile, mobileSessionOverview, ...generalProps }: Props) {
  const navRef = useRef<HTMLDivElement>(null)
  const [orientation, setOrientation] = useState<'horizontal' | 'vertical'>('horizontal')

  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    // Let the container query own the breakpoint, including Radix's arrow-key behavior.
    const syncOrientation = () => setOrientation(getComputedStyle(nav).flexDirection === 'column' ? 'vertical' : 'horizontal')
    syncOrientation()
    const observer = new ResizeObserver(syncOrientation)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [])

  const { session, resolvingSessionID } = generalProps
  const panelProps = { session, resolvingSessionID, embedded: true }
  return (
    <Tabs
      value={section}
      onValueChange={(value) => {
        if (isSessionSettingsView(value)) onSelectSection(value)
      }}
      orientation={orientation}
      activationMode="manual"
      className="session-settings-page flex h-full min-h-0 min-w-0 flex-col px-3"
    >
      <section className="session-settings-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border/80 bg-background/72 shadow-sm" aria-label="Session settings">
        <TabsList ref={navRef} aria-label="Session settings sections" className="session-settings-nav grid h-auto shrink-0 grid-cols-3 items-stretch rounded-none border-0 border-b border-border/80 bg-surface-muted/50 p-1">
          {sections.map(({ value, label, icon: Icon, mobileOnly }) => (
            <TabsTrigger key={value} value={value} className={`${mobileOnly ? 'lg:hidden ' : ''}h-auto min-h-11 min-w-0 gap-2 whitespace-normal border border-transparent px-1 text-center [overflow-wrap:anywhere] hover:text-foreground data-[state=active]:border-border/80`}>
              <Icon className="hidden size-4 shrink-0" aria-hidden="true" />{label}
            </TabsTrigger>
          ))}
        </TabsList>
        {sections.map(({ value }) => (
          <TabsContent key={value} value={value} className="session-settings-content min-h-0 min-w-0 flex-1 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <Suspense fallback={<div role="status" className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Loading settings…</div>}>
              {value === 'activity' ? mobileSessionOverview
                : value === 'settings' ? <GeneralSettings key={session?.id} {...generalProps} embedded />
                : value === 'schedules' ? <SessionSchedules key={session?.id} {...panelProps} refreshKey={scheduleRefreshKey} />
                  : value === 'channels' ? <ChannelsSettings key={session?.id} sessionID={session?.id} />
                  : value === 'skills' ? <RepositorySkills onInsert={onInsertSkill} key={session?.id} {...panelProps} onOpenFile={onOpenFile} />
                    : <HostPreview key={session?.id} {...panelProps} />}
            </Suspense>
          </TabsContent>
        ))}
      </section>
    </Tabs>
  )
}
