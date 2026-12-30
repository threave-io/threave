// Run after web/bun run build. Bundle the real components with the shipped CSS.
import { createRequire } from 'node:module'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'

const { build } = createRequire(resolve('web/package.json'))('esbuild')
const dest = '.tmp/modernization/components/'
await mkdir(dest, {recursive:true})
const dist = 'web/dist'
const shell = await readFile(dist + '/index.html','utf8')
const cssPath = shell.match(/<link rel="stylesheet"[^>]+href="(.*?)"/)[1]
const inline = async (path,type) => 'data:'+type+';base64,'+(await readFile(dist + path)).toString('base64')
const css = (await readFile(dist + cssPath,'utf8')).replaceAll('/fonts/dm-sans.woff2',await inline('/fonts/dm-sans.woff2','font/woff2'))
const {outputFiles:[js]} = await build({
  entryPoints:['docs/modernization/review/specimen.jsx'], nodePaths:[resolve('web/node_modules')],
  alias:{'@':resolve('web/src')}, bundle:true, write:false, platform:'browser', target:'es2022',
  minify:true, jsx:'automatic',
})
const content = js.text.replaceAll('/icon.svg',await inline('/icon.svg','image/svg+xml')).replace(/<\/script/gi,'<\\/script')
const layout = `
  body { overflow:auto }
  main { margin:clamp(16px,5vw,60px) auto;padding:0 var(--panel-inset);max-width:780px }
  header,.sample-row { display:flex;align-items:center;gap:10px;flex-wrap:wrap }
  header { padding-bottom:16px;border-bottom:1px solid hsl(var(--border)) }
  header img { width:32px }
  h1 { font-size:var(--text-session);font-weight:600;letter-spacing:-.025em }
  header small { margin-left:auto;text-transform:capitalize }
  header small,footer { color:hsl(var(--muted-foreground));font-size:var(--text-meta) }
  main>p { font-size:var(--conversation-text);line-height:1.6 }
  code { font-size:var(--text-code) }
  header,.sample-row,main>p,.sample-table { margin-bottom:var(--section-space) }
  #labels span { gap:5px }
  #labels svg { width:14px;height:14px }
  [role=tabpanel] { margin-top:16px }
  [role=tablist] { max-width:100%;overflow-x:auto }
  .sample-table { overflow:auto;margin-top:8px }
  footer { margin-top:24px }
`
const html = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Threave · Components</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+layout+'</style><div id="root"></div><script>'+content+'</script></html>'
await writeFile(dest+'index.html',html)
const browser = await chromium.launch()
const errors = [], checks = []
try {
  const page = await browser.newPage({viewport:{width:1000,height:830}, colorScheme:'light', reducedMotion:'reduce'})
  page.setDefaultTimeout(3500)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{ if (/^https?:/.test(r.url())) errors.push(r.url()) })
  await page.goto(pathToFileURL(dest+'index.html').href)
  await page.locator('table').waitFor()
  await page.evaluate(()=>document.fonts.ready)
  const choose = async name => {
    await page.getByRole('button',{name:'App menu'}).click()
    await page.getByRole('menuitemradio',{name,exact:true}).click()
    await page.locator('[role=menu]').waitFor({state:'detached'})
    await page.locator('button[aria-label="App menu"]:focus').waitFor()
  }
  for (const density of ['Compact','Comfortable']) {
    await choose(density)
    let geometry
    for (const palette of ['Paper','Midnight','Forest']) {
      await choose(palette)
      await page.locator('html[data-palette='+palette.toLowerCase()+'][data-density='+density.toLowerCase()+']').waitFor()
      await page.keyboard.press('Tab')
      await page.screenshot({path:dest+palette+'-'+density+'.png'})
      const result = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement)
        const probe = document.createElement('div')
        document.body.append(probe)
        const role = name => {
          probe.style.color = 'hsl(var(--'+name+'))'
          return parse(getComputedStyle(probe).color)
        }
        const parse = color => color.match(/[\d.]+/g).map(Number)
        const lum = channels => [0.2126,0.7152,0.0722].reduce((sum,weight,i)=>{
          const c = channels[i]/255
          return sum + weight*(c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4)
        },0)
        const ratios = []
        const check = (name,a,b,target=4.5) => {
          const ratio = (Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05)
          ratios.push({name,ratio:+ratio.toFixed(3),pass:ratio>=target})
        }
        for (const surface of ['background','sidebar','card','hover','selected']) {
          for (const fg of ['foreground','secondary-foreground','muted-foreground','link','warning','destructive','info']) {
            check(fg+' on '+surface,role(fg),role(surface))
          }
          check('warning indicator on '+surface,role('warning-indicator'),role(surface),3)
          check('ring on '+surface,role('ring'),role(surface),3)
          check('input on '+surface,role('input'),role(surface),3)
        }
        for (const bg of ['primary','destructive']) check(bg+' button',role(bg+'-foreground'),role(bg))
        for (const label of document.querySelectorAll('#labels span')) {
          const {backgroundColor,color} = getComputedStyle(label)
          const fill = parse(backgroundColor)
          const actual = role('background').map((v,i)=>v*(1-fill[3])+fill[i]*fill[3])
          check(label.textContent,parse(color),actual)
        }
        probe.remove()
        const sizes = ['#actions button','input','table','h1'].map(selector=>{
          const {width,height}=document.querySelector(selector).getBoundingClientRect()
          return [width,height]
        })
        return {sizes,ratios,font:style.fontFamily,canvas:style.backgroundColor,
          focus:document.activeElement.matches('#actions button:focus-visible')}
      })
      assert.ok(result.focus, 'focus should return to the menu trigger before advancing to New session')
      assert.ok(result.font.includes('DM Sans'))
      assert.equal(result.sizes[0][1],density === 'Compact' ? 36 : 40)
      assert.equal(result.sizes[1][1],result.sizes[0][1])
      if (geometry) assert.deepEqual(result.sizes,geometry)
      geometry=result.sizes
      const failures=result.ratios.filter(({pass})=>!pass)
      console.log(palette,density,result.canvas,result.sizes[0],failures)
      checks.push({palette,density,...result})
    }
  }
  await page.reload()
  await page.locator('html[data-palette=forest][data-density=comfortable]').waitFor()
  for (const name of ['Empty','Loading','Error','Offline']) {
    await page.getByRole('tab',{name,exact:true}).click()
    await page.locator('[role=tabpanel]:visible h2').waitFor()
  }
  assert.deepEqual(errors,[])
  await writeFile(dest+'contrast.json',JSON.stringify(checks,null,2))
  assert.equal(checks.flatMap(check=>check.ratios).filter(r=>!r.pass).length,0)
} finally { await browser.close() }
