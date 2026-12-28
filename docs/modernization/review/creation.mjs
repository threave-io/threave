// Exercise real creation and idempotent first delivery against the disposable Atlas service.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

const out = '.tmp/modernization/creation/'
await mkdir(out,{ recursive:true })
async function exercise({baseURL,leadID,workspace},available,loseCreation=false) {
  const browser = await chromium.launch()
  const page = await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block', reducedMotion:'reduce'})
  await page.route(url=>/^https?:/.test(url.protocol) && url.origin!==baseURL,r=>r.abort())
  page.setDefaultTimeout(8000)
  const errors = []
  const creates = []
  const sends = []
  page.on('pageerror',error=>errors.push(error.message))
  page.on('request',req=>{
    if (req.method()!=='POST') return
    const path=new URL(req.url()).pathname
    if (path==='/api/sessions') creates.push(req.postDataJSON())
    if (path.endsWith('/messages')) sends.push(req.postDataJSON())
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const dialog=page.getByRole('dialog',{name:'Create session',exact:true})
  try {
    await page.goto(baseURL+(leadID?'/sessions/'+leadID:'/'))
    if (!leadID) {
      await page.getByRole('heading',{name:'Start your first task'}).waitFor()
      if (!available) await page.getByText('No coding agent or Direct model endpoint is available.').waitFor()
      await button('Hide guide').click()
      await page.reload()
      await button('Guide').click()
      await page.getByRole('heading',{name:'Start your first task'}).waitFor()
      if (available) {
        await button('Audit a layout').click()
        const starter = dialog.getByLabel('What do you want to work on?')
        assert.match(await starter.inputValue(),/Audit the layout/)
        await page.keyboard.press('Escape')
        await dialog.waitFor({state:'detached'})
        assert.deepEqual(creates,[])
        assert.deepEqual(sends,[])
      }
    }
    await button('New session').first().click()
    const task=dialog.getByLabel('What do you want to work on?')
    await task.waitFor()
    assert.equal(await task.inputValue(),'')
    if (!available) {
      await dialog.getByText(/No supported agent is available/).waitFor()
      assert.ok(await dialog.getByRole('button',{name:'Create',exact:true}).isDisabled())
      assert.equal(creates.length,0)
      await page.screenshot({path:out+'no-provider.png'})
      return
    }
    await button('Review changes').click()
    const input=await task.inputValue()
    assert.ok(input.length>0)
    await task.fill(input+' Include keyboard access.')
    await dialog.getByLabel('Title',{exact:true}).fill('Review mobile navigation')
    assert.ok(await dialog.getByRole('radio',{name:'Ask',exact:true}).isChecked())
    assert.equal(creates.length,0)
    await page.evaluate(()=>document.fonts.ready)
    for (const [width,height] of [[1280,800],[390,844],[320,560]]) {
      await page.setViewportSize({width,height})
      await page.screenshot({path:out+width+'.png',animations:'disabled'})
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.clientHeight<=innerHeight))
    }
    await page.setViewportSize({width:1280,height:800})
    if (loseCreation) {
      await page.route(baseURL+'/api/sessions',async route=>{
        const response=await route.fetch()
        assert.equal(response.status(),201)
        await route.fulfill({status:503,json:{error:'Missing receipt'}})
      },{times:1})
      await task.press('Control+Enter')
      await dialog.getByText(/Check Sessions before creating again/).waitFor()
      assert.equal(await task.inputValue(),input+' Include keyboard access.')
      await task.press('Control+Enter')
      assert.equal(await dialog.locator('[type="submit"]').count(),0)
      await page.screenshot({path:out+'uncertain.png'})
      await dialog.getByRole('button',{name:'Close',exact:true}).last().click()
      await dialog.waitFor({state:'detached'})
      await page.getByText('Review mobile navigation',{exact:true}).first().waitFor()
      const {sessions}=await (await fetch(baseURL+'/api/sessions')).json()
      assert.equal(sessions.filter(s=>s.title==='Review mobile navigation').length,1)
      assert.equal(creates.length,1)
      assert.deepEqual(sends,[])
      assert.deepEqual(errors,[])
      console.log('Unconfirmed creation held for review, one session and zero prompts')
      return
    }
    // Simulate a dropped response after the server has accepted the request.
    await page.route('**/messages',async route=>{
      const response=await route.fetch()
      assert.ok(response.ok())
      await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Receipt unavailable'})})
    },{times:1})
    const created=page.waitForResponse(r=>r.request().method()==='POST' && r.url()===baseURL+'/api/sessions')
    await task.press('Control+Enter')
    const {session_id:id}=await (await created).json()
    await dialog.getByText('Receipt unavailable').waitFor()
    await page.screenshot({path:out+'recovery.png'})
    await page.context().setOffline(true)
    await dialog.getByText(/Offline/).first().waitFor()
    assert.equal(await task.inputValue(),input+' Include keyboard access.')
    assert.ok(await button('Retry first prompt').isDisabled())
    await page.context().setOffline(false)
    await dialog.getByText(/Offline/).first().waitFor({state:'detached'})
    assert.equal(await task.inputValue(),input+' Include keyboard access.')
    await button('Retry first prompt').click()
    await dialog.waitFor({state:'detached'})
    assert.equal(creates.length,1)
    assert.equal(creates[0].workspace_path,workspace)
    assert.equal(creates[0].agent_options.codex.permission_policy,'ask')
    assert.equal(sends.length,1)
    assert.ok(sends[0].client_submission_id)
    assert.equal(new Set(sends.map(s=>s.client_submission_id)).size,1)
    const response=await fetch(baseURL+'/api/sessions/'+id+'/events')
    const { events }=await response.json()
    const prompts=events.filter(e=>e.type==='user.message.completed')
    assert.equal(prompts.length,1)
    assert.equal(prompts[0].payload.text,input+' Include keyboard access.')
    assert.deepEqual(errors,[])
    console.log('One creation and one durable prompt after lost receipt, submissions',sends.length)
  } catch (error) {
    await page.screenshot({path:out+'failure.png'})
    console.error(errors,(await page.locator('body').innerText()).slice(-640))
    throw error
  } finally { await browser.close() }
}
await withAtlas(info=>exercise(info,true))
await withAtlas(info=>exercise(info,true),{count:0})
await withAtlas(info=>exercise(info,false),{count:0,available:false})
await withAtlas(info=>exercise(info,true,true))
