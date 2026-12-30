// Exercise only the isolated test adapter and disposable Atlas workspace.
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

await withAtlas(async ({baseURL,leadID,children}) => {
  const browser = await chromium.launch()
  const page = await browser.newPage({viewport:{width:1440,height:900},colorScheme:'light',reducedMotion:'reduce',serviceWorkers:'block'})
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror',err=>errors.push(err.message))
  await page.route(url=>/^https?:/.test(url.protocol) && url.origin!==baseURL,r=>r.abort())
  const button = name => page.getByRole('button',{name,exact:true})
  const prompt = page.getByRole('textbox',{name:'Prompt',exact:true})
  const row = page.locator('[data-session-id="'+children['ATL-283']+'"]')
  const menu = async name => {
    await row.locator('.session-select').press('Shift+F10')
    await page.getByRole('menuitem',{name,exact:true}).click()
  }
  const noOverflow = async () => {
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert.ok(await prompt.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
  }
  try {
    await page.goto(baseURL+'/sessions/'+leadID)
    await prompt.fill('Keep this draft on palette change')
    await page.waitForSelector('html[data-palette=paper]')
    await page.emulateMedia({colorScheme:'dark',contrast:'more'})
    await page.waitForSelector('html[data-palette=midnight]')
    await noOverflow()
    await page.emulateMedia({forcedColors:'active'})
    await page.setViewportSize({width:720,height:450})
    await noOverflow()
    await page.setViewportSize({width:844,height:390})
    await noOverflow()
    await page.setViewportSize({width:390,height:520})
    await noOverflow()
    await page.emulateMedia({forcedColors:'none',contrast:'no-preference'})
    await page.setViewportSize({width:1440,height:900})
    assert.equal(await prompt.inputValue(),'Keep this draft on palette change')
    await menu('Pin session')
    await row.getByRole('button',{name:'Unpin session'}).waitFor()
    await menu('Unpin session')
    await row.getByRole('button',{name:'Pin session'}).waitFor()
    await menu('Mute session')
    await menu('Unmute session')
    await button('Show files').click()
    await page.waitForURL('**/files')
    await page.getByText('Drawer.tsx',{exact:true}).first().waitFor()
    await button('Show console').click()
    await page.waitForURL('**/console')
    await page.locator('.xterm').first().waitFor()
    await button('Show chat').click()
    assert.equal(await prompt.inputValue(),'Keep this draft on palette change')
    await page.goto(baseURL+'/sessions/'+children['ATL-291'])
    await page.getByRole('group',{name:'Permission required'}).waitFor()
    await prompt.fill('Wait for review')
    await page.getByRole('button',{name:/Queue message/}).click()
    await page.getByRole('button',{name:/1 queued/}).click()
    await button('Remove queued message 1').click()
    await button('Remove queued message 1').waitFor({state:'hidden'})
    await button('Cancel running session').click()
    await button('Cancel running session').waitFor({state:'hidden'})
    await page.getByRole('group',{name:'Permission required'}).waitFor({state:'hidden'})
    assert.deepEqual(errors,[])
    console.log('System palette, high contrast, narrow/rotated layout, pin, mute, files, console, draft, queue and stop passed')
  } catch(error) {
    console.error(errors,(await page.locator('body').innerText()).slice(-420))
    await page.screenshot({path:'.tmp/modernization/expert-failure.png'})
    throw error
  } finally { await browser.close() }
})
