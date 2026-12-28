import type { AgentEvent, EventHistoryResponse } from '@/lib/api'
import { appendEvents, isRecord, isTerminalEvent } from '@/lib/events'

export function isCountedControl(event: AgentEvent) {
  switch (event.type) {
    case 'agent.input.requested':
    case 'agent.input.answered':
    case 'agent.input.cancelled':
    case 'agent.input.failed':
    case 'agent.permission.requested':
    case 'agent.permission.cancelled':
    case 'agent.permission.resolved':
      return true
    default:
      return false
  }
}

export function isControlEvent(event: AgentEvent) {
  return event.type === 'agent.input.submitted' || isCountedControl(event)
}

// Unanswered controls must outlive the bounded transcript. A resolution is
// retained until the next authoritative snapshot so a slower HTTP response
// cannot revive it. Providers may reuse the same ID in both request families.
export function unresolvedControlEvents(events: AgentEvent[]): AgentEvent[] {
  const requests = new Map<string, AgentEvent[]>()
  let terminal: AgentEvent | undefined
  for (const event of appendEvents([], events)) {
    if (isTerminalEvent(event.type)) {
      requests.clear()
      terminal = event
    }
    if (!isControlEvent(event) || !isRecord(event.payload)) continue
    const id = event.payload.request_id
    if (typeof id !== 'string' || !id) continue
    const key = event.type.startsWith('agent.permission.') ? 'permission:' + id : 'input:' + id
    if (event.type === 'agent.input.submitted' || event.type === 'agent.input.failed') {
      const request = requests.get(key)?.[0]
      if (request?.type === 'agent.input.requested') requests.set(key, [request, event])
      else if (!request || request.type === 'agent.input.submitted' || request.type === 'agent.input.failed') {
        // A slower snapshot may still contain the question this delivery is for.
        requests.set(key, [event])
      }
    } else {
      requests.set(key, [event])
    }
  }
  return appendEvents([], [...(terminal ? [terminal] : []), ...[...requests.values()].flat()])
}

export function reconcileControlEvents(current: AgentEvent[], history: EventHistoryResponse): AgentEvent[] {
  const watermark = history.page?.server_last_seq ?? Math.max(0, ...history.events.map(event => event.seq))
  const { input_events: inputs, permission_events: permissions } = history
  // Older servers may supply only one family. An explicitly empty array is
  // authoritative even when the transcript contains a historical request.
  const legacy = (event: AgentEvent) =>
    event.seq <= watermark && (
      (!inputs && event.type.startsWith('agent.input.')) ||
      (!permissions && event.type.startsWith('agent.permission.')) ||
      ((!inputs || !permissions) && isTerminalEvent(event.type))
    )
  return unresolvedControlEvents([
    ...(inputs ?? []),
    ...(permissions ?? []),
    ...current.filter(event => event.seq > watermark || legacy(event)),
    ...history.events.filter(legacy),
  ])
}
