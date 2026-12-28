import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

const out = '.tmp/modernization/work'
await mkdir(out,{recursive:true})
for (const count of [20,100]) await withAtlas(async ({baseURL, leadID, children}) => {
  const browser = await chromium.launch()
  const page = await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(6000)
  const errors = [], mutations = [], histories = []
  page.on('pageerror',error => errors.push(error.message))
  await page.route(url => /^https?:/.test(url.protocol) && url.origin !== baseURL, route => route.abort())
  page.on('request', req => {
    const path = new URL(req.url()).pathname
    if (/\/events$/.test(path)) histories.push(path)
    if (req.method()==='POST' && /\/(archive-child|archive|messages)$/.test(path)) mutations.push({path,body:req.postDataJSON()})
  })
  const button = name => page.getByRole('button',{name, exact:true})
  const work = page.getByRole('region',{name:'Session work'})
  const prompt = page.getByRole('textbox',{name:'Prompt',exact:true})
  const search = work.getByRole('searchbox')
  const id = children['ATL-283']
  try {
    await page.goto(baseURL+'/sessions/'+leadID)
    await prompt.fill('Existing draft')
    await button('Show work').click()
    await work.getByText(count+' of '+count+' shown',{exact:true}).waitFor()
    const source = work.getByRole('button',{name:/Open source/})
    const seq = (await source.innerText()).split('#')[1]
    assert.ok(histories.every(path=>path==='/api/sessions/'+leadID+'/events'))
    await page.screenshot({path:out+'/'+count+'-list.png'})
    await button('Board').click()
    if (count===100) await work.getByText(/94 unknown/).waitFor()
    await page.screenshot({path:out+'/'+count+'-board.png'})
    await search.fill('ATL-283')
    await work.getByRole('checkbox').check()
    await work.getByRole('button',{name:/ATL-283/}).click()
    await button('Back to parent session').waitFor()
    if (count===100) await page.reload()
    await button('Back to parent session').click()
    await work.waitFor()
    await page.waitForFunction(()=>document.activeElement?.textContent.includes('ATL-283'))
    assert.equal(await search.inputValue(),count===100?'':'ATL-283')
    assert.ok(await work.getByRole('checkbox',{name:/ATL-283/}).isChecked())
    assert.equal(await button('Board').getAttribute('aria-pressed'),'true')
    await button('Preview questions').click()
    await button('Open parent draft').click()
    await prompt.waitFor()
    await page.waitForFunction(id => document.querySelector('textarea[aria-label="Prompt"]')?.value.includes(id),id)
    assert.ok((await prompt.inputValue()).startsWith('Existing draft'))
    assert.deepEqual(mutations,[])
    await button('Show work').click()
    await source.click()
    assert.equal(new URL(page.url()).searchParams.get('event_seq'),seq)
    await button('Show work').click()
    await button('List').click()
    await page.setViewportSize({width:320,height:720})
    await work.waitFor()
    await page.screenshot({path:out+'/'+count+'-phone.png'})
    assert.ok(await work.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await button('Review archive').click()
    await button('Archive 1 child').click()
    await work.getByText(/Session data refreshed/).waitFor()
    assert.equal(mutations.length,1)
    assert.equal(mutations[0].path,'/api/sessions/'+leadID+'/archive-child')
    assert.equal(mutations[0].body.child_session_id,id)
    assert.ok(Number.isInteger(mutations[0].body.expected_last_event_seq))
    const after = await (await fetch(baseURL+'/api/sessions/'+leadID+'/children')).json()
    assert.equal(after.sessions.length,count-1)
    assert.ok(!after.sessions.some(item=>item.id===id))
    assert.deepEqual(errors,[])
    console.log(count,'children, return, preserved draft, source, guarded archive passed')
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(-550),errors)
    await page.screenshot({path:out+'/failure.png'})
    throw error
  } finally { await browser.close() }
},{count})
