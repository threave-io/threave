import { SettingsAction, SettingsActions, SettingsEmptyState, SettingsField as Field, SettingsInfo, SettingsPanel, SettingsToolbar } from './settings-ui'
import { CalendarClock, ChevronDown, ChevronUp, Pause, Pencil, Play, Plus, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  cancelScheduleOccurrence,
  createSchedule,
  deleteSchedule,
  listScheduleOccurrences,
  listSchedules,
  runScheduleNow,
  updateSchedule,
  type ScheduleCadence,
  type ScheduleInput,
  type ScheduleOccurrence,
  type ScheduleTelegramDelivery,
  type Session,
  type SessionSchedule,
} from '@/lib/api'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

const weekdays = [
  ['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun'],
] as const

const telegramDeliveryLabels: Record<ScheduleTelegramDelivery, string> = {
  silent: 'Silent',
  explicit: 'Explicit only',
  final: 'Final response',
  full: 'Full activity',
}

type FormState = {
  name: string
  prompt: string
  kind: ScheduleCadence['kind']
  every: number
  unit: 'minutes' | 'hours' | 'days'
  time: string
  weekdays: string[]
  expression: string
  timezone: string
  telegramDelivery: ScheduleTelegramDelivery
  enabled: boolean
}

export function SessionSchedules({
  session,
  resolvingSessionID,
  refreshKey = 0,
  embedded = false,
}: {
  session: Session | null
  resolvingSessionID?: string | null
  refreshKey?: number
  embedded?: boolean
}) {
  const [schedules, setSchedules] = useState<SessionSchedule[]>([])
  const [occurrences, setOccurrences] = useState<Record<string, ScheduleOccurrence[]>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [editingID, setEditingID] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const loadVersion = useRef(0)
  const sessionID = session?.id ?? null
  const load = useCallback(async () => {
    if (!sessionID) return
    const version = ++loadVersion.current
    try {
      const next = await listSchedules(sessionID)
      const histories = await Promise.all(next.map(async (item) => [item.id, await listScheduleOccurrences(sessionID, item.id, 20)] as const))
      if (version !== loadVersion.current) return
      setSchedules(next)
      setOccurrences(Object.fromEntries(histories))
      setError('')
    } catch (loadError) {
      if (version === loadVersion.current) setError(errorMessage(loadError))
    }
  }, [sessionID])

  useEffect(() => {
    setSchedules([])
    setOccurrences({})
    setCreating(false)
    setEditingID(null)
  }, [sessionID])

  useEffect(() => {
    if (sessionID) void load()
    return () => { loadVersion.current += 1 }
  }, [refreshKey, sessionID, load])

  const save = async () => {
    if (!sessionID) return
    setBusy('save')
    try {
      const input = formInput(form)
      if (editingID) await updateSchedule(sessionID, editingID, input)
      else await createSchedule(sessionID, input)
      setCreating(false)
      setEditingID(null)
      setForm(emptyForm())
      await load()
    } catch (saveError) {
      setError(errorMessage(saveError))
    } finally {
      setBusy('')
    }
  }

  const perform = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key)
    try {
      await action()
      await load()
      setError('')
    } catch (actionError) {
      setError(errorMessage(actionError))
    } finally {
      setBusy('')
    }
  }

  if (!session) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{resolvingSessionID ? 'Loading schedules…' : 'Select a session'}</div>
  }

  const archived = Boolean(session.archived_at)
  return (
    <div className={`${embedded ? '' : 'session-schedules-body px-3 pb-3 '}flex h-full min-h-0 flex-col overflow-y-auto`}>
      <SettingsPanel className={embedded ? undefined : 'px-0 pt-0'}>
        <section className={embedded ? 'shrink-0' : 'shrink-0 rounded-lg border border-border/80 bg-background/72 p-4 shadow-sm'} aria-label={embedded ? "Scheduled tasks" : undefined} aria-labelledby={embedded ? undefined : "scheduled-tasks-heading"}>
          <SettingsToolbar>
            {embedded ? (
              <div className="flex items-center gap-1">
                <span className="text-xs text-muted-foreground">{schedules.length} {schedules.length === 1 ? 'task' : 'tasks'}</span>
                <SettingsInfo label="Scheduled tasks">Tasks run in this session when Threave is online. Each run shares the current conversation.</SettingsInfo>
              </div>
            ) : (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <CalendarClock className="size-5 text-primary" aria-hidden="true" />
                  <h1 id="scheduled-tasks-heading" className="text-base font-semibold">Scheduled tasks</h1>
                </div>
              </div>
            )}
            <Button size="sm" onClick={() => { setCreating(true); setEditingID(null); setForm(emptyForm()) }} disabled={archived || creating || Boolean(editingID)}><Plus />New schedule</Button>
          </SettingsToolbar>

          {archived ? <div className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">Archived sessions cannot run schedules. Restored schedules remain paused until resumed.</div> : null}
          {error ? <div role="alert" className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</div> : null}
        </section>

        {creating ? <ScheduleEditor form={form} setForm={setForm} saving={busy === 'save'} onSave={() => void save()} onCancel={() => setCreating(false)} /> : null}

        {schedules.length === 0 && !creating ? (
          <SettingsEmptyState>No scheduled tasks</SettingsEmptyState>
        ) : null}

        {schedules.map((schedule) => {
          const history = occurrences[schedule.id] ?? []
          const isExpanded = Boolean(expanded[schedule.id])
          const isEditing = editingID === schedule.id
          return (
            <section key={schedule.id} className="overflow-hidden rounded-lg border border-border/80 bg-card shadow-sm">
                {isEditing ? (
                  <div className="p-4"><ScheduleEditor form={form} setForm={setForm} saving={busy === 'save'} onSave={() => void save()} onCancel={() => setEditingID(null)} /></div>
                ) : (
                  <>
                    <div className="flex items-start gap-3 p-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{schedule.name}</h3><Badge variant={schedule.enabled ? 'success' : 'outline'}>{schedule.enabled ? 'Active' : 'Paused'}</Badge>{schedule.pending_count > 0 ? <Badge variant="secondary">{schedule.pending_count} queued</Badge> : null}</div>
                        <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-muted-foreground">{schedule.prompt}</p>
                        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          <span>{cadenceLabel(schedule.cadence)}</span><span>{schedule.timezone}</span>
                          <span>{schedule.next_run_at ? `Next ${formatDate(schedule.next_run_at)}` : 'No next run'}</span>
                          {schedule.last_status && <span>Last: {schedule.last_status}</span>}
                          {schedule.telegram_delivery && schedule.telegram_delivery !== 'explicit' && (
                            <span>Telegram: {telegramDeliveryLabels[schedule.telegram_delivery]}</span>
                          )}
                        </div>
                      </div>
                      <SettingsActions name={schedule.name}>
                        <SettingsAction disabled={Boolean(busy) || archived} onSelect={() => void perform(`run-${schedule.id}`, () => runScheduleNow(session.id, schedule.id))}><Play />Run now</SettingsAction>
                        <SettingsAction disabled={Boolean(busy) || archived} onSelect={() => void perform(`toggle-${schedule.id}`, () => updateSchedule(session.id, schedule.id, { ...scheduleInput(schedule), enabled: !schedule.enabled }))}>{schedule.enabled ? <Pause /> : <Play />}{schedule.enabled ? 'Pause' : 'Resume'}</SettingsAction>
                        <SettingsAction disabled={Boolean(busy) || archived} onSelect={() => { setEditingID(schedule.id); setCreating(false); setForm(formFromSchedule(schedule)) }}><Pencil />Edit</SettingsAction>
                        <SettingsAction disabled={Boolean(busy)} onSelect={() => { if (window.confirm(`Delete “${schedule.name}” and cancel its queued runs?`)) void perform(`delete-${schedule.id}`, () => deleteSchedule(session.id, schedule.id)) }}><Trash2 />Delete</SettingsAction>
                      </SettingsActions>
                    </div>
                    <button type="button" className="flex w-full items-center justify-between border-t border-border/70 px-4 py-2 text-left text-xs font-medium text-muted-foreground hover:bg-muted/40" onClick={() => setExpanded((current) => ({ ...current, [schedule.id]: !isExpanded }))}><span>Recent runs ({history.length})</span>{isExpanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}</button>
                    {isExpanded ? <OccurrenceHistory items={history} busy={busy} onCancel={(item) => void perform(`cancel-${item.id}`, () => cancelScheduleOccurrence(session.id, schedule.id, item.id))} /> : null}
                  </>
                )}
            </section>
          )
        })}
      </SettingsPanel>
    </div>
  )
}

