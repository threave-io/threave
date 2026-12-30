import { ChevronDown, Workflow } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { AgentModelFields, OptionField } from '@/components/agent-model-fields'
import { agentLabels, isAgentType, type DelegationOptions } from '@/lib/api'
import { cn } from '@/lib/utils'
import { saveDelegationDefaults } from '@/lib/delegation-defaults'

const modeLabels = {
  auto: 'Auto',
  encouraged: 'Encouraged',
  disabled: 'Disabled',
} satisfies Record<DelegationOptions['mode'], string>

export function SubagentControls({ value, saved, onChange, onSave, sessionOnly = false }: {
  sessionOnly?: boolean
  value: DelegationOptions | undefined
  saved: DelegationOptions | undefined
  onChange: (value: DelegationOptions | undefined) => void
  onSave: (value: DelegationOptions | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const changed = value?.mode !== saved?.mode || value?.agent !== saved?.agent ||
    value?.model !== saved?.model || value?.thinking !== saved?.thinking ||
    value?.max_concurrent !== saved?.max_concurrent || value?.prefer_threave !== saved?.prefer_threave
  const summary = value
    ? [modeLabels[value.mode], value.agent && agentLabels[value.agent]].filter(Boolean).join(' · ')
    : 'Server default'

  function save() {
    try {
      saveDelegationDefaults(value)
      onSave(value)
      setSaveError(false)
    } catch {
      setSaveError(true)
    }
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn(
      'min-w-0 rounded-md border',
      sessionOnly
        ? 'border-border/80 bg-surface-muted/40 [&_select]:border-border/80 [&_select]:bg-surface-muted/40 [&_select]:text-foreground/78'
        : 'border-input bg-background',
    )}>
      <CollapsibleTrigger className={cn(
        'group flex min-h-12 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        sessionOnly && 'text-foreground/78 transition-colors hover:text-foreground',
      )}>
        <Workflow aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="font-medium">Subagents</span>
        <span className="ml-auto truncate text-xs text-muted-foreground">{summary}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 border-t border-border px-3 py-3">
        <OptionField
          label="Delegation mode"
          value={value?.mode ?? ''}
          onChange={(mode) => {
            if (mode === 'auto' || mode === 'encouraged') onChange({ ...value, mode })
            else onChange(mode === 'disabled' ? { mode } : undefined)
          }}
        >
          {(!sessionOnly || !saved) && <option value="">Server default</option>}
          <option value="auto">Auto</option>
          <option value="encouraged">Encouraged</option>
          <option value="disabled">Disabled</option>
        </OptionField>
        {value && value.mode !== 'disabled' ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <OptionField
                label="Preferred worker"
                value={value.agent ?? ''}
                onChange={(agent) => onChange({
                  ...value,
                  agent: isAgentType(agent) ? agent : undefined,
                  model: undefined,
                  thinking: undefined,
                })}
              >
                <option value="">Session agent</option>
                {Object.entries(agentLabels).map(([agent, label]) => (
                  <option key={agent} value={agent}>{label}</option>
                ))}
              </OptionField>
              <OptionField
                label="Concurrent workers"
                value={value.max_concurrent?.toString() ?? ''}
                onChange={(count) => onChange({ ...value, max_concurrent: count ? Number(count) : undefined })}
              >
                <option value="">Server default</option>
                {Array.from({ length: 8 }, (_, index) => index + 1).map((count) => (
                  <option key={count} value={count}>{count}</option>
                ))}
              </OptionField>
              {value.agent ? (
                <AgentModelFields
                  key={value.agent}
                  agent={value.agent}
                  model={value.model}
                  thinking={value.thinking}
                  onModelChange={(model) => onChange({ ...value, model, thinking: undefined })}
                  onThinkingChange={value.agent === 'codex' || value.agent === 'pi' || value.agent === 'claude'
                    ? (thinking) => onChange({ ...value, thinking })
                    : undefined}
                  worker
                />
              ) : null}
            </div>
            {value.agent === 'direct' ? (
              <p className="text-xs text-muted-foreground">Direct returns code or text. The lead supplies the source, applies changes and runs tests.</p>
            ) : null}
            <label className="flex min-h-8 items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={value.prefer_threave ?? false}
                onChange={(event) => onChange({ ...value, prefer_threave: event.target.checked })}
              />
              Prefer Threave for subagent runs
            </label>
          </>
        ) : null}
        {sessionOnly ? (
          <Button type="button" size="sm" disabled={!changed || !value} onClick={() => onSave(value)}>Apply subagent preferences</Button>
        ) : <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-2">
          <p role="status" className="text-xs text-muted-foreground">
            {saveError ? 'Couldn’t save defaults in this browser.'
              : changed ? 'Changes apply to this session.'
                : saved ? 'Using this browser’s saved default.' : 'Using the server default.'}
          </p>
          {changed ? (
            <div className="flex flex-wrap gap-1">
              <Button type="button" size="sm" variant="ghost" onClick={() => { setSaveError(false); onChange(saved) }}>
                {saved ? 'Use saved default' : 'Reset'}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={save}>
                {value ? 'Save as browser default' : 'Clear browser default'}
              </Button>
            </div>
          ) : null}
        </div>}
      </CollapsibleContent>
    </Collapsible>
  )
}
