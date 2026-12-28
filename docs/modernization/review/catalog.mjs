// Only mutate the disposable home and repository created by withAtlas.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

const out = '.tmp/modernization/catalog/'
await mkdir(out, { recursive:true })
await withAtlas(async ({ baseURL, leadID, children }) => {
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
  const submitted = []
  page.on('request', req => {
    if (req.method()==='POST' && req.url().endsWith('/messages')) submitted.push(req.url())
  })
  page.on('pageerror', error=>errors.push(error.message))
  await page.route(url=>/^https?:/.test(url.protocol) && url.origin!==baseURL,route=>route.abort())
  page.setDefaultTimeout(5000)
  const button = name => page.getByRole('button',{name,exact:true})
  try {
    await page.goto(baseURL+'/sessions/'+leadID)
    const prompt = page.getByRole('textbox',{name:'Prompt',exact:true})
    await prompt.fill('Preserve this draft')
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
    await page.setViewportSize({width:1280,height:800})
    const target = page.getByLabel('Draft destination')
    await target.selectOption({index:await target.locator('option').evaluateAll((opts,id) =>
      opts.findIndex(option=>option.textContent.includes(id)),leadID)})
    await button('Insert audit-layout into draft').click()
    await prompt.waitFor()
    assert.equal(await prompt.inputValue(),'Preserve this draft $audit-layout ')
    await page.reload()
    await prompt.waitFor()
    assert.equal(await prompt.inputValue(),'Preserve this draft $audit-layout ')
    const other = children['ATL-283']
    const result = await fetch(baseURL+'/api/sessions/'+other+'/repository-skills',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:skills[0][0],description:skills[0][1],instructions:'Review this repository.'}),
    })
    assert.ok(result.ok, await result.text())
    await page.goto(baseURL+'/sessions/'+other+'/settings/skills')
    await button('Insert audit-layout into draft').click()
    await prompt.waitFor()
    assert.equal(await prompt.inputValue(),'$audit-layout ')
    await page.reload()
    await prompt.waitFor()
    const drafts = await page.evaluate(ids=>ids.map(id=>JSON.parse(localStorage.getItem('gorchestra.session-composer.'+id))),[leadID,other])
    assert.match(drafts[0].selectedSkills[0].path,/home\/\.agents\/skills\/audit-layout\/SKILL.md$/)
    assert.match(drafts[1].selectedSkills[0].path,/atlas-web\/\.agents\/skills\/audit-layout\/SKILL.md$/)
    assert.deepEqual(submitted,[])
    assert.deepEqual(errors,[])
    console.log('Catalog search, routing text, scoped favorite across reload, desktop and phone passed')
  } catch (error) {
    await page.screenshot({path:out+'failure.png'})
    console.error((await page.locator('body').innerText()).slice(-460))
    throw error
  } finally { await browser.close() }
})
