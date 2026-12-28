// Shared scenario for the current app (baseline.mjs) and all E01 design studies.
// No API client, personal history, real repositories, agent binaries or remote links.
export const sizes = [[1280, 800], [1440, 900], [1024, 768], [390, 844], [320, 720]]
export const clock = Date.parse('2026-12-08T10:42:00Z')
export const ago = seconds => new Date(clock - seconds * 1000).toISOString()
export const title = 'Atlas release audit'
export const workspace = '/workspaces/atlas-web'
export const branch = 'release/atlas-2.8-navigation-and-checkout'
export const prompt = 'Check all 20 sessions against the release log and open PRs. What can we archive?'
export const summary = 'Only ATL-284 is ready to archive. It shipped in v2.8.0 and passed the smoke test.'
export const caveat = 'Nothing was archived.'
export const note = 'Keep the other 19 open. Two need your input and one check failed.'
export const permission = {
  request_id: 'approval_nav', provider: 'codex', kind: 'command',
  provider_event_type: 'item/commandExecution/requestApproval', title: 'Approve command',
  command: 'bun run snapshots --update navigation.spec.ts', cwd: workspace,
  reason: 'Replace the mobile navigation snapshots after checking the new focus order.',
  options: [
    { id: 'accept', label: 'Allow once', decision: 'allow', scope: 'once' },
    { id: 'decline', label: 'Deny', decision: 'deny', scope: 'once' },
  ],
}
export const question = 'Which label should we use when the cart is empty?'
export const choices = ['Browse products', 'Continue shopping']
// Stable display labels are authored in this fixture. No automatic ticket inference.
export const children = [
  [291, 'Mobile navigation', 'Refresh drawer snapshots', 'approval', 'codex'],
  [287, 'Empty cart copy', 'Confirm the primary action', 'question', 'claude'],
  [289, 'Checkout tests', 'Verify guest payment flow', 'failed', 'codex'],
  [284, 'Search filters', 'Restore query on back', 'unread', 'claude'],
  [286, 'Keyboard focus', 'Audit dialog focus return', 'running', 'codex'],
  [290, 'Order history', 'Check date range controls', 'idle', 'pi'],
  [285, 'Account menu', 'Review signed-out state', 'running', 'opencode'],
  [283, 'Form validation', 'Verify address errors', 'idle', 'codex'],
  [288, 'Receipt layout', 'Check printed margins', 'muted', 'claude'],
  [282, 'Product gallery', 'Review thumbnail paging', 'idle', 'pi'],
  [281, 'Search results', 'Verify no results copy', 'unread', 'codex'],
  [280, 'Filter drawer', 'Test range reset', 'running', 'claude'],
  [279, 'Cart totals', 'Check currency rounding', 'idle', 'codex'],
  [278, 'Mobile navigation', 'Confirm back gesture', 'idle', 'opencode'],
  [277, 'Checkout tests', 'Verify saved addresses', 'idle', 'codex'],
  [276, 'Account menu', 'Compare guest actions', 'idle', 'pi'],
  [275, 'Search filters', 'Check URL encoding', 'idle', 'claude'],
  [274, 'Order history', 'Compare empty orders', 'muted', 'codex'],
  [273, 'Receipt layout', 'Confirm tax display', 'idle', 'codex'],
  [272, 'Release notes', 'Proofread upgrade steps', 'idle', 'direct'],
].map(([id, label, detail, state, agent], index) => ({
  id, key: 'ATL-' + id, label, detail, state, agent, index,
  title: 'ATL-' + id + ' · ' + label + ' — ' + detail,
  status: ['approval', 'question', 'running'].includes(state) ? 'running' : state === 'failed' ? 'failed' : 'idle',
}))
export const child = id => children.find(c => c.id === id)
// Evidence is from a simulated lead report at 10:42 UTC, separate from run state.
export const audit = [
  [284, 'Deployed', 'v2.8.0 · Smoke passed', 'Archive'],
  [291, 'Needs QA', 'PR #482 · Snapshots', 'Hold'],
  [287, 'In review', 'PR #479 · Copy pending', 'Hold'],
  [289, 'Failed', 'CI #931 · 1 failure', 'Hold'],
].map(([id, stage, source, advice]) => ({ ...child(id), stage, source, advice }))
export const markdown = [summary.replace(/^(.+?\.) /, '## $1\n\n'), '', '| Ticket | Status | Evidence | Advice |', '|---|---|---|---|',
  ...audit.map(a => '| ' + [a.key + ' ' + a.label, a.stage, a.source, a.advice].join(' | ') + ' |'),
  '', note + ' **' + caveat + '**'].join('\n')
