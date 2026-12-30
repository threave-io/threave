import { Check } from 'lucide-react'
import type { InputResponse, InputRequest } from '@/hooks/use-input-response'

export function InputQuestion({ response, requests, activate, id }: {
  response: InputResponse
  requests: InputRequest['requests']
  activate: () => void
  id: string
}) {
  const { request, question, answer, disabled, choose, error, sending } = response
  return (
    <section id={id} role="group" tabIndex={-1} data-request-target aria-label="Agent question"
      className="prompt-question" onKeyDown={event => {
        if (event.target instanceof HTMLSelectElement || event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return
        const option = question.options[Number(event.key) - 1]
        if (!disabled && option && !event.repeat) {
          event.preventDefault()
          activate()
          choose(option.label)
        }
      }}>
      {requests.length > 1 && (
        <select aria-label="Pending request" value={request.seq} className="mb-2 max-w-full text-xs"
          onChange={event => response.selectRequest(Number(event.target.value))}>
          {requests.map((item, index) => <option key={item.seq} value={item.seq}>
            Request {index + 1} of {requests.length} · {item.questions[0].question}
          </option>)}
        </select>
      )}
      {question.header && question.header !== question.question && !/^question$/i.test(question.header) &&
        <p className="text-xs text-muted-foreground">{question.header}</p>}
      <h3 className="whitespace-pre-wrap text-sm font-semibold">{question.question}</h3>
      {question.multi_select && <p className="text-xs text-muted-foreground">Select all that apply.</p>}
      {question.options.map((option, index) => {
        const checked = answer.choices.includes(option.label)
        return (
          <button type="button" key={option.label} disabled={disabled}
            role={question.multi_select ? 'checkbox' : undefined}
            aria-checked={question.multi_select ? checked : undefined}
            aria-pressed={question.multi_select ? undefined : checked}
            aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
            className="prompt-choice" data-selected={checked} data-quick={question.options.length === 1}
            onClick={() => { activate(); choose(option.label) }}>
            {question.options.length > 1 && <span aria-hidden="true" className="text-xs tabular-nums text-muted-foreground">{index + 1}</span>}
            <span className="min-w-0 flex-1">
              <span className="block whitespace-pre-wrap break-words text-sm">{option.label}</span>
              {option.description && <span className="block whitespace-pre-wrap break-words text-xs text-muted-foreground">{option.description}</span>}
            </span>
            {checked && <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />}
          </button>
        )
      })}
      {sending && !error && <p role="status" className="text-xs">Sending answer…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  )
}
