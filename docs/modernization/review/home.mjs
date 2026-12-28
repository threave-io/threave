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
    await button('Home').click()
    await page.setViewportSize({width:320,height:720})
    await button('Open sessions').waitFor()
    assert.ok(await home.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await page.screenshot({path:out+'/phone.png'})
    await button('Insights').click()
    await page.waitForURL('**/insights')
    await page.goBack()
    await home.waitFor()
    assert.deepEqual(errors,[])
    console.log('Home counts, Work, request, return, mobile and Insights navigation passed')
  } catch (error) {
    await page.screenshot({path:out+'/failure.png'})
    throw error
  } finally { await browser.close() }
})
