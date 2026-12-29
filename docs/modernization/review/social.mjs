// Render the homepage's real typography, landscape and synthetic workspace offline.
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { mkdir } from 'node:fs/promises'

const out = '.tmp/modernization'
await mkdir(out, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://threave.invalid') return route.abort()
    return route.fulfill({ path: 'site' + (url.pathname === '/' ? '/index.html' : url.pathname) })
  })
  await page.goto('https://threave.invalid/')
  await page.addStyleTag({ content: `
    header > :not(.brand), .hero > :not(h1,.product), main > :not(.hero), footer { display:none }
    header.wrap { height:100px; justify-content:center }
    header .brand { margin:0; font-size:38px }
    .hero { padding:0 }
    h1 { font-size:78px; line-height:1.02 }
    .product { width:990px; margin-top:36px }
    .home::before { height:590px }
  ` })
  await page.locator('[data-palette=midnight]').evaluate(el => el.click())
  await page.locator('.product img').evaluate(img => img.decode())
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: out + '/og.png' })
} finally {
  await browser.close()
}
