// Run after building web. The server lives only as long as the callback.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { branch, children, clock, files, history, title } from './atlas.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const dist = join(root, 'web/dist')

function chats(count) {
  if (!count) return []
  const rows = [...children]
  for (let i = rows.length; i < count; i++) {
    const id = 292 + i - children.length
    const key = 'ATL-' + id
    const label = 'Release follow-up ' + id
    rows.push({key, id, index:i, agent:'codex', label, title:key + ' · ' + label,
      detail:'Check release notes', status:'idle', state:'idle'})
  }
  const lead = { key:'lead', title, agent:'codex', events:history() }
  const report = lead.events.findLast(event=>event.type==='agent.message.completed').payload
  if (count===100) {
    const request = lead.events.findLast(event=>event.type==='user.message.completed').payload
    request.text = request.text.replace('20 sessions','100 sessions')
    report.text = report.text.replace('other 19','other 99').replace('\n\nKeep', [
      '', '| ATL-283 Form validation | In review | PR #485 · Validation | Hold |',
      '| ATL-282 Product gallery | In review | PR #486 · Gallery | Hold |', '', 'Keep',
    ].join('\n'))
  }
  report.text = report.text.replace(/^\| (ATL-\d+) /gm, '| [$1](/sessions/@$1) ')
  return [lead, ...rows.map(row => {
    const events = history(row)
    const message = row.status === 'running' ? events[0].payload.text : ''
    return {key:row.key, title:row.title, agent:row.agent, state:row.state, events, message}
  })]
}

// Generate a real branch and a mixed diff in a fresh, local-only repository.
// The server and git processes never inherit provider credentials or Git settings.
async function prepareWorkspace(dir, env) {
  const cwd = join(dir, 'atlas-web')
  await mkdir(env.HOME)
  await mkdir(cwd)
  const git = (...args) => execFileSync('git', args, {cwd, env})
  git('init', '-q', '-b', branch)
  for (const [path, status] of files) {
    await mkdir(dirname(join(cwd, path)), {recursive:true})
    if (status === 'M') await writeFile(join(cwd, path), '// Atlas baseline\n')
  }
  git('add', '.')
  git('-c', 'user.name=Atlas', '-c', 'user.email=atlas@example.invalid', 'commit', '-qm', 'Initial Atlas workspace')
  for (const [path] of files) await writeFile(join(cwd, path), '// Atlas review · ' + path + '\n')
}

export async function withAtlas(run, {count = 20, available = true} = {}) {
  assert.ok([0, 20, 100].includes(count), 'count must be 0, 20 or 100')
  assert.ok(!count || available, 'Use count 0 with no agents')
  await access(join(dist, 'index.html'))
  execFileSync('bun', ['run', 'dev:human:status'], {cwd:root})
  const dir = await realpath(await mkdtemp('/tmp/threave-atlas-'))
  try {
    const env = {
      PATH:process.env.PATH, HOME:join(dir,'home'), TMPDIR:dir,
      GIT_CONFIG_NOSYSTEM:'1', THREAVE_ATLAS_BROWSER:dist,
    }
    const binary = join(dir, 'atlas.test')
    execFileSync('go', ['test', '-c', '-o', binary, './internal/httpapi'], {cwd:root})
    await prepareWorkspace(dir, env)
    const child = spawn(binary, ['-test.run=^TestAtlasBrowser$'], {cwd:dir, env})
    const lines = createInterface({input:child.stdout})
    let log = ''
    child.stderr.on('data', data => { log += data })
    child.stdin.on('error', error => { log += error.message })
    const closed = once(child, 'close')
    const stopped = closed.then(([code,signal]) => {
      throw new Error('Atlas exited unexpectedly (' + (signal ?? code) + ')\n' + log)
    })
    const stop = () => child.stdin.end()
    const signals = ['SIGINT','SIGTERM','SIGHUP']
    for (const signal of signals) process.once(signal, stop)
    try {
      const ready = new Promise(resolve => {
        lines.on('line', line => {
          if (line.startsWith('ATLAS_READY ')) resolve(line.slice('ATLAS_READY '.length))
          else log += line + '\n'
        })
      })
      child.stdin.write(JSON.stringify({clock:new Date(clock), chats:chats(count), available}) + '\n')
      const info = JSON.parse(await Promise.race([ready, stopped]))
      console.log('Synthetic Atlas', info.baseURL + (info.leadID ? '/sessions/' + info.leadID : '/'))
      return await Promise.race([run(info), stopped])
    } finally {
      for (const signal of signals) process.off(signal, stop)
      stop()
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
      try {
        const [code] = await closed
        assert.equal(code, 0, log)
      } finally {
        clearTimeout(timer)
        lines.close()
      }
    }
  } finally {
    await rm(dir, {recursive:true, force:true})
  }
}

