// Build web first. Use disposable Atlas sessions and synthetic goal/queue responses.
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'

await withAtlas(async ({baseURL, leadID, children}) => {
  const browser = await chromium.launch()
  try {
    for (const running of [false,true]) for (const context of ['plain','full','goal-only','queue-only','paused']) {
      const hasGoal = ['full','goal-only','paused'].includes(context)
      const hasQueue = ['full','queue-only','paused'].includes(context)
      const page = await browser.newPage({colorScheme:running?'dark':'light', reducedMotion:'reduce', serviceWorkers:'block'})
      page.setDefaultTimeout(8000)
      if (hasGoal && !running) await page.addInitScript(()=>localStorage.setItem('gorchestra.theme','forest'))
      const id = running ? children['ATL-286'] : leadID
      const goal = {session_id:id, status:context==='paused'?'paused':'active', revision:2, last_event_seq:2,
        objective:'Review the release evidence and resolve the navigation failures before shipping the new checkout experience.'}
      const messages = Array.from({length:5}, (_,i)=>({session_id:id,id:'q'+i,seq:i+1,
        content:['Check keyboard navigation','Inspect the mobile menu','Review the checkout flow','Run regression tests','Summarize the results'][i],
        created_at:'2026-12-08T10:40:00Z'}))
      await page.route(url => /^https?:/.test(url.protocol) && url.origin !== baseURL, route => route.abort())
      await page.route('**/goal', route => route.fulfill({json:{goal:hasGoal?goal:null}}))
      await page.route('**/queued-messages', route => route.fulfill({json:{messages:hasQueue?messages:[]}}))
      await page.route('**/agents/codex/options', route=>route.fulfill({json:{
        models:[{id:'mini',model:'mini',display_name:'Mini',is_default:true,supported_reasoning_efforts:[],service_tiers:[]}],
        collaboration_modes:[{name:'Plan',mode:'plan'},{name:'Default',mode:'default'}]}}))
      await page.goto(baseURL+'/sessions/'+id)
      const dock = page.locator('.prompt-composer-shell')
      const button = name=>dock.getByRole('button',{name})
      const prompt = dock.getByRole('textbox',{name:'Prompt',exact:true})
      await prompt.waitFor()
      if (hasQueue) await button(/5 queued/).waitFor()
      if (hasGoal) await button(/^Goal/).waitFor()
      if (!running && context==='plain') assert.equal(await dock.locator('.prompt-context').count(),0)
      const shot = async state=>{
        for (const width of [1440,320]) {
          await page.setViewportSize({width,height:800})
          const name = [running?'running':'idle',context,state,width].join('-')
          await dock.screenshot({path:'.tmp/modernization/composer/'+name+'.png'})
          assert.ok(await dock.evaluate(el=>[el,...el.querySelectorAll('.prompt-context,.prompt-toolbar,.prompt-actions')]
            .every(n=>n.scrollWidth<=n.clientWidth+1)),name)
        }
      }
      await prompt.fill('')
      assert.equal(await button('Send now').count(),0)
      if (running) await button('Cancel running session').waitFor()
      else assert.ok(await button('Submit prompt').isDisabled())
      await shot('empty')
      const draft = 'Check the mobile layout.'
      await prompt.fill(draft)
      await page.waitForFunction(label=>document.querySelector('button[aria-label="'+label+'"]:enabled'),running?'Send now':'Submit prompt')
      await shot('draft')
      if (context==='paused') {
        await button(/^Goal/).click()
        await button('Edit').click()
        await shot('editing')
        await dock.getByLabel('Objective').fill('Keep this edit')
        await button(/5 queued/).click()
        await button(/^Goal/).click()
        assert.equal(await dock.getByLabel('Objective').inputValue(),'Keep this edit')
      }
      if (context==='full') {
        await button(/5 queued/).click()
        await button('Remove queued message 5').waitFor()
        await shot('queue')
        await button(/^Goal/).click()
        await button('Pause').waitFor()
        assert.equal(await button('Remove queued message 5').count(),0)
        await shot('goal')
        await button(/^Goal/).click()
      }
      if (context!=='full' && context!=='plain') {
        assert.equal(await prompt.inputValue(),draft)
        await page.close()
        continue
      }
      await button('Composer options').click()
      await dock.getByRole('switch',{name:'Plan'}).click()
      await page.keyboard.press('Escape')
      await dock.locator('.codex-plan-composer').waitFor()
      await prompt.focus()
      await shot('plan')
      assert.equal(await prompt.inputValue(),draft)
      await page.close()
    }
    console.log('Composer states, disclosure exclusivity, draft retention and widths passed')
  } finally {await browser.close()}
})
