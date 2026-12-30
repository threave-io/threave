// Run after building web. Active requests are handled by the synthetic
// brokers. The two clients never share storage, cookies or a service worker.
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { withAtlas } from './atlas-server.mjs'
import { permission, question } from './atlas.mjs'

const out = '.tmp/modernization/recovery/'
await mkdir(out, {recursive:true})
await withAtlas(async ({baseURL,children,leadID}) => {
  const browser = await chromium.launch()
  const errors = []
  const requests = []
  const traces = []
  const clients = []
  const client = async (name,width,height) => {
    const context = await browser.newContext({viewport:{width,height}, reducedMotion:'reduce',
      hasTouch:width<600, isMobile:width<600, serviceWorkers:'block'})
    await context.route(url => /^https?:/.test(url.protocol) && url.origin !== baseURL, route => route.abort())
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', req => {
      const url = new URL(req.url())
      if (url.origin !== baseURL) return
      if (url.pathname.endsWith('/activity/stream')) {
        traces.push({name,cursor:url.searchParams.get('after_cursor')})
      }
      if (req.method() === 'POST' && /\/(answer|resolve)$/.test(url.pathname)) requests.push({name,path:url.pathname})
    })
    clients.push(page)
    return page
  }
  const api = async path => {
    const response = await fetch(baseURL + '/api/sessions' + path)
    assert.ok(response.ok, String(response.status))
    return response.json()
  }
  async function disconnect(page) {
    await page.context().setOffline(true)
    await page.getByTestId('offline-session-status').waitFor()
  }
  async function reconnect(page) {
    const ready = page.waitForResponse(res => res.url().includes('/activity/stream') && res.ok())
    await page.context().setOffline(false)
    await ready
    await page.getByTestId('offline-session-status').waitFor({state:'detached'})
  }
  try {
    const desktop = await client('desktop',1280,800)
    const phone = await client('phone',390,844)
    const reads = []
    desktop.on('request', req => {
      if (req.method() === 'POST' && req.url().endsWith('/sessions/read')) reads.push(req.postDataJSON())
    })
    const trigger = (page, unread) => page.getByRole('button', {
      name: 'Inbox, 2 sessions waiting for you' + (unread ? ', 2 unread outcomes' : ''), exact:true,
    })
    await desktop.goto(baseURL + '/sessions/' + leadID)
    // Browser Back into earlier evidence must not consume a later result.
    const anchoredID = children['ATL-284']
    const previous = await api('/'+anchoredID)
    await phone.goto(baseURL + '/sessions/' + leadID)
    await phone.getByRole('button',{name:'Open sessions'}).click()
    await trigger(phone,true).waitFor()
    await trigger(desktop,true).waitFor()
    await desktop.evaluate(([id,parent])=>{
      history.pushState({},'', '/sessions/'+id+'?event_seq=1')
      history.pushState({},'', '/sessions/'+parent)
    },[anchoredID,leadID])
    await desktop.goBack()
    await desktop.locator('[data-transcript-row].ring-2').first().waitFor()
    await desktop.getByRole('textbox',{name:'Prompt',exact:true}).focus()
    await desktop.goForward()
    await trigger(desktop,true).waitFor()
    await trigger(phone,true).waitFor()
    assert.equal((await api('/'+anchoredID)).read_seq,previous.read_seq)
    assert.ok(!reads.some(item=>item.session_id===anchoredID))
    await trigger(desktop,true).click()
    await desktop.getByRole('menuitem',{name:'Dismiss unread outcomes'}).click()
    await trigger(desktop,false).waitFor()
    assert.deepEqual(reads.filter(item => item.session_id !== leadID).map(item => item.session_id).sort(),
      [children['ATL-284'],children['ATL-281']].sort())
    assert.ok(reads.every(item => item.seq > 0 && !item.all))
    await trigger(phone,false).waitFor({timeout:15000})
    // A pin is durable metadata, not another result. Inspect both lineage paths.
    const resultID = children['ATL-284']
    const beforePin = await api('/'+resultID)
    const row = desktop.locator('[data-session-id="'+resultID+'"]')
    await row.hover()
    await row.getByRole('button',{name:'Pin session'}).click()
    await row.getByRole('button',{name:'Unpin session'}).waitFor()
    for (const suffix of ['/children','/children?recursive=true']) {
      const child = (await api('/'+leadID+suffix)).sessions.find(child=>child.id===resultID)
      assert.ok(child.last_event_seq > beforePin.last_event_seq)
      assert.ok(child.last_outcome_seq>0)
      assert.equal(child.last_outcome_seq,beforePin.last_outcome_seq)
    }
    await phone.reload()
    await phone.getByRole('button',{name:'Open sessions'}).click()
    await trigger(phone,false).waitFor()
    await desktop.reload()
    await trigger(desktop,false).click()
    await desktop.getByRole('menuitem',{name:/ATL-291/}).press('Enter')
    await desktop.getByRole('group',{name:'Permission required',exact:true}).waitFor()
    await desktop.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Permission required')
    assert.deepEqual(requests,[])
    const cases = [
      ['ATL-291','Permission required', permission.command,'Deny','agent.permission.resolved','permission_events'],
      ['ATL-287','Agent question', question,'Browse products','agent.input.answered','input_events'],
    ]
    for (const [key,label,detail,decision,terminal,snapshot] of cases) {
      const id = children[key]
      const url = baseURL + '/sessions/' + id
      const panel = page => page.getByRole('group',{name:label,exact:true})
      const before = await api('/'+id+'/events')
      assert.equal(before[snapshot].length,1)
      for (const page of clients) {
        await page.goto(url)
        await panel(page).waitFor()
        assert.ok((await panel(page).innerText()).includes(detail))
      }
      await disconnect(desktop)
      assert.equal(await panel(desktop).count(),0)
      await reconnect(desktop)
      await panel(desktop).waitFor()
      await disconnect(desktop)
      await phone.screenshot({path:out+key+'-phone.png'})
      const confirmed = phone.waitForResponse(res => res.request().method()==='POST' && /\/(answer|resolve)$/.test(res.url()))
      await panel(phone).getByRole('button',{name:new RegExp(decision,'i')}).click()
      if (label === 'Agent question') {
        assert.equal(requests.filter(item=>item.path.endsWith('/answer')).length,0)
        await phone.getByRole('button',{name:'Submit',exact:true}).click()
      }
      assert.ok((await confirmed).ok())
      await panel(phone).waitFor({state:'detached'})
      await reconnect(desktop)
      await panel(desktop).waitFor({state:'detached'})
      await desktop.reload()
      await desktop.getByRole('log').first().waitFor()
      const after = await api('/'+id+'/events')
      assert.deepEqual(after[snapshot],[])
      const event = after.events.filter(e=>e.type===terminal)
      assert.equal(event.length,1)
      assert.equal(event[0].payload.session_pending_permission_count,0)
      assert.equal(event[0].payload.session_pending_input_count,0)
      assert.equal(new Set(after.events.map(e=>e.seq)).size,after.events.length)
      assert.deepEqual(after.events.map(e=>e.seq),after.events.map(e=>e.seq).sort((a,b)=>a-b))
      assert.deepEqual(after.events.slice(0,before.events.length),before.events)
      const summary = (await api('')).sessions.find(s=>s.id===id)
      assert.equal(summary.pending_permission_count ?? 0,0)
      assert.equal(summary.pending_input ?? false,false)
      for (const page of clients) assert.equal(await panel(page).count(),0)
      console.log(key, 'two reconnects, one decision and matching durable history')
    }
    assert.equal(requests.length,2)
    assert.ok(requests.every(r=>r.name==='phone'))
    assert.deepEqual(errors,[])
    assert.ok(traces.filter(t=>t.name==='desktop' && Number(t.cursor)>0).length>=4)
    await writeFile(out+'report.json',JSON.stringify({requests,traces,errors},null,2))
  } catch (error) {
    for (const [i,page] of clients.entries()) {
      await page.screenshot({path:out+'failure-'+i+'.png'}).catch(()=>{})
    }
    console.error(errors,traces)
    throw error
  } finally {
    await browser.close()
  }
})
