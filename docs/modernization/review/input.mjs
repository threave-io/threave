// Run after the web build. All interaction is with disposable Atlas sessions.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

const out = '.tmp/modernization/input/'
await mkdir(out, { recursive: true })
const choice = (label, description) => ({ label, description })
const options = [
  choice('Keep shopping', 'Return to the collection the customer last viewed.'),
  choice('Browse products', 'Show the full catalog.'),
  choice('Explore new arrivals'),
]
const multiple = { id:'copy', question:'What should the empty cart button say?', options, is_other:true }
const free = { id:'note', question:'What should the release notes emphasize?', options:[], is_other:true }
const multi = { id:'tests', question:'Which checks should I run?', options:[choice('Keyboard navigation'),choice('Mobile checkout')], multi_select:true, is_other:true }
const cases = [
  ['quick', [{id:'ok', question:'Ready to run the preview?', options:[choice('Run the preview')]}]],
  ['choices',[multiple]],
  ['questionnaire',[multiple,multi,free]],
  ['freeform',[free]],
  ['long',[{...multiple, question:'Which navigation behavior should we use on smaller screens when a customer returns to the product list after reviewing the contents of their cart?',
    options:[choice('Preserve the current scroll position and restore keyboard focus to the item the customer was viewing',
      'Keep the current filters and sort order. Do not remove any items from the cart or change saved preferences.'),
      ...options,choice('Return to the start of the current page'),choice('Keep the cart drawer open')]}]],
  ['concurrent',[multiple,multi,free]],
]
const images = []
await withAtlas(async ({baseURL,children})=>{
  const browser = await chromium.launch()
  const id = children['ATL-287']
  try {
    for (const [name,questions] of cases) {
      const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:860}})
      page.setDefaultTimeout(6000)
      const concurrent = name==='concurrent'
      const errors=[]
      page.on('pageerror',error=>errors.push(error.message))
      await page.route(url=>/^https?:/.test(url.protocol)&&url.origin!==baseURL,route=>route.abort())
      await page.route(url=>url.pathname.endsWith('/'+id+'/events'),async route=>{
        const result = await route.fetch()
        const json = await result.json()
        for (const event of [...json.events,...(json.input_events??[])]) {
          if (event.type!=='agent.input.requested') continue
          Object.assign(event.payload,{questions,text:questions.map(q=>q.question).join('\n'),delivery:concurrent?'async':undefined})
        }
        await route.fulfill({json})
      })
      if (concurrent) {
        await page.route('**/goal',route=>route.fulfill({json:{goal:{session_id:id,status:'active',revision:1,objective:'Verify mobile navigation before the checkout release'}}}))
        await page.route('**/queued-messages',route=>route.fulfill({json:{messages:['Review snapshots','Summarize the changes'].map((content,i)=>({id:'q'+i,session_id:id,seq:i+1,content}))}}))
      }
      await page.goto(baseURL+'/sessions/'+id)
      const dock=page.locator('.prompt-composer-shell')
      const button=name=>dock.getByRole('button',{name})
      const group=dock.getByRole('group',{name:'Agent question'})
      await group.getByText(questions[0].question,{exact:true}).waitFor()
      await page.evaluate(()=>document.fonts.ready)
      const shoot=async state=>{
        for (const palette of ['paper','midnight','forest']) for (const density of ['compact','comfortable']) {
          await page.evaluate(([palette,density])=>Object.assign(document.documentElement.dataset,
            {palette,density,theme:palette==='paper'?'light':'dark'}),[palette,density])
          for (const width of [1440,320]) {
            await page.setViewportSize({width,height:width===320?640:860})
            const file=[state,palette,density,width].join('-')+'.png'
            await dock.screenshot({path:out+file})
            images.push(file)
            assert.ok(await dock.evaluate(el=>el.getBoundingClientRect().top>=0 &&
              [...el.querySelectorAll('.prompt-surface,.prompt-question,.prompt-context,.prompt-toolbar')].every(n=>n.scrollWidth<=n.clientWidth+1)),file)
          }
        }
      }
      assert.ok(await button(/Submit|Next/).isDisabled())
      if (name==='questionnaire') {
        await group.focus()
        await page.keyboard.press('2')
        await button('Next').click()
        await group.getByRole('checkbox').first().click()
        await dock.getByPlaceholder('Add a comment…').fill('Include the small tablet layout.')
      }
      if (concurrent) {
        await button(/Needs input/).click()
        await dock.getByLabel('Prompt',{exact:true}).fill('Keep this follow-up draft.')
        await shoot('collapsed')
        await button(/Needs input/).click()
        await dock.getByPlaceholder('Or type your own answer…').fill('Show recommendations')
        await button(/2 queued/).click()
        assert.equal(await group.count(),0)
        await button(/^Goal/).click()
        assert.equal(await button(/Remove queued/).count(),0)
        await button(/Needs input/).click()
        assert.equal(await dock.getByPlaceholder('Or type your own answer…').inputValue(),'Show recommendations')
      }
      await shoot(name)
      if (concurrent) {
        await button(/Needs input/).click()
        assert.equal(await dock.getByLabel('Prompt',{exact:true}).inputValue(),'Keep this follow-up draft.')
      }
      assert.deepEqual(errors,[])
      await page.close()
      console.log(name,'passed')
    }
    await writeFile(out+'index.html','<!doctype html><meta charset="utf-8"><title>Structured input</title><style>body{font:15px system-ui;margin:3vw;background:#eeefec}img{max-width:100%;display:block}figure{display:inline-block;vertical-align:bottom;margin:1rem}</style>'+
      images.map(file=>'<figure><figcaption>'+file+'</figcaption><img src="'+file+'"></figure>').join(''))
  } finally {await browser.close()}
})
