// Use an installed Playwright WebKit runtime and the disposable Atlas broker.
import assert from 'node:assert/strict'
import { webkit } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'
import { permission } from './atlas.mjs'

for (const navigation of ['Inbox','document']) await withAtlas(async ({baseURL,leadID,children})=>{
  const browser=await webkit.launch({executablePath:process.env.THREAVE_TEST_WEBKIT})
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,
    isMobile:true,reducedMotion:'reduce',serviceWorkers:'block'})
  const errors=[]
  page.setDefaultTimeout(10000)
  page.on('pageerror',err=>errors.push(err.message))
  await page.route(url=>/^https?:/.test(url.protocol)&&url.origin!==baseURL,r=>r.abort())
  const prompt=page.getByRole('textbox',{name:'Prompt',exact:true})
  try {
    await page.goto(baseURL+'/sessions/'+leadID)
    await prompt.fill('Keep draft through rotation')
    for (const [width,height] of [[390,844],[844,390],[320,520],[390,844]]) {
      await page.setViewportSize({width,height})
      await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth &&
        document.querySelector('textarea[aria-label="Prompt"]')?.getBoundingClientRect().bottom<=innerHeight+1)
      assert.equal(await prompt.inputValue(),'Keep draft through rotation')
    }
    const id=children['ATL-291']
    if (navigation==='document') {
      await page.goto(baseURL+'/sessions/'+id)
    } else {
      await page.getByRole('button',{name:'Open sessions'}).tap()
      await page.getByRole('button',{name:/^Inbox,/}).tap()
      await page.getByRole('menuitem',{name:/ATL-291/}).tap()
    }
    const panel=page.getByRole('group',{name:'Permission required',exact:true})
    await panel.waitFor()
    assert.ok((await panel.innerText()).includes(permission.command))
    await panel.getByRole('button',{name:/Deny/i}).tap()
    await panel.waitFor({state:'detached'})
    const {events}=await (await fetch(baseURL+'/api/sessions/'+id+'/events')).json()
    assert.equal(events.filter(e=>e.type==='agent.permission.resolved').length,1)
    await page.goBack()
    await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Prompt"]')?.value==='Keep draft through rotation')
    assert.deepEqual(errors,[])
    console.log('WebKit',browser.version(),navigation,'touch denial, viewport change, Back and draft passed')
  } catch(error) {
    console.error(errors,(await page.locator('body').innerText()).slice(-360))
    await page.screenshot({path:'.tmp/modernization/webkit-failure.png'})
    throw error
  } finally {await browser.close()}
})
