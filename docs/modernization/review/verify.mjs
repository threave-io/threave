// Exercise only the offline reference. No API, server or browser profile is used.
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { tools, failed, children, caveat } from './atlas.mjs'

const dest = '.tmp/modernization/reference/'
const source = pathToFileURL(dest + 'workspace.html').href
const browser = await chromium.launch()
const errors = []
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', colorScheme: 'light' })
  page.setDefaultTimeout(2800)
  page.on('pageerror', e => { console.error(e); errors.push(e.message) })
  page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()) })
  const el = s => page.locator(s)
  const click = (name, root = page) => root.getByRole('button', {name, exact: true}).click()
  const key = name => page.keyboard.press(name)
  const size = (width,height) => page.setViewportSize({width,height})
  const shot = name => page.screenshot({path:dest + name + '.png'})
  const load = async (query = '') => {
    await page.goto(source + query)
    await el('h1').waitFor()
    await page.evaluate(() => document.fonts.ready)
  }
  const setting = async (palette, density) => {
    await el('.study[data-palette=' + palette + '][data-density=' + density + ']').waitFor()
  }
  const close = async () => {
    await key('Escape')
    await el('dialog').waitFor({state:'detached'})
  }
  const visible = async s => {
    const box = await el(s).boundingBox()
    assert.ok(box && box.x >= 0 && box.y >= 0 &&
      box.x + box.width <= page.viewportSize().width + 1 &&
      box.y + box.height <= page.viewportSize().height + 1, s + ' ' + JSON.stringify(box))
  }
  const width = async n => el('.grip[aria-valuenow="' + n + '"]').waitFor()
  const draft = el('.composer textarea')
  const resize = el('.grip')
  await size(1280,800)
  await load()
  await setting('paper','compact')
  await page.emulateMedia({colorScheme:'dark'})
  await setting('midnight','compact')
  await draft.fill('Please recheck ATL-289')
  await resize.focus()
  await key('ArrowLeft')
  await width(298)
  await shot('keyboard')
  await key('Shift+ArrowLeft')
  await width(346)
  await key('Home')
  await width(240)
  const grip = await resize.boundingBox()
  await page.mouse.move(grip.x + grip.width/2,grip.y + grip.height/2)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width/2 - 72,grip.y + grip.height/2,{steps:4})
  await page.mouse.up()
  await width(312)
  await click('Preferences')
  for (const density of ['Comfortable','Compact']) {
    await click(density)
    for (const palette of ['Paper','Midnight','Forest']) {
      await click(palette)
      await setting(palette.toLowerCase(),density.toLowerCase())
      await width(312)
      assert.equal(await draft.inputValue(),'Please recheck ATL-289')
    }
  }
  await page.emulateMedia({colorScheme:'light'})
  await setting('forest','compact')
  await close()
  await el('.mast-tools [aria-label="Preferences"]:focus').waitFor()
  await click('Close inspector')
  await page.reload()
  await setting('forest','compact')
  assert.equal(await resize.count(),0)
  await click('Open inspector')
  await width(312)
  await size(1024,768)
  await click('Open inspector')
  await visible('dialog.inspector')
  await close()
  await size(1440,900)
  await width(312)
  console.log('System, all six combinations, keyboard and pointer resize, focus, collapse, reload and restoration passed')

  await load('?palette=paper&density=compact')
  for (const [row,index] of [1,2,2,3].entries()) {
    await el('.report button[aria-label^="Inspect evidence"]').nth(row).click()
    assert.equal(await el('dialog .tool-list details[open] pre').textContent(),tools[index].output)
    await close()
  }
  await draft.fill('Which check failed?')
  await key('Control+k')
  await el('input[type=search]:focus').fill('ATL-289')
  await key('Enter')
  assert.ok((await el('.response pre').innerText()).includes(failed.output))
  await click('Back to lead')
  assert.equal(await draft.inputValue(),'Which check failed?')
  await draft.press('Enter')
  assert.equal(await el('.local p').innerText(),'Which check failed?')
  for (const [index, label] of ['Allow once','Answer'].entries()) {
    await el('.attention-list button').first().click()
    assert.ok((await el('h1').innerText()).includes(children[index].key))
    if (index) await el('input[type=radio]').first().check()
    await click(label)
    assert.match(await el('.child [role=status]').innerText(),/No command ran/)
    await click('Back to lead')
    assert.equal(await el('.attention-list button').count(),1-index)
  }
  assert.equal(await el('.attention-list').count(),0)
  await click('Work 20')
  await click('Failed 1')
  assert.equal(await el('.work .list button').count(),1)
  await click('Back to chat')
  console.log('Evidence, search, draft, follow-up, approval, question, failure and Work paths passed')

  for (const [w,h] of [[390,844],[320,720]]) {
    await size(w,h)
    await load('?palette=midnight')
    assert.ok((await el('.summary').innerText()).includes(caveat))
    await visible('.summary')
    await click('Session tools')
    await click('Inspector',el('dialog'))
    await visible('dialog.inspector')
    await visible('dialog .attention-list')
    await shot('inspector-' + w)
    await el('dialog .attention-list button').first().click()
    await visible('button[aria-label="Back to lead"]')
    await click('Back to lead')
    await click('Sessions')
    assert.equal(await el('dialog .branch').count(),20)
    await el('dialog .branch').last().click()
    assert.match(await el('h1').innerText(),/ATL-272/)
    await click('Back to lead')
    await load('?state=offline')
    await draft.fill('Keep this draft')
    assert.ok(await el('.send').isDisabled())
    await load('?state=no-provider')
    assert.equal(await el('h1').innerText(),'Connect an agent')
    await load('?state=empty')
    await click('New session')
    await el('dialog.create').waitFor()
    await close()
  }
  assert.deepEqual(errors,[])
  console.log('Narrow layout, 20 children, modal navigation, empty, no provider and offline passed. Zero external requests.')
} finally {
  await browser.close()
}
