// Run from the train root after building web. Chromium intercepts ALL traffic.
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { sizes, children, workspace, files, branch, title, leadID, sid, history, clock, ago, caveat, tools } from './atlas.mjs'

const compare = process.argv.includes('--compare')
const out = compare ? '.tmp/modernization/performance' : '.tmp/modernization/baseline'
await mkdir(out, {recursive:true})
const browser = await chromium.launch()
const results = { browser:browser.version(), observations:[], errors:[] }
const base = 'https://atlas.invalid'
const turns = history()
const latest = turns.length
const data = new Map([[leadID, turns], ...children.map(c=>[sid(c.id),history(c)])])
const snapshot = [null,...children].map((c,i) => {
  const id = c ? sid(c.id) : leadID
  const log = data.get(id)
  const n = log.length
  return { id, title:c?.title || title, agent_type:c?.agent || 'codex', status:c?.status || 'idle',
    workspace_path:workspace, event_count:n, last_event_seq:n, read_seq:c?.state === 'unread' ? 0 : n,
    tool_count:log.filter(e=>e.type==='tool.call.started').length,
    created_at:log[0].created_at, updated_at:log.at(-1).created_at, last_activity_at:ago(i*60),
    completed_at:null, archived_at:null, pinned_at:c ? null : ago(60), muted:c?.state==='muted',
    pending_input:c?.state==='question', pending_permission_count:c?.state==='approval'?1:0,
    parent_session_id:c ? leadID : undefined, lineage_depth:c?1:0, child_count:c ? 0 : 20 }
})
const browse = {root_path:workspace,path:'',git_summary:{branch,added:1,modified:3,deleted:0},
  entries:files.map(([path,git_status])=>({path,name:path.split('/').pop(),type:'file',size_bytes:1680,modified_at:ago(150),git_status}))}
