// Local, synthetic site review. Intercept navigation and assets without a server.
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const origin = 'https://threave.invalid'
const out = '.tmp/modernization/site'
await mkdir(out,{recursive:true})
const browser = await chromium.launch()
try {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const url = new URL(route.request().url())
    if (url.origin!==origin) return route.abort()
    const asset = url.pathname.endsWith('/') ? url.pathname+'index.html' : url.pathname
    return route.fulfill({path:'site'+asset})
  })
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:width===1440?900:844})
    for (const path of ['/','/get/','/mobile/']) {
      await page.goto(origin+path)
      await page.evaluate(()=>document.fonts.ready)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),width+' '+path)
      if (path!=='/') continue
      await page.screenshot({path:out+'/'+width+'.png'})
      for (const palette of ['midnight','forest','paper']) {
        await page.locator('[data-palette='+palette+']').click()
        assert.equal(await page.locator('.palettes [aria-pressed=true]').getAttribute('data-palette'),palette)
        assert.equal(await page.locator('.product').getAttribute('href'),'/assets/showcase-atlas-'+palette+'.png')
        await page.locator('.product img').evaluate(img=>img.decode())
        assert.ok(await page.locator('.product img').evaluate(img=>img.src===img.parentElement.href))
      }
      for (const step of await page.locator('.steps details').all()) {
        await step.locator('summary').click()
        await step.locator('img').scrollIntoViewIfNeeded()
        await step.locator('img').evaluate(img=>img.decode())
        assert.equal(await page.locator('.steps details[open]').count(),1)
      }
      await page.locator('.product').click()
      await page.locator('dialog img').waitFor()
      assert.equal(await page.locator('dialog img').evaluate(el=>el.naturalWidth),1440)
      await page.keyboard.press('Escape')
      await page.locator('[data-tour]').click()
      await page.locator('dialog video').waitFor()
      await page.waitForFunction(()=>document.querySelector('video').currentTime>0)
      assert.equal(await page.locator('video').evaluate(el=>el.duration),33)
      await page.keyboard.press('Escape')
      await page.waitForFunction(()=>!document.querySelector('dialog').open && document.querySelector('video').paused)
    }
  }
  assert.deepEqual(errors,[])
  console.log('Site, install and mobile pages fit 1440, 390 and 320. Image, video, Escape and pause verified.')
} finally { await browser.close() }
