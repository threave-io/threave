// Only run mutations inside the disposable Atlas database.
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

await withAtlas(async ({baseURL,leadID,children})=>{
  const browser=await chromium.launch()
  const page=await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block'})
  page.setDefaultTimeout(7000)
  const errors=[], archives=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('request',req=>{
    if (req.url().endsWith('/archive-child')) archives.push(req.postDataJSON())
  })
  await page.route(url=>/^https?:/.test(url.protocol)&&url.origin!==baseURL,r=>r.abort())
  const branch=baseURL+'/api/sessions/'+leadID+'/children?recursive=true'
  const list=async()=> (await (await fetch(branch)).json()).sessions
  const row=page.locator('[data-session-id="'+leadID+'"]')
  const dialog=page.getByRole('dialog')
  const button=name=>dialog.getByRole('button',{name,exact:true})
  const open=async (name,keyboard=false)=>{
    if (keyboard) await row.locator('.session-select').press('Shift+F10')
    else await row.click({button:'right'})
    await page.getByRole('menuitem',{name}).click()
    await dialog.getByRole('list').waitFor()
  }
  try {
    await page.goto(baseURL+'/sessions/'+leadID)
    await row.locator('[aria-expanded="true"]').click()
    const before=await list()
    assert.equal(before.length,20)
    await open(/Mark all subagents/,true)
    await button('Cancel').click()
    assert.deepEqual((await list()).map(s=>s.read_seq),before.map(s=>s.read_seq))
    await open(/Mark all subagents/)
    await dialog.getByRole('button',{name:/Mark as read \(/}).click()
    await dialog.waitFor({state:'detached'})
    const read=await list()
    for (const child of read) assert.ok((child.read_seq??0)>=(child.last_outcome_seq??0))
    const eligible=read.filter(s=>s.status!=='running'&&!s.pending_input&&!s.pending_permission_count)
    await open(/Archive all subagents/)
    await page.setViewportSize({width:320,height:640})
    await dialog.screenshot({path:'.tmp/modernization/subagents.png'})
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
    assert.equal(archives.length,0)
    await button('Archive ('+eligible.length+')').click()
    await dialog.getByText(eligible.length+' archived · 0 unconfirmed',{exact:true}).waitFor()
    assert.deepEqual(archives.map(a=>a.child_session_id).sort(),eligible.map(s=>s.id).sort())
    const kept=await list()
    assert.equal(kept.length,20-eligible.length)
    assert.ok(kept.some(s=>s.id===children['ATL-291']&&s.pending_permission_count))
    assert.ok(kept.some(s=>s.id===children['ATL-287']&&s.pending_input))
    assert.ok(!(await (await fetch(baseURL+'/api/sessions/'+leadID)).json()).archived_at)
    assert.deepEqual(errors,[])
    console.log('Collapsed branch, keyboard, cancel, reads, phone, archive passed',eligible.length,'archived',kept.length,'kept')
  } catch(error) {
    console.error(errors,(await page.locator('body').innerText()).slice(-450))
    throw error
  } finally {await browser.close()}
})