function ScheduleEditor({ form, setForm, saving, onSave, onCancel }: { form: FormState; setForm: (value: FormState | ((current: FormState) => FormState)) => void; saving: boolean; onSave: () => void; onCancel: () => void }) {
  const valid = form.prompt.trim() && form.timezone.trim() && (form.kind !== 'cron' || form.expression.trim()) && (form.kind !== 'weekly' || form.weekdays.length > 0)
  return (
    <div className="rounded-lg border border-border/80 bg-muted/20 p-4">
      <div className="mb-4 flex items-center justify-between"><h3 className="font-semibold">Schedule details</h3><Button size="icon" variant="ghost" aria-label="Close schedule editor" onClick={onCancel}><X /></Button></div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Name" htmlFor="schedule-name"><Input id="schedule-name" value={form.name} placeholder="Optional — derived from prompt" onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></Field>
        <Field label="Timezone" htmlFor="schedule-timezone" help="Daily, weekly and cron times use this time zone."><Input id="schedule-timezone" list="schedule-timezones" value={form.timezone} onChange={(event) => setForm((current) => ({ ...current, timezone: event.target.value }))} /><datalist id="schedule-timezones">{timezones().map((zone) => <option value={zone} key={zone} />)}</datalist></Field>
        <div className="md:col-span-2"><Field label="Prompt" htmlFor="schedule-prompt"><Textarea id="schedule-prompt" className="min-h-32 resize-y" value={form.prompt} onChange={(event) => setForm((current) => ({ ...current, prompt: event.target.value }))} /></Field></div>
        <Field label="Cadence type" htmlFor="schedule-cadence-type"><NativeSelect id="schedule-cadence-type" value={form.kind} onChange={(value) => setForm((current) => ({ ...current, kind: value as FormState['kind'] }))}><option value="interval">Interval</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="cron">Advanced cron</option></NativeSelect></Field>
        {form.kind === 'interval' ? <Field label="Every" htmlFor="schedule-every"><div className="grid grid-cols-[1fr_1.4fr] gap-2"><Input id="schedule-every" type="number" min={1} value={form.every} onChange={(event) => setForm((current) => ({ ...current, every: Math.max(1, Number(event.target.value)) }))} /><NativeSelect id="schedule-unit" value={form.unit} onChange={(value) => setForm((current) => ({ ...current, unit: value as FormState['unit'] }))}><option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option></NativeSelect></div></Field> : null}
        {form.kind === 'daily' || form.kind === 'weekly' ? <Field label="Time" htmlFor="schedule-time"><Input id="schedule-time" type="time" value={form.time} onChange={(event) => setForm((current) => ({ ...current, time: event.target.value }))} /></Field> : null}
        {form.kind === 'cron' ? <Field label="Five-field cron" htmlFor="schedule-five-field-cron" help="Minute, hour, day of month, month and weekday. For example, 0 9 * * 1-5 runs at 9 AM on weekdays."><Input id="schedule-five-field-cron" className="font-mono" placeholder="0 9 * * 1-5" value={form.expression} onChange={(event) => setForm((current) => ({ ...current, expression: event.target.value }))} /></Field> : null}
        {form.kind === 'weekly' ? <div className="md:col-span-2"><span className="mb-1.5 block text-xs font-medium">Weekdays</span><div className="flex flex-wrap gap-2">{weekdays.map(([value, label]) => <label key={value} className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border/80 bg-background px-2.5 py-2 text-xs"><input type="checkbox" checked={form.weekdays.includes(value)} onChange={() => setForm((current) => ({ ...current, weekdays: current.weekdays.includes(value) ? current.weekdays.filter((day) => day !== value) : [...current.weekdays, value] }))} />{label}</label>)}</div></div> : null}
        <Field label="Telegram delivery" htmlFor="schedule-telegram-delivery" help={<>
          <p><strong>Silent</strong> keeps the run in Threave.</p>
          <p><strong>Explicit only</strong> lets a skill deliberately send a Telegram notification.</p>
          <p><strong>Final response</strong> sends the completed final answer.</p>
          <p><strong>Full activity</strong> sends progress, tool activity and replies.</p>
          <p>Both automatic modes omit the scheduled prompt.</p>
        </>}>
          <NativeSelect id="schedule-telegram-delivery" value={form.telegramDelivery} onChange={(value) => setForm((current) => ({ ...current, telegramDelivery: value as ScheduleTelegramDelivery }))}>
            {Object.entries(telegramDeliveryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect>
        </Field>
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm((current) => ({ ...current, enabled: event.target.checked }))} />Active after saving</label>
      <div className="mt-5 flex justify-end gap-2"><Button variant="outline" onClick={onCancel}>Cancel</Button><Button disabled={!valid || saving} onClick={onSave}>{saving ? 'Saving…' : 'Save schedule'}</Button></div>
    </div>
  )
}

function OccurrenceHistory({ items, busy, onCancel }: { items: ScheduleOccurrence[]; busy: string; onCancel: (item: ScheduleOccurrence) => void }) {
  if (items.length === 0) return <div className="border-t border-border/70 px-4 py-5 text-sm text-muted-foreground">No runs yet.</div>
  return <div className="divide-y divide-border/70 border-t border-border/70">{items.map((item) => <div key={item.id} className="flex items-center gap-3 px-4 py-3 text-sm"><Badge variant={occurrenceVariant(item.status)}>{item.status}</Badge><div className="min-w-0 flex-1"><p>{formatDate(item.scheduled_for)}</p><p className="text-xs text-muted-foreground">{item.trigger === 'manual' ? 'Run now' : 'Scheduled'}{item.error ? ` · ${item.error}` : ''}</p></div>{item.status === 'queued' ? <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => onCancel(item)}>Cancel</Button> : null}</div>)}</div>
}

function NativeSelect({ id, value, onChange, children }: { id: string; value: string; onChange: (value: string) => void; children: ReactNode }) { return <select id={id} aria-label={id === "schedule-unit" ? "Interval unit" : undefined} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring" value={value} onChange={(event) => onChange(event.target.value)}>{children}</select> }

function emptyForm(): FormState { return { name: '', prompt: '', kind: 'daily', every: 1, unit: 'hours', time: '09:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], expression: '0 9 * * 1-5', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', telegramDelivery: 'explicit', enabled: true } }
function formFromSchedule(item: SessionSchedule): FormState { const base = emptyForm(); const cadence = item.cadence; return { ...base, name: item.name, prompt: item.prompt, kind: cadence.kind, timezone: item.timezone, telegramDelivery: item.telegram_delivery ?? base.telegramDelivery, enabled: item.enabled, every: cadence.kind === 'interval' ? cadence.every : base.every, unit: cadence.kind === 'interval' ? cadence.unit : base.unit, time: cadence.kind === 'daily' || cadence.kind === 'weekly' ? cadence.time : base.time, weekdays: cadence.kind === 'weekly' ? cadence.weekdays : base.weekdays, expression: cadence.kind === 'cron' ? cadence.expression : base.expression } }
function formInput(form: FormState): ScheduleInput { let cadence: ScheduleCadence; if (form.kind === 'interval') cadence = { kind: 'interval', every: form.every, unit: form.unit }; else if (form.kind === 'daily') cadence = { kind: 'daily', time: form.time }; else if (form.kind === 'weekly') cadence = { kind: 'weekly', time: form.time, weekdays: form.weekdays }; else cadence = { kind: 'cron', expression: form.expression }; return { name: form.name, prompt: form.prompt, cadence, timezone: form.timezone, telegram_delivery: form.telegramDelivery, enabled: form.enabled } }
function scheduleInput(item: SessionSchedule): ScheduleInput { return { name: item.name, prompt: item.prompt, cadence: item.cadence, timezone: item.timezone, telegram_delivery: item.telegram_delivery, enabled: item.enabled } }
function cadenceLabel(cadence: ScheduleCadence) { if (cadence.kind === 'interval') return `Every ${cadence.every} ${cadence.unit}`; if (cadence.kind === 'daily') return `Daily at ${cadence.time}`; if (cadence.kind === 'weekly') return `${cadence.weekdays.join(', ')} at ${cadence.time}`; return cadence.expression }
function occurrenceVariant(status: ScheduleOccurrence['status']): BadgeProps['variant'] { if (status === 'completed') return 'success'; if (status === 'failed') return 'destructive'; if (status === 'running' || status === 'queued') return 'secondary'; return 'outline' }
function formatDate(value: string) { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) }
function errorMessage(error: unknown) { return error instanceof Error ? error.message : 'Schedule request failed' }
function timezones() { const current = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; const supported = (Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? []; return Array.from(new Set([current, 'UTC', ...supported])) }
