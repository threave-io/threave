// Only mutate the disposable home and repository created by withAtlas.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

const out = '.tmp/modernization/catalog/'
await mkdir(out, { recursive:true })
await withAtlas(async ({ baseURL, leadID }) => {
  const skills = [
    ['audit-layout','Review layout and responsive states. Use to test narrow viewports and typography.'],
    ['check-release','Check deployment evidence. Use before archiving completed work.'],
    ['verify-focus','Inspect keyboard focus. Use for dialog and drawer accessibility.'],
  ]
  for (const [name, description] of skills) {
    const result = await fetch(baseURL+'/api/user-skills', {
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name,description,instructions:'# Instructions\n\nReview the selected changes.'}),
    })
    assert.ok(result.ok, await result.text())
  }
  const browser = await chromium.launch()
  const page = await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block',reducedMotion:'reduce'})
  const errors = []
  page.on('pageerror', error=>errors.push(error.message))
  await page.route(url=>/^https?:/.test(url.protocol) && url.origin!==baseURL,route=>route.abort())
  page.setDefaultTimeout(5000)
  const button = name => page.getByRole('button',{name,exact:true})
  try {
    await page.goto(baseURL+'/sessions/'+leadID)
    await button('User skills').click()
    const search=page.getByLabel('Search skills')
    await search.fill('typography')
    assert.equal(await button('Verify focus').count(),0)
    await button('Audit layout').click()
    await page.getByText(skills[0][1],{exact:true}).waitFor()
    await button('Favorite audit-layout').click()
    await page.reload()
    await button('Favorites').click()
    assert.equal(await button('Favorite audit-layout').getAttribute('aria-pressed'),'true')
    assert.equal(await button('Verify focus').count(),0)
    await button('Favorites').click()
    await button('Audit layout').click()
    await page.evaluate(()=>document.fonts.ready)
    for (const [width,height] of [[1280,800],[390,844],[320,720]]) {
      await page.setViewportSize({width,height})
      await page.screenshot({path:out+width+'.png',animations:'disabled'})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      assert.ok(await button('Actions for audit-layout').evaluate(el=>el.getBoundingClientRect().right<=innerWidth))
    }
    assert.deepEqual(errors,[])
    console.log('Catalog search, routing text, scoped favorite across reload, desktop and phone passed')
  } catch (error) {
    await page.screenshot({path:out+'failure.png'})
    console.error((await page.locator('body').innerText()).slice(-460))
    throw error
  } finally { await browser.close() }
})