async function smoke({baseURL, leadID, children, workspace}) {
  const api = async (path, body) => {
    const response = await fetch(baseURL + '/api/sessions' + path, body && {
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
    })
    assert.ok(response.ok, path + ' returned ' + response.status)
    return response.json()
  }
  const all = async () => (await api('')).sessions
  const sessions = await all()
  assert.equal(sessions.length, 21)
  const session = id => sessions.find(s => s.id === id)
  assert.ok(session(leadID).pinned_at)
  assert.equal(session(leadID).event_count, history().length)
  const report=(await api('/'+leadID+'/events?tail=true&turns=2')).events.findLast(e=>e.type==='agent.message.completed')
  assert.ok(report.payload.text.includes('[ATL-284](/sessions/'+children['ATL-284']+')'))
  assert.ok(!report.payload.text.includes('/sessions/@'))
  assert.equal(sessions.filter(s => s.parent_session_id === leadID).length, 20)
  assert.equal(session(children['ATL-289']).status, 'failed')
  assert.ok(session(children['ATL-288']).muted)
  const approval = children['ATL-291'], question = children['ATL-287']
  assert.equal(session(approval).pending_permission_count, 1)
  assert.ok(session(question).pending_input)
  await api('/' + approval + '/permissions/approval_nav/resolve', {option_id:'decline'})
  await api('/' + question + '/requests/copy/answer', {answers:{copy_label:{answers:['Browse products']}}})
  const updated = await all()
  assert.equal(updated.find(s => s.id === approval).pending_permission_count ?? 0, 0)
  assert.ok(!updated.find(s => s.id === question).pending_input)
  const {session_id} = await api('', {title:'New audit', workspace_path:workspace, agent_type:'codex'})
  await api('/'+session_id+'/messages', {content:'Check release notes.'})
  const changed = await api('/'+leadID+'/files')
  assert.equal(changed.git_summary.branch, branch)
  assert.equal(changed.git_summary.modified, 3)
  assert.equal(changed.git_summary.added, 1)
  console.log('Atlas store, controls, creation, message submission and workspace passed.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await withAtlas(smoke)
  await withAtlas(async ({baseURL,leadID,children}) => {
    const api = async suffix => (await fetch(baseURL+'/api/sessions'+suffix)).json()
    const snapshot = await api('?limit=50')
    assert.equal(snapshot.sessions.filter(s=>s.parent_session_id===leadID).length,100)
    const {events}=await api('/'+leadID+'/events?tail=true&turns=2')
    const report=events.findLast(e=>e.type==='agent.message.completed').payload.text
    assert.ok(report.includes('other 99'))
    for(const ticket of ['284','291','287','289','283','282']) {
      const key='ATL-'+ticket
      assert.ok(report.includes('['+key+'](/sessions/'+children[key]+')'))
    }
    assert.equal(report.match(/In review/g).length,3)
    console.log('100 direct children under a 50-root limit, six exact sources and three reviews passed.')
  },{count:100})
}
