import type { PermissionPolicy, Session } from './api'

export function effectivePermissionPolicy(session: Session): PermissionPolicy | undefined {
  const agent = session.agent_type
  if (agent !== 'codex' && agent !== 'claude' && agent !== 'opencode') return undefined
  const options = session.agent_options?.[agent]
  if (options?.permission_policy) return options.permission_policy
  return options && 'run_dangerously' in options && options.run_dangerously ? 'bypass' : 'deny'
}