export const tools = [
  ['git log -1 --format="%h %s" v2.8.0', '5e38d29 Release v2.8.0 · ATL-284 search filters'],
  ['cat releases/v2.8.0.json', '{"tag":"v2.8.0","tickets":["ATL-284"],"smoke":"passed","at":"10:21 UTC"}'],
  ['gh pr list --state open --limit 20', '#482  ATL-291  Mobile navigation   QA pending\n#479  ATL-287  Empty cart copy     In review'],
  ['gh run view 931 --log-failed', 'checkout.spec.ts:72\nExpected: “Order confirmed”\nReceived: “Processing”\n1 failed, 31 passed'],
].map(([command, output], i) => ({command, output, time: ['10:41:04', '10:41:12', '10:41:22', '10:41:38'][i], exit: 0}))
// Reading a failed CI job succeeds. The original child command failed.
export const failed = { command: 'bun test checkout.spec.ts', output: tools[3].output, exit: 1, time: '10:38:21' }
export const files = [
  ['src/navigation/Drawer.tsx', 'M'], ['src/cart/EmptyCart.tsx', 'M'],
  ['tests/checkout.spec.ts', 'M'], ['tests/navigation.spec.ts', 'A'],
]
export const states = ['busy', 'offline', 'empty', 'no-provider']
export const leadID = 'sess_atlas'
export const sid = id => 'sess_atl_' + id

export function history(c) {
  const events = []
  const session = c ? sid(c.id) : leadID
  let turn = 0
  function add(type, payload, seconds, status = 'completed') {
    const seq = events.length + 1
    events.push({ id: session + '_' + seq, session_id: session, seq, type, status,
      role: type.startsWith('user.') ? 'user' : 'assistant', created_at: ago(seconds),
      payload: { run_id: session + '_run_' + turn, ...payload } })
  }
  function start(text, s) {
    turn++
    add('user.message.completed', {text}, s)
    add('session.status.updated', {status: 'running', run_kind: 'message'}, s)
    add('agent.run.started', {provider: c?.agent || 'codex'}, s, 'started')
  }
  function command(tool, s) {
    const id = 'cmd_' + events.length
    const payload = { tool_call_id: id, item_id: id, name: 'exec_command', command: tool.command }
    add('tool.call.started', payload, s, 'started')
    add('tool.call.completed', {...payload, exit_code: tool.exit, aggregated_output: tool.output}, s-1, tool.exit ? 'failed' : 'completed')
  }
  function finish(s) {
    add('agent.run.completed', {provider: c?.agent || 'codex'}, s)
    add('session.status.updated', {status:'idle'}, s)
  }
  if (c) {
    const s = 60 + c.index * 60
    start(c.detail + ' for ' + c.key + '.', s + 45)
    if (c.state === 'approval') add('agent.permission.requested', permission, s, 'started')
    else if (c.state === 'question') add('agent.input.requested', {
      request_id:'copy', text: question, delivery:'async',
      questions:[{id:'copy_label',question,options:choices.map(label => ({label}))}],
    }, s, 'started')
    else if (c.state === 'failed') {
      command(failed, s+2)
      add('agent.run.failed', {error:'Checkout failed after 5s waiting for confirmation.'}, s, 'failed')
      add('session.status.updated', {status:'failed'}, s)
    } else {
      add('agent.message.completed', { text: c.id === 284 ? summary : c.title }, s+1)
      if (c.status === 'idle') finish(s)
    }
    return events
  }
  for (let i=0; i<119; i++) {
    const task = children[i % children.length]
    const s = (120-i)*180
    start('Review ' + task.key + ' for build ' + (810+i) + '. ' + task.detail + '.', s)
    command({ command: 'git log -1 --grep=' + task.key, output: task.title, exit: 0 }, s-10)
    if (i === 118) add('file.change.completed', {item_id:'edits', paths:files.map(([path])=>path)}, s-12)
    add('agent.message.completed', {text:'I checked ' + task.label.toLowerCase() + ' against build ' + (810+i) + '. Release status still needs confirmation.'}, s-20)
    finish(s-21)
  }
  start(prompt, 60)
  tools.forEach((tool,i) => command(tool, [56,48,38,22][i]))
  add('agent.message.completed', {text: markdown}, 1)
  const total = {totalTokens: 98000, inputTokens: 94000, outputTokens:4000, cachedInputTokens:24000}
  add('provider.codex.event', {provider:'codex', provider_event_type:'thread/tokenUsage/updated',
    raw:{tokenUsage:{total, last:total, modelContextWindow:258400}}, usage:{total_tokens:98000, context_id:'atlas'}}, 1)
  finish(0)
  return events
}
