// Run from the train after building web. No human data, cookies or third-party requests.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { branch, files, permission, tools } from './atlas.mjs'
import { withAtlas } from './atlas-server.mjs'

const out = '.tmp/modernization/application/'
await mkdir(out,{recursive:true})
await withAtlas(async ({baseURL,leadID,children}) => {
  const browser = await chromium.launch()
  const errors = []
  const results = []
  const destination = baseURL + '/sessions/' + leadID
  const sessions = []
  const context = await browser.newContext({viewport:{width:1280,height:800}, reducedMotion:'reduce',
    serviceWorkers:'block', timezoneId:'UTC', locale:'en-US',colorScheme:'light'})
  await context.route(url => /^https?:/.test(url.protocol) && url.origin !== baseURL, route => route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror',error => errors.push(error.message))
  page.on('request',req => {
    const url = new URL(req.url())
    if (url.origin===baseURL && url.pathname.endsWith('/events')) sessions.push(url.pathname)
  })
  const button = name => page.getByRole('button',{name,exact:true})
  const inspector = page.getByRole('complementary',{name:'Inspector'})
  const prompt = page.getByRole('textbox',{name:'Prompt',exact:true})
  const handle = page.getByRole('separator',{name:'Resize inspector'})
  const approval = inspector.getByRole('button',{name:/approval.*ATL-291/i})
  const git = inspector.getByRole('region',{name:'Workspace changes'})
  const status = page.getByLabel('Session status',{exact:true})
  const uiReady = async () => {
    await page.getByRole('log').first().waitFor()
    await prompt.waitFor()
    await status.getByText('38% context').waitFor()
    await status.getByText(branch).waitFor()
    await status.getByText('4 files').waitFor()
    await page.evaluate(()=>document.fonts.ready)
  }
  async function waitForInspector(){
    await approval.waitFor()
    await git.getByRole('button',{name:/Drawer.tsx/}).waitFor()
    const regions = await inspector.locator('section[aria-label]').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('aria-label')))
    assert.deepEqual(regions.slice(0,4),['Waiting for you','Recent activity','Workspace changes','Resource usage'])
    for (const [path] of files) assert.equal(await git.getByRole('button',{name:new RegExp(path)}).count(),1)
  }
  async function capture(name) {
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    const geometry=await page.evaluate(()=>{
      const boxes = ['.session-sidebar','.mast-search','.session-inspector','[aria-label=Prompt]','.workspace-status'].map(selector=>{
        const rect=document.querySelector(selector)?.getBoundingClientRect()
        return rect?.width?[rect.x,rect.y,rect.width,rect.height].map(Math.round):null
      })
      return {width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth-innerWidth,
        palette:document.documentElement.dataset.palette,density:document.documentElement.dataset.density,boxes}
    })
    await page.screenshot({path:out+name+'.png',animations:'disabled'})
    assert.ok(geometry.overflow<=0, name+' page overflow')
    results.push({name,...geometry})
    console.log(name,JSON.stringify(geometry.boxes))
    return geometry
  }
  try {
    await page.goto(destination)
    await uiReady()
    for (const [width,height] of [[1280,800],[1440,900]]) {
      await page.setViewportSize({width,height})
      for(const density of width===1280 ? ['compact','comfortable'] : ['compact']) {
        const reference = {}
        for(const [palette,value] of [['paper','light'],['midnight','dark'],['forest','forest']]) {
          await page.evaluate(({value,density})=>{
            localStorage.setItem('gorchestra.theme',value)
            localStorage.setItem('gorchestra.density',density)
          },{value,density})
          await page.reload()
          await uiReady()
          await page.waitForFunction(()=>document.querySelectorAll('.session-row').length===21)
          await waitForInspector()
          for(const state of ['open','closed']) {
            if(state==='closed') await button('Close inspector').click()
            const g=await capture([width,palette,density,state].join('-'))
            assert.equal(g.palette,palette)
            assert.equal(g.density,density)
            if(reference[state]) assert.deepEqual(g.boxes,reference[state])
            reference[state]=g.boxes
          }
          await button('Open inspector').click()
        }
      }
    }
    assert.ok(sessions.length>0 && sessions.every(url=>url==='/api/sessions/'+leadID+'/events'),JSON.stringify(sessions))
    await waitForInspector()
    const mobileTitle = page.locator('.session-name .truncate').filter({hasText:'Mobile navigation'}).first()
    const measurement = await mobileTitle.evaluate(el=>[el.scrollWidth,el.clientWidth])
    assert.ok(measurement[0]<=measurement[1], 'Mobile navigation clipped at default sidebar width')
    await page.keyboard.press('Control+k')
    const search = page.getByRole('combobox',{name:'Search Threave'})
    await search.fill('>preferences')
    await capture('commands')
    await search.press('Enter')
    await page.getByRole('menuitemradio',{name:'Paper'}).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({state:'hidden'})
    const logs=inspector.getByRole('button',{name:/Read failed job logs/})
    await logs.click()
    const raw=page.getByRole('dialog',{name:'Raw activity'})
    const event=JSON.parse(await raw.locator('pre').innerText())
    assert.equal(event.session_id,leadID)
    assert.ok(JSON.stringify(event).includes(tools[3].command))
    assert.ok(JSON.stringify(event).includes('checkout.spec.ts'))
    await capture('raw')
    await button('Previous').click()
    assert.equal(JSON.parse(await raw.locator('pre').innerText()).type,'tool.call.started')
    await button('Next').click()
    await button('Open in conversation').click()
    await page.waitForURL(url=>url.searchParams.get('event_seq')===String(event.seq))
    const source=page.getByLabel('Raw tool event #'+event.seq,{exact:true})
    await source.waitFor()
    assert.deepEqual(JSON.parse(await source.innerText()), event)
    await capture('tool-source')
    await page.goto(destination)
    await uiReady()
    const draft='Check the approval before continuing.'
    await prompt.fill(draft)
    await waitForInspector()
    await approval.click()
    const group=page.getByRole('group',{name:'Permission required',exact:true})
    await group.waitFor()
    assert.ok((await group.innerText()).includes(permission.command))
    assert.ok(sessions.includes('/api/sessions/'+children['ATL-291']+'/events'))
    await capture('permission')
    await button('Back to parent session').click()
    await uiReady()
    assert.equal(await prompt.inputValue(),draft)
    await handle.press('Home')
    assert.equal(await handle.getAttribute('aria-valuenow'),'240')
    await handle.press('End')
    assert.equal(await handle.getAttribute('aria-valuenow'),await handle.getAttribute('aria-valuemax'))
    await handle.press('Home')
    await handle.press('ArrowLeft')
    assert.equal(await handle.getAttribute('aria-valuenow'),'256')
    const rect=await handle.boundingBox()
    const x=rect.x+rect.width/2
    await page.mouse.move(x,rect.y+50)
    await page.mouse.down()
    await page.mouse.move(x-70,rect.y+50,{steps:6})
    await page.mouse.up()
    assert.equal(await handle.getAttribute('aria-valuenow'),'326')
    await button('Close inspector').click()
    await page.reload()
    await uiReady()
    await button('Open inspector').click()
    assert.equal(await handle.getAttribute('aria-valuenow'),'326')
    await prompt.fill('')
    for (const [width,height] of [[1024,768],[390,844],[320,720]]) {
      await page.setViewportSize({width,height})
      await button('Open inspector').waitFor()
      await capture(width+'-chat')
      await button('Open inspector').click()
      await waitForInspector()
      await capture(width+'-drawer')
      await page.keyboard.press('Escape')
      await button('Open inspector').waitFor()
      await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Open inspector')
    }
    await page.setViewportSize({width:1440,height:900})
    await waitForInspector()
    assert.equal(await handle.getAttribute('aria-valuenow'),'326')
    assert.deepEqual(errors,[])
    await writeFile(out+'report.json',JSON.stringify({results,sessions,errors},null,2))
    console.log('Passed',results.length,'captures, geometry, raw detail, requests, parent, draft, resizing and focus')
  }catch(error){
    console.error(errors,(await page.locator('body').innerText()).slice(-1100))
    await page.screenshot({path:out+'failure.png'}).catch(()=>{})
    throw error
  }finally{await browser.close()}
})
