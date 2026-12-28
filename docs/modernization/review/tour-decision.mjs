// Invoked by showcase:photos for a distinct, explicitly synthetic review example.
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { withAtlas } from './atlas-server.mjs'
import { join } from 'node:path'
import { branch, caveat } from './atlas.mjs'

await withAtlas(async ({baseURL,leadID})=>{
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({viewport:{width:1440,height:960},colorScheme:'light',reducedMotion:'reduce',serviceWorkers:'block'})
    await page.route(url=>/^https?:/.test(url.protocol) && url.origin!==baseURL,r=>r.abort())
    await page.goto(baseURL+'/sessions/'+leadID)
    await page.getByText(caveat,{exact:false}).first().waitFor()
    await page.getByLabel('Session status',{exact:true}).getByText(branch,{exact:true}).waitFor()
    await page.getByRole('button',{name:/approval.*ATL-291/i}).waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await page.screenshot({path:join(process.argv[2],'decision.png'),animations:'disabled',caret:'hide',
      style:'html::after{content:"Synthetic demo · Atlas · Review evidence before archiving";position:fixed;z-index:100;bottom:2px;left:50%;transform:translateX(-50%);padding:4px 10px;border-radius:4px;background:hsl(var(--foreground));color:hsl(var(--background));font:600 14px/20px system-ui}'})
  } finally { await browser.close() }
})
