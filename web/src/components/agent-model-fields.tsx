import { claudeModelOptions, claudeEffortOptions } from '@/lib/agent-presets'
import { useEffect, useState, type ReactNode } from 'react'
import { agentLabels, fetchAgentOptions, type AgentType, type CodexAgentOptions } from '@/lib/api'

type Props = {
  agent: AgentType
  model?: string
  thinking?: string
  onModelChange: (model?: string) => void
  onThinkingChange?: (thinking?: string) => void
  worker?: boolean
}

export function AgentModelFields({ agent, model, thinking, onModelChange, onThinkingChange, worker }: Props) {
  const [result, setResult] = useState<{ agent: AgentType; catalog?: CodexAgentOptions }>()
  const hasCatalog = agent === 'codex' || agent === 'opencode' || agent === 'pi' || agent === 'direct'

  useEffect(() => {
    if (agent !== 'codex' && agent !== 'opencode' && agent !== 'pi' && agent !== 'direct') return
    let active = true
    void fetchAgentOptions(agent).then(
      (catalog) => { if (active) setResult({ agent, catalog }) },
      () => { if (active) setResult({ agent }) },
    )
    return () => { active = false }
  }, [agent])

  if (!hasCatalog && agent !== 'claude') return null

  const catalog = result?.agent === agent ? result.catalog : undefined
  const models = agent === 'claude' ? claudeModelOptions.filter((option) => option.value) : (catalog?.models ?? []).filter((option) => !option.hidden).map((option) => ({
    value: option.model,
    label: option.display_name || option.model,
  }))
  const selected = catalog?.models.find((option) => option.model === (model || catalog.default_model))
    ?? (!model ? catalog?.models.find((option) => option.is_default) : undefined)
  const efforts = agent === 'claude' ? claudeEffortOptions : (selected?.supported_reasoning_efforts ?? []).map(({ reasoning_effort }) => ({
    value: reasoning_effort,
    label: reasoning_effort,
  }))
  const loading = hasCatalog && result?.agent !== agent
  const failed = hasCatalog && !loading && !catalog

  return (
    <>
      <OptionField
        label={worker ? 'Worker model' : 'Model'}
        value={model ?? ''}
        onChange={(value) => onModelChange(value || undefined)}
        disabled={loading}
      >
        <option value="">{loading ? 'Loading models…' : 'Agent default'}</option>
        {model && !models.some((option) => option.value === model) ? <option value={model}>{model}</option> : null}
        {models.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </OptionField>
      {onThinkingChange && (efforts.length > 0 || thinking) ? (
        <OptionField
          label="Thinking effort"
          value={thinking ?? ''}
          onChange={(value) => onThinkingChange(value || undefined)}
        >
          <option value="">Model default</option>
          {thinking && !efforts.some((option) => option.value === thinking) ? <option value={thinking}>{thinking}</option> : null}
          {efforts.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </OptionField>
      ) : null}
      {worker && agent === 'direct' ? (
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Direct workers return code or text only. They have no tools and can’t delegate work.
        </p>
      ) : null}
      {failed ? <p role="status" className="text-xs text-muted-foreground sm:col-span-2">Couldn’t load {agentLabels[agent]} models.</p> : null}
    </>
  )
}

export function OptionField({ label, value, onChange, disabled, children }: {
  label: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      <span>{label}</span>
      <select
        className="h-10 w-full min-w-0 truncate rounded-md border border-input bg-background px-2.5 text-base font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        {children}
      </select>
    </label>
  )
}
