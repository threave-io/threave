// Build web first. Exercise the session shell with a synthetic blocked goal.
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

await withAtlas(async ({baseURL, leadID}) => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({colorScheme:'dark', reducedMotion:'reduce', serviceWorkers:'block'})
    page.setDefaultTimeout(6000)
    await page.route(url => /^https?:/.test(url.protocol) && url.origin !== baseURL, route => route.abort())
    const goal = {session_id:leadID, status:'blocked', revision:2, last_event_seq:2,
      objective:'Review the release evidence and resolve the navigation failures before shipping the new checkout experience.',
      blocked_reason:'Awaiting approval for the mobile snapshots.'}
    await page.route('**/goal', route => route.fulfill({json:{goal}}))
    const url = baseURL+'/sessions/'+leadID
    await page.goto(url)
    const dock = page.locator('.prompt-composer-shell')
    const panel = dock.getByRole('region',{name:'Session goal'})
    const prompt = dock.getByRole('textbox',{name:'Prompt',exact:true})
    await panel.waitFor()
    await prompt.fill('Keep this draft')
    for (const state of ['collapsed','expanded','editing']) {
      if (state === 'expanded') await panel.getByRole('button',{name:/Goal/}).click()
      if (state === 'editing') await panel.getByRole('button',{name:'Edit'}).click()
      for (const width of [1440,320]) {
        await page.setViewportSize({width,height:800})
        await dock.screenshot({path:'.tmp/modernization/goal-'+state+'-'+width+'.png'})
        const rects = await dock.evaluate(el => ['.session-goal','.prompt-surface'].map(selector => {
          const node = el.querySelector(selector)
          const {left,right,top,bottom} = node.getBoundingClientRect()
          const style = getComputedStyle(node)
          return {left,right,top,bottom,radii:['TopLeft','TopRight','BottomRight','BottomLeft'].map(
            corner => parseFloat(style['border'+corner+'Radius'])>0)}
        }))
        const [a,b] = rects
        assert.deepEqual([a.left,a.right,a.bottom],[b.left,b.right,b.top])
        assert.deepEqual(a.radii,[true,true,false,false])
        assert.deepEqual(b.radii,[false,false,true,true])
        assert.ok(a.left>=0 && a.right<=width)
        assert.ok(await dock.locator('form').getByRole('button',{name:'Goal',exact:true}).locator('svg').isVisible())
        assert.ok(await dock.evaluate(el=>el.scrollWidth<=el.clientWidth))
        assert.equal(await prompt.inputValue(),'Keep this draft')
      }
    }
    await page.unroute('**/goal')
    await page.reload()
    await prompt.waitFor()
    assert.equal(await panel.count(),0)
    assert.ok(await dock.locator('.prompt-surface').evaluate(el=>parseFloat(getComputedStyle(el).borderTopLeftRadius)>0))
    console.log('Matched edges, shared seam, corner radii, draft retention and undocked reset passed')
  } finally {await browser.close()}
})
