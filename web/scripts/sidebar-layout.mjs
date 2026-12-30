import { chromium } from 'playwright'
import assert from 'node:assert/strict'

// Mount the real component with synthetic data using the running Vite dev server.
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', hasTouch: true, viewport: { width: 1100, height: 820 } })
  page.on('pageerror', console.error)
  await page.route('**/sidebar-layout', route => route.fulfill({ contentType: 'text/html', body: `
    <html data-theme="dark"><body><div id="root" style="width:320px;height:820px"></div>
    <script type="module">
      import RefreshRuntime from '/@react-refresh'
      RefreshRuntime.injectIntoGlobalHook(window)
      window.$RefreshReg$ = () => {}
      window.$RefreshSig$ = () => type => type
      window.__vite_plugin_react_preamble_installed__ = true
      import React from '/node_modules/.vite/deps/react.js'
      import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js'
      import '/src/index.css'
      import '/src/App.css'
      const {SessionList} = await import('/src/components/session-list.tsx')
      const sessions = [
        ['Harbor UI', 'codex', 'running', null, true, true],
        ['Navigation and accessibility review', 'claude', 'idle', 0],
        ['Check mobile layout', 'pi', 'failed', 1],
        ['Review styles', 'opencode', 'idle', 0],
        ['Lantern API', 'claude', 'idle'],
        ['Update response schema', 'codex', 'running', 4],
        ['Trail Map', 'pi', 'idle'],
        ['Field Notes', 'opencode', 'failed'],
        ['Investigate intermittent build failures', 'codex', 'idle'],
      ].map(([title,agent_type,status,parent,pinned_at,muted],i)=>({
        title,agent_type,status,parent_session_id:parent==null?null:String(parent),
        pinned_at,muted,id:String(i),pending_input:i===3
      }))
      const root = ReactDOM.createRoot(document.querySelector('#root'))
      let selectedSessionID='0'
      function render(){
        root.render(React.createElement(SessionList,{sessions,selectedSessionID,
          onSelect(id){selectedSessionID=id;render()},
          onMuteChange(id,value){sessions[id].muted=value;render()},
          onPinChange(id,value){sessions[id].pinned_at=value;render()}
        }))
      }
      window.finishChild = () => {
        sessions[5].status = 'idle'
        sessions[5].last_event_seq = 10
        render()
      }
      render()
    </script></body></html>` }))
  await page.goto(new URL('/sidebar-layout', process.env.VITE_URL || 'http://127.0.0.1:15173').href)
  const row = id => page.locator('[data-session-id="'+id+'"]')
  const toggle = id => row(id).locator('[aria-expanded]').click()
  const shot = async state => {
    await page.waitForTimeout(180)
    await page.locator('aside').screenshot({path: '../.tmp/sidebar/'+(process.argv[2] || 'after')+'-'+state+'.png'})
  }
  page.setDefaultTimeout(4000)
  const measure = () => page.locator('.session-row').evaluateAll(rows => rows.map(row => {
    const box = selector => row.querySelector(selector)?.getBoundingClientRect()
    const dot = box('.session-status')
    return {
      depth: Number(row.dataset.lineageDepth),
      height: row.offsetHeight,
      center: dot.left + dot.width / 2,
      name: box('.truncate').left,
      pin: box('.session-pin').left,
      shortcut: box('kbd')?.right,
    }
  }))
  await row(0).waitFor()
  const spinner = row(0).locator('.session-spinner')
  const animation = icon => icon.evaluate(el => getComputedStyle(el).animationName)
  assert.equal(await animation(spinner), 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  assert.equal(await animation(spinner), 'session-spin')
  for (const id of [1, 2, 3]) {
    assert.equal(await animation(row(id).locator('.session-status')), 'none')
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const checkRing = async (id, diameter) => {
    const dot = await row(id).locator('.session-status').boundingBox()
    assert.equal(dot.width, 18)
    assert.equal(dot.height, 18)
    const geometry = await row(id).locator('.session-status').evaluate(svg =>
      [...svg.querySelectorAll('circle')].map(circle => {
        const stroke = getComputedStyle(circle).stroke === 'none' ? 0 : parseFloat(getComputedStyle(circle).strokeWidth)
        return [circle.cx.baseVal.value, circle.cy.baseVal.value, circle.r.baseVal.value * 2 + stroke, stroke]
      }).sort((a,b)=>a[2]-b[2]))
    assert.deepEqual(geometry[0].slice(0,3), [9,9,10])
    assert.deepEqual(geometry[1], [9,9,diameter,2])
  }
  await checkRing(0, 16)
  const initial = await measure()
  await toggle(1)
  await checkRing(1, 16)
  await shot('nested')
  await toggle(1)
  await toggle(0)
  await toggle(4)
  await page.mouse.move(600,400)
  await checkRing(0, 16)
  await shot('resting')
  const marker = row(4).locator('.session-child-status')
  assert.equal(await marker.getAttribute('data-state'), 'running')
  await page.evaluate(() => window.finishChild())
  await row(4).locator('[data-state="unseen"]').waitFor()
  await checkRing(4, 16)
  await shot('finished')
  assert.deepEqual(await measure(), initial.filter(item => item.depth === 0))
  await row(0).hover()
  await shot('hovered')
  await toggle(0)
  await toggle(4)
  await page.mouse.move(600,400)
  await shot('expanded')
  await row(1).locator('.session-select').click()
  await page.mouse.move(600,400)
  await page.keyboard.press('Tab')
  await shot('focused')
  assert.deepEqual(await measure(), initial)
  assert.equal(await row(1).locator('.session-pin:focus-visible').count(), 1)
  await page.keyboard.press('Shift+Tab')
  await shot('keyboard-row')
  await page.mouse.click(600, 400)
  const opacity = locator => locator.evaluate(el => getComputedStyle(el).opacity)
  const modifier = await page.evaluate(() => navigator.platform.toLowerCase().includes('mac') ? 'Meta' : 'Control')
  await page.keyboard.down(modifier)
  await shot('modifier')
  assert.equal(await opacity(row(1).locator('kbd')), '1')
  assert.equal(await opacity(row(1).locator('.session-pin')), '0')
  assert.equal(await row(1).locator('.session-host').isVisible(), false)
  await page.keyboard.up(modifier)
  await page.waitForTimeout(180)
  assert.equal(await opacity(row(1).locator('kbd')), '0')
  await row(0).locator('.session-pin').click()
  assert.equal(await row(1).locator('[aria-current]').count(), 1)
  await row(0).click({button:'right'})
  await page.getByRole('menuitem', {name:'Unmute session'}).click()
  assert.deepEqual(await measure(), initial)
  for (const width of [260, 320, 440]) {
    await page.locator('#root').evaluate((root, width) => root.style.width = width + 'px', width)
    const resting = await measure()
    for (const [id, item] of resting.entries()) {
      assert.equal(item.center, resting[0].center + item.depth * 18)
      assert.equal(item.name, resting[0].name + item.depth * 18)
      assert.equal(item.name - item.center, 13)
      const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches)
      assert.equal(item.height, touch ? 44 : 29)
      assert.equal(item.pin, resting[0].pin)
      assert.equal(item.shortcut, id < 5 ? resting[0].shortcut : undefined)
      await row(id).hover()
      assert.deepEqual(await measure(), resting)
      assert.ok(await row(id).evaluate(row => {
        const identity = row.querySelector('.session-identity')
        return identity.scrollWidth <= identity.clientWidth && row.scrollWidth <= row.clientWidth
      }))
    }
    await shot(String(width))
  }
  // Radix exposes contextual actions on long press even without hover.
  const client = await page.context().newCDPSession(page)
  const bounds = await row(6).boundingBox()
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{x: bounds.x + 60, y: bounds.y + 20}],
  })
  await page.getByRole('menuitem', {name: 'Pin session'}).waitFor()
  await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
  await page.keyboard.press('Escape')
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', {value: 'Win32'}))
  await page.reload()
  await row(0).waitFor()
  await page.keyboard.down('Control')
  await shot('ctrl')
  assert.equal(await opacity(row(0).locator('kbd')), '1')
  assert.equal(await row(0).locator('kbd').textContent(), 'Ctrl 1')
  await page.keyboard.up('Control')
} finally {
  await browser.close()
}
