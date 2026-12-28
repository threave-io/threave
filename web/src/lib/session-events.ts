import type { AgentEvent, Session, SessionAgentOptions, SessionStatus } from '@/lib/api'
import { isCountedControl } from '@/lib/control-events'
import { isTerminalEvent, isTransientEvent } from '@/lib/events'
import { latestSessionOutcomeSeq, latestSessionSeq } from '@/lib/session-attention'
import { applySessionActivity } from '@/lib/session-order'

export function isSessionOutcomeEvent(type: string) {
  return type === 'agent.run.completed' || type === 'agent.run.failed'
}

export function applySessionEvent(session: Session, event: AgentEvent, status: SessionStatus | null) {
  session = applySessionActivity(session, event)
  if (isTransientEvent(event)) return session
  const currentLastSeq = latestSessionSeq(session)
  // Overlapping streams may deliver the outcome after a later event.
  // Update its cursor independently without replaying status or controls.
  if (isSessionOutcomeEvent(event.type) && event.seq > latestSessionOutcomeSeq(session)) {
    session = { ...session, last_outcome_seq: event.seq }
  }
  if (event.seq <= currentLastSeq) {
    return session
  }
  const nextLastSeq = event.seq
  const eventCount = (session.event_count ?? 0) + 1
  const toolCount = (session.tool_count ?? 0) + (isToolActivityEvent(event) ? 1 : 0)
  const tokenCount = Math.max(session.token_count ?? 0, payloadNumber(event.payload, 'session_total_tokens') ?? 0)
  // The summary boolean alone cannot tell us whether another question is
  // still open, or whether a resolution belongs to a previous run.
  const counts = isCountedControl(event) ? event.payload : null
  const inputs = controlCount(counts, 'session_pending_input_count')
  const pendingInput = inputs === null ? pendingInputFromEvent(session.pending_input ?? false, event) : inputs > 0
  const pendingPermissionCount = controlCount(counts, 'session_pending_permission_count')
    ?? pendingPermissionCountFromEvent(session.pending_permission_count ?? 0, event)
  const updatedAgentOptions = sessionAgentOptionsFromEvent(event)
  if (event.type === 'session.mute.updated' && event.payload && typeof event.payload === 'object' &&
    'muted' in event.payload && typeof event.payload.muted === 'boolean') {
    session = { ...session, muted: event.payload.muted, mute_seq: event.seq }
  }
  const updatedPinnedAt = sessionPinnedAtFromEvent(event)
  const updatedArchivedAt = sessionArchivedAtFromEvent(event)
  if (event.type === 'session.action.completed' && payloadString(event.payload, 'action') === 'workspace_changed') {
    const workspace = payloadString(event.payload, 'workspace_path')
    if (workspace) session = { ...session, workspace_path: workspace, updated_at: event.created_at }
  }
  const contextCleared = event.type === 'session.action.completed' && payloadString(event.payload, 'action') === 'clear'
  const providerSessionID = providerSessionIDFromRunStart(session, event)
  const contextUpdate = contextCleared
    ? { provider_session_id: undefined }
    : providerSessionID ? { provider_session_id: providerSessionID } : {}
  if (!status) {
    return {
      ...session,
      event_count: eventCount,
      last_event_seq: nextLastSeq,
      tool_count: toolCount,
      token_count: tokenCount,
      pending_input: pendingInput,
      pending_permission_count: pendingPermissionCount,
      ...(updatedAgentOptions
        ? {
            agent_options: updatedAgentOptions,
            updated_at: payloadString(event.payload, 'updated_at') ?? event.created_at,
          }
        : {}),
      ...contextUpdate,
      ...(contextCleared ? { updated_at: event.created_at } : {}),
      ...(updatedPinnedAt !== undefined ? { pinned_at: updatedPinnedAt } : {}),
      ...(updatedArchivedAt !== undefined
        ? {
            archived_at: updatedArchivedAt,
            updated_at: payloadString(event.payload, 'updated_at') ?? event.created_at,
          }
        : {}),
    }
  }

  const updatedAt = payloadString(event.payload, 'updated_at') ?? event.created_at
  const completedAt = contextCleared
    ? (session.status === 'idle' ? session.completed_at : event.created_at)
    : status === 'running' || status === 'idle'
      ? null
      : (payloadString(event.payload, 'completed_at') ?? event.created_at)

  return {
    ...session,
    ...contextUpdate,
    status,
    event_count: eventCount,
    last_event_seq: nextLastSeq,
    tool_count: toolCount,
    token_count: tokenCount,
    pending_input: pendingInput,
    pending_permission_count: pendingPermissionCount,
    updated_at: updatedAt,
    completed_at: completedAt,
  }
}

function providerSessionIDFromRunStart(session: Session, event: AgentEvent) {
  if (event.type !== 'agent.run.started' || payloadString(event.payload, 'provider') !== session.agent_type) {
    return null
  }
  return payloadString(event.payload, session.agent_type === 'codex' ? 'thread_id' : 'provider_session_id')
}

function sessionArchivedAtFromEvent(event: AgentEvent): string | null | undefined {
  if (
    (event.type !== 'session.archived' && event.type !== 'session.restored') ||
    typeof event.payload !== 'object' ||
    event.payload === null ||
    Array.isArray(event.payload) ||
    !('archived_at' in event.payload)
  ) {
    return undefined
  }
  const archivedAt = (event.payload as Record<string, unknown>).archived_at
  return typeof archivedAt === 'string' ? archivedAt : archivedAt === null ? null : undefined
}

function sessionPinnedAtFromEvent(event: AgentEvent): string | null | undefined {
  if (
    event.type !== 'session.pin.updated' ||
    typeof event.payload !== 'object' ||
    event.payload === null ||
    Array.isArray(event.payload) ||
    !('pinned_at' in event.payload)
  ) {
    return undefined
  }
  const pinnedAt = (event.payload as Record<string, unknown>).pinned_at
  return typeof pinnedAt === 'string' ? pinnedAt : pinnedAt === null ? null : undefined
}

function sessionAgentOptionsFromEvent(event: AgentEvent): SessionAgentOptions | null {
  if (
    event.type !== 'session.agent_options.updated' ||
    typeof event.payload !== 'object' ||
    event.payload === null ||
    Array.isArray(event.payload)
  ) {
    return null
  }
  const agentOptions = (event.payload as Record<string, unknown>).agent_options
  if (typeof agentOptions !== 'object' || agentOptions === null || Array.isArray(agentOptions)) {
    return null
  }
  return agentOptions as SessionAgentOptions
}

function controlCount(payload: unknown, key: string) {
  const count = payloadNumber(payload, key)
  return count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
}

function pendingPermissionCountFromEvent(current: number, event: AgentEvent) {
  if (event.type === 'agent.permission.requested') return current + 1
  if (event.type === 'agent.permission.resolved' || event.type === 'agent.permission.cancelled') {
    return Math.max(0, current - 1)
  }
  if (isTerminalEvent(event.type)) return 0
  return current
}

function pendingInputFromEvent(current: boolean, event: AgentEvent) {
  if (event.type === 'agent.input.requested') return true
  if (event.type === 'agent.input.answered' || event.type === 'agent.input.failed' ||
    event.type === 'agent.input.cancelled' || isTerminalEvent(event.type)) return false
  return current
}

function isToolActivityEvent(event: AgentEvent) {
  return event.type === 'tool.call.started' || event.type === 'file.change.started'
}

function payloadString(payload: unknown, key: string) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : null
}

function payloadNumber(payload: unknown, key: string) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
