import type { AgentEvent, Session } from './api'
import { latestWorkReport } from './work-report'

const parent = 'audit'
const children = Array.from({ length:100 }, (_, index) => ({
  id:'sess_'+index, parent_session_id:parent, title:'Shared name', agent_type:'codex',
  status:'idle', created_at:'2026-12-28T12:00Z', updated_at:'2026-12-28T12:00Z',
  workspace_path:'/repo', completed_at:null, archived_at:null, event_count:0, tool_count:0,
} satisfies Session))
const header = '| Session | Status | Evidence | Advice |\n| --- | --- | --- | --- |\n'
const row = '| [ATL-284](/sessions/sess_1) Search | Deployed | Smoke passed | Archive |'
function message(seq: number, text = header+row): AgentEvent {
  return { id:'evt_'+seq, seq, type:'agent.message.completed', status:'completed', role:'assistant',
    session_id:parent, created_at:'2026-12-28T12:00Z', payload:{ text } }
}

test.each([20,100])('source stays attached to exact reported IDs among %i siblings', count => {
  const source = message(21,header+row+'\n| sess_2 | Needs QA | PR #43 | Hold |')
  const report = latestWorkReport(parent, children.slice(0,count),[source,message(22,'Hello'),message(1)])
  expect(report?.event).toBe(source)
  expect(report?.rows.size).toBe(2)
  expect(report?.rows.get('sess_1')).toEqual({stage:'Deployed', label:'ATL-284', evidence:'Smoke passed', advice:'Archive'})
  expect(report?.rows.get('sess_2')?.stage).toBe('Needs QA')
})

test('cannot establish results from unrelated, failed, transient or quoted events', () => {
  expect(latestWorkReport(parent,children,[
    {...message(1),session_id:'other'}, {...message(2),status:'failed'},
    {...message(3),transient:true}, {...message(4),type:'user.message.completed'},
    message(5,'~~~\n'+header+row+'\n~~~'),
  ])).toBeNull()
})

test.each([row+'\n'+row, row.replace('/sessions/', 'https://other/sessions/'),
  row.replace('sess_1','sess_777'), row.replace('Deployed','Ready'),row.replace('Smoke passed',''),
  row.replace('Archive','Delete'), row+'\n'+header+row, row.replace('Smoke passed','a | b')])(
  'does not revive older advice if the newest report is ambiguous or incomplete %s', text => {
    const report = latestWorkReport(parent,children,[message(1),message(2,header+text)])
    expect(report?.event.seq).toBe(2)
    expect(report?.rows.size).toBe(0)
  })
