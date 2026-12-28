import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

const out = '.tmp/modernization/home'
await mkdir(out,{recursive:true})
await withAtlas(async ({baseURL}) => {
  const browser = await chromium.launch()
  const page = await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror',error => errors.push(error.message))
  await page.route(url => /^https?:/.test(url.protocol) && url.origin !== baseURL, route => route.abort())
  const button = name => page.getByRole('button',{name,exact:true})
  const home = page.getByRole('region',{name:'Home',exact:true})
  const requests = home.getByRole('region',{name:'Waiting for you'})
  try {
    await page.goto(baseURL+'/')
    await button('Inbox, 2 sessions waiting for you, 2 unread outcomes').waitFor()
    assert.equal(await requests.getByRole('link').count(),2)
    assert.equal(await home.getByRole('region',{name:'Unread outcomes'}).getByRole('link').count(),2)
    await page.screenshot({path:out+'/home.png'})
    await button('Open Work for Atlas release audit').click()
    await page.getByText('20 of 20 shown',{exact:true}).waitFor()
    await page.goBack()
    await requests.getByRole('link',{name:/ATL-287/}).click()
    await page.getByRole('group',{name:'Agent question',exact:true}).waitFor()
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Agent question')
    await button('Home').click()
    await page.setViewportSize({width:320,height:720})
    await button('Open sessions').waitFor()
    assert.ok(await home.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await page.screenshot({path:out+'/phone.png'})
    await button('Insights').click()
    await page.waitForURL('**/insights')
    await page.getByText('Tool calls',{exact:true}).first().waitFor()
    await page.screenshot({path:out+'/insights-phone.png'})
    assert.ok(await page.locator('.insights').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await button('7 days').click()
    assert.equal(new URL(page.url()).searchParams.get('range'),'7d')
    await page.goBack()
    await page.getByRole('button',{name:'30 days',pressed:true}).waitFor()
    await page.goBack()
    await home.waitFor()
    await page.setViewportSize({width:1440,height:900})
    await page.goto(baseURL+'/?range=90d&status=failed')
    await page.getByRole('button',{name:'90 days',pressed:true}).waitFor()
    await page.getByText('Tool calls',{exact:true}).first().waitFor()
    await page.screenshot({path:out+'/insights.png'})
    assert.equal(new URL(page.url()).searchParams.get('status'),'failed')
    assert.deepEqual(errors,[])
    console.log('Home counts, Work, request, return, mobile and Insights navigation passed')
  } catch (error) {
    await page.screenshot({path:out+'/failure.png'})
    throw error
  } finally { await browser.close() }
})