function pageOf(log, query) {
  const before = Number(query.get('before_seq')) || Infinity
  const after = Number(query.get('after_seq')) || 0
  const eligible = log.filter(e => e.seq < before && e.seq > after)
  const count = Number(query.get('turns')) || Infinity
  const start = eligible.filter(e=>e.role==='user').slice(-count)[0]?.seq ?? after+1
  const events = eligible.filter(e=>e.seq>=start)
  const end = events.at(-1)?.seq || 0
  return {events, page:{first_seq:events[0]?.seq || 0, last_seq:end, server_last_seq:log.length,
    has_older:start>1 && after===0, has_newer:end<log.length && before!==Infinity, starts_mid_turn:false, ends_mid_turn:false}}
}
async function baseline(width,height,variant='baseline') {
  const dist = variant==='original' ? (process.env.THREAVE_BASELINE_DIST || '../threave-bench/web/dist') : 'web/dist'
  const page = await browser.newPage({viewport:{width,height}, serviceWorkers:'block',
    hasTouch:width<600,isMobile:width<600,reducedMotion:'reduce',colorScheme:'dark',timezoneId:'UTC'})
  page.setDefaultTimeout(5500)
  const sessions = structuredClone(snapshot)
  const requests = []
  let providerAvailable = true
  const result = {variant,width,height,history:latest,tail:pageOf(turns,new URLSearchParams('turns=50')).events.length}
  results.observations.push(result)
  await page.clock.setFixedTime(new Date(clock))
  await page.addInitScript(() => {
    window.streams=[]
    window.EventSource = class extends EventTarget {
      constructor(url) {
        super()
        this.url=url
        window.streams.push(this)
        setTimeout(()=>{ if (!this.closed) this.onopen?.(new Event('open')) }, 10)
      }
      close() { this.closed=true }
    }
  })
  page.on('pageerror',e=>results.errors.push(e.message))
  await page.route('**/*',async route=>{
    const req=route.request()
    const {origin,pathname:p,searchParams:q,search} = new URL(req.url())
    if (origin!==base) {results.errors.push('unexpected origin '+origin);return route.abort()}
    if (!p.startsWith('/api/')) {
      const asset = p.startsWith('/sessions/') || p==='/' ? '/index.html' : p
      return route.fulfill({path:dist+asset})
    }
    requests.push(req.method()+' '+p+search)
    const send = json => route.fulfill({json})
    const body = req.postDataJSON() || {}
    if (p==='/api/sessions' && req.method()==='POST') {
      sessions.unshift({...snapshot[0],id:'sess_new', title:'Untitled session', event_count:0, tool_count:0, last_event_seq:0,read_seq:0,child_count:0,pinned_at:null})
      return send({session_id:'sess_new'})
    }
    if (p==='/api/sessions') return send({sessions,event_cursor:5000})
    if (p==='/api/sessions/read') return send({reads:Object.fromEntries(sessions.map(s=>[s.id,s.read_seq]))})
    if (p.endsWith('/activity/watch')) return send({connected:true,session_id:body.session_id || ''})
    if (p==='/api/health') return send({status:'ok'})
    if (p==='/api/workspaces/roots') return send({roots:[{id:'atlas',path:workspace,name:'atlas-web',default:true}]})
    if (p.endsWith('/files') || p.endsWith('/browse')) return send(browse)
    if (p.endsWith('/options') && !providerAvailable) return route.fulfill({status:503,json:{error:'Codex is unavailable on this server.'}})
    if (p.endsWith('/options')) return send({default_model:'gpt-5.4',models:[],collaboration_modes:[]})
    if (p.endsWith('/skills') || p==='/api/user-skills') return send({skills:[],errors:[]})
    if (p.endsWith('/queued-messages')) return send({messages:[]})
    if (p.endsWith('/schedules')) return send({schedules:[]})
    if (p.endsWith('/goal')) return send({goal:null})
    if (p.endsWith('/host')) return send({config:{present:false,valid:false,errors:[]},runtime:{status:'stopped'},services:[]})
    if (p.includes('/submissions/')) return send({state:'not_received'})
    if (p.endsWith('/messages') && !providerAvailable) return route.fulfill({status:503,json:{error:'Codex is unavailable on this server.'}})
    if (p.endsWith('/messages')) return send({session_id:'sess_new',status:'running',run_id:'demo'})
    if (p.startsWith('/api/notifications/')) return send({supported:false,acknowledged:true})
    if (p.endsWith('/performance')) return send({saved:true})
    const session=sessions.find(s=>p.split('/')[3]===s.id)
    if (session && p.endsWith('/agent-options/runtime')) {
      session.agent_options=body.options
      return send({session,applied:true})
    }
    if (session && p.endsWith('/events')) return send(pageOf(data.get(session.id)||[],q))
    if (session && p.endsWith('/'+session.id)) return send(session)
    results.errors.push('unhandled '+p)
    return route.fulfill({status:404,json:{error:'unhandled '+p}})
  })
  const shot = name => compare ? undefined : page.screenshot({path:out+'/'+width+'-'+name+'.png',animations:'disabled'})
  const chat = page.locator('.chat-scroll-area')
  const ready = () => page.getByText(caveat,{exact:false}).first().waitFor()
  const row = id => page.locator('[data-session-id="'+id+'"] .session-select:visible')
  const btn = name => page.getByRole('button',{name,exact:true})
  try {
    const client = compare ? await page.context().newCDPSession(page) : null
    async function heap() {
      await client.send('HeapProfiler.collectGarbage')
      return (await client.send('Runtime.getHeapUsage')).usedSize
    }
    await page.goto(base+'/sessions/'+leadID)
    await ready()
    result.coldToTextMs = Math.round(await page.evaluate(()=>performance.now()))
    await page.waitForTimeout(450)
    result.initialRequests=requests.slice()
    result.chat=await chat.evaluate(e=>({width:e.clientWidth,height:e.clientHeight,scrollHeight:e.scrollHeight,rows:e.querySelectorAll('[data-transcript-row]').length}))
    if (compare) result.coldHeap = await heap()
    await shot('audit')
    assert.equal(result.initialRequests.filter(r=>r.includes('/events?')).length,1)
    if (width===1280) {
      await page.evaluate(()=>localStorage.setItem('gorchestra.pane-widths.v1',JSON.stringify({left:280,right:300})))
    }
    if (width===1280 || width===390) {
      if (width===390) await btn('Open sessions').click()
      const expand=btn('Expand '+title)
      result.collapsed=await expand.isVisible()
      if (result.collapsed) await expand.click()
      if (width===390) await shot('tree')
      if (compare) await page.evaluate(() => {
        document.addEventListener('click', () => {
          const start = performance.now()
          const observer = new MutationObserver(() => {
            if (!document.querySelector('[aria-label="Permission required"]')) return
            window.approvalMs = Math.round(performance.now() - start)
            observer.disconnect()
          })
          observer.observe(document.body, { childList:true, subtree:true })
        }, {capture:true,once:true})
      })
      const start=performance.now()
      await row(sid(291)).click()
      await page.getByText('Allow once',{exact:false}).first().waitFor()
      result.switchToPermissionMs=Math.round(performance.now()-start)
      if (compare) result.clickToPanelMs=await page.evaluate(()=>window.approvalMs)
      await shot('permission')
      if (width===390) await btn('Open sessions').click()
      await row(leadID).click()
      await ready()
    }
    if (width===1280) {
      await page.waitForTimeout(300)
      if (!compare) {
        await page.getByText(tools.at(-1).command,{exact:true}).first().click()
        await page.getByText('Received:',{exact:false}).first().waitFor()
        await shot('command')
        await page.getByText(tools.at(-1).command,{exact:true}).first().click()
      }
      result.scroll=await chat.evaluate(async el=>{
        const frames=[]
        let last=performance.now()
        const end=el.scrollHeight-el.clientHeight
        for(let i=0;i<60;i++){
          el.scrollTop=end-1400*Math.sin(Math.PI*i/59)
          await new Promise(requestAnimationFrame)
          const now=performance.now()
          frames.push(now-last)
          last=now
        }
        return {frames:frames.length,elapsedMs:Math.round(frames.reduce((x,y)=>x+y)),maxMs:Math.round(Math.max(...frames)),distanceFromEnd:el.scrollHeight-el.scrollTop-el.clientHeight}
      })
      await page.context().setOffline(true)
      await page.waitForTimeout(350)
      await page.getByText(/Offline · Showing saved history/).first().waitFor()
      await shot('offline')
      await page.context().setOffline(false)
      await page.waitForTimeout(1200)
      await ready()
      await page.getByText(/Offline · Showing saved history/).first().waitFor({state:'hidden'})
      await shot('resumed')
      result.reconnected=await page.evaluate(()=>({streams:window.streams.filter(s=>!s.closed).map(s=>s.url),online:navigator.onLine}))
      result.stream=await page.evaluate(async ({latest,leadID,clock})=>{
        const source=window.streams.findLast(s=>!s.closed && s.url.includes('activity/stream'))
        const start=performance.now()
        for(let i=1;i<=60;i++){
          const event={id:'live_'+i,seq:latest+i,global_seq:5000+i,session_id:leadID,
            type:'agent.message.completed',role:'assistant',status:'completed',created_at:new Date(clock+i*50).toISOString(),
            payload:{text:'Checked release record '+i+' of 60.',run_id:'followup'}}
          source.dispatchEvent(new MessageEvent(event.type,{data:JSON.stringify(event)}))
          await new Promise(resolve=>setTimeout(resolve,50))
        }
        return {count:60,elapsedMs:Math.round(performance.now()-start)}
      },{latest,leadID,clock})
      await page.getByText('Checked release record 60 of 60.',{exact:false}).first().waitFor()
      result.stream.visibleAtEnd=await chat.evaluate(e=>e.scrollHeight-e.scrollTop-e.clientHeight)
      if (compare) {
        result.endHeap = await heap()
        result.requests = requests.length
        console.log(variant, result.coldToTextMs, result.switchToPermissionMs, result.scroll.maxMs, result.stream.elapsedMs, result.endHeap)
        return
      }
      await btn('Create session').click()
      await page.getByRole('dialog').waitFor()
      await shot('create')
      await btn('Create').click()
      await page.waitForURL(/untitled-session|sess_new/)
      const input=page.getByRole('textbox',{name:'Prompt'})
      await input.waitFor()
      await shot('empty')
      result.autofocus=await input.evaluate(el=>el===document.activeElement)
      if (!result.autofocus) await input.click()
      await input.fill('Review the release.')
      await Promise.all([page.waitForResponse('**/sess_new/messages'),input.press('Enter')])
      await page.waitForTimeout(400)
      result.promptSubmitted=true
      providerAvailable=false
      await page.goto(base+'/sessions/sess_new')
      await input.waitFor()
      await input.fill('Review the release.')
      const [unavailable] = await Promise.all([page.waitForResponse('**/sess_new/messages'),input.press('Enter')])
      assert.equal(unavailable.status(),503)
      await page.waitForTimeout(350)
      await shot('no-provider')
      providerAvailable=true
      await page.goto(base+'/sessions/'+leadID)
      await ready()
      await page.waitForTimeout(350)
      await shot('narrow-inspector')
    }
  } catch(e) {
    await shot('debug')
    console.log((await page.locator('body').innerText()).slice(-1700),requests.slice(-10))
    throw e
  } finally {
    await page.close()
    await writeFile(out+'/results.json',JSON.stringify(results,null,2))
  }
  console.log(width, result.chat)
}
try {
  if (compare) {
    for (let i=0;i<3;i++) {
      for (const variant of i%2 ? ['candidate','original'] : ['original','candidate']) {
        await baseline(1280,800,variant)
      }
    }
  } else for (const [w,h] of sizes) await baseline(w,h)
  assert.deepEqual(results.errors,[])
} finally {await browser.close()}
