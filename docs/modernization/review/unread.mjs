// Build web first. Render real session trees with synthetic read positions.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'

const { build } = createRequire(resolve('web/package.json'))('esbuild')
const out = '.tmp/modernization/unread/'
await mkdir(out, { recursive: true })
const shell = await readFile('web/dist/index.html', 'utf8')
const cssPath = shell.match(/<link rel="stylesheet"[^>]+href="(.*?)"/)[1]
const font = await readFile('web/dist/fonts/dm-sans.woff2')
const css = (await readFile('web/dist' + cssPath, 'utf8'))
  .replaceAll('/fonts/dm-sans.woff2', 'data:font/woff2;base64,' + font.toString('base64'))
const {outputFiles:[js]} = await build({
  nodePaths:[resolve('web/node_modules')], alias:{'@':resolve('web/src')},
  loader:{'.css':'empty'}, bundle:true, write:false, platform:'browser', minify:true, jsx:'automatic',
  stdin:{loader:'jsx', resolveDir:resolve('web'), contents:`
    import { createRoot } from 'react-dom/client'
    import { SessionList } from '@/components/session-list'
    import { sessionGroupStorageKey } from '@/hooks/use-session-group-preference'
    const sessions = []
    const closed = []
    const states = {
      idle:{}, running:{status:'running'}, unread:{last_outcome_seq:1},
      input:{pending_input:true}, approval:{pending_permission_count:1}, failed:{status:'failed'},
    }
    function add(id,title,state,children=[],extra={}){
      sessions.push({id,title,status:'idle',agent_type:'codex',...states[state],...extra})
      if(children.length && id!=='expanded') closed.push(id)
      children.forEach((kind,i)=>sessions.push({
        id:id+i,title:'Child · '+kind,status:'idle',agent_type:'codex',parent_session_id:id,...states[kind],
      }))
    }
    add('idle','Idle','idle')
    add('new','Unread result','unread')
    add('busy','Running','running')
    add('input','Waiting for input','input')
    add('approval','Waiting for approval','approval')
    add('failed','Failed','failed')
    add('parent','Idle · unread child','idle',['unread'])
    add('selected','Running · unread child','running',['unread'])
    add('active','Idle · running child','idle',['running'])
    add('waiting','Input · running child','input',['running'])
    add('blocked','Running · input child','running',['input'])
    add('both','Running · running child','running',['running'])
    add('issue','Unread · failed child','unread',['failed'])
    add('mixed','Running · mixed activity','running',['running','running','running','unread','failed','approval'])
    add('double','Input · input child','input',['input'])
    add('split','Unread · approval child','unread',['approval'])
    add('muted','Muted','unread',[],{muted:true})
    add('expanded','Expanded parent','idle',['unread','approval','running'])
    localStorage.setItem(sessionGroupStorageKey,JSON.stringify(closed))
    const root = createRoot(document.querySelector('main'))
    const render = () => root.render(
      <SessionList sessions={sessions} variant="integrated" selectedSessionID="selected"
        onSelect={()=>{}} onCreate={()=>{}} />)
    render()
    window.resolveInput = () => {
      sessions.find(s=>s.id==='double0').pending_input=false
      sessions.find(s=>s.id==='double').pending_input=false
      render()
    }
    window.stress = () => {
      for(let i=0;i<300;i++) add('extra'+i,'Session '+i,i%2?'input':'running')
      render()
    }
  `},
})
const palettes = {
  paper:['7d8b81','10775e','eab82f','eab82f','c94f52'],
  midnight:['818995','65cdb2','f2c75c','f2c75c','f27d81'],
  forest:['82968a','70c6aa','efc16d','efc16d','e88080'],
}
const browser = await chromium.launch()
const gallery = new Map()
try {
  for (const scale of [1,2]) {
    const page = await browser.newPage({viewport:{width:960,height:840},deviceScaleFactor:scale,reducedMotion:'reduce'})
    for (const [palette,hex] of Object.entries(palettes)) {
      const path = out + palette + '.html'
      await writeFile(path, `<!doctype html><html data-palette="${palette}" data-theme="${palette==='paper'?'light':'dark'}">
        <style>${css}main{height:100vh;width:320px}</style><main></main><script>${js.text.replaceAll('</script','<\\/script')}</script>`)
      await page.goto(pathToFileURL(path).href)
      await page.locator('.session-row').first().waitFor({timeout:8000})
      await page.evaluate(()=>document.fonts.ready)
      const colors = hex.map(h=>'rgb(' + [...Buffer.from(h,'hex')].join(', ')+')')
      for (const density of ['compact','comfortable']) {
        await page.evaluate(d=>document.documentElement.dataset.density=d,density)
        const row = id=>page.locator('[data-session-id="'+id+'"] .session-select')
        await row('new').hover()
        await row('approval').focus()
        await page.keyboard.press('Tab')
        await page.keyboard.press('Escape')
        await page.waitForTimeout(180)
        const samples = await page.locator('.session-row').evaluateAll(rows=>rows.map(r=>{
          const svg=r.querySelector('svg.session-status')
          const {width,height}=svg.getBoundingClientRect()
          return {
            height:r.offsetHeight, slot:[width,height],
            x:r.querySelector('.session-name').getBoundingClientRect().x-18*Number(r.dataset.lineageDepth),
            circles:[...svg.querySelectorAll('circle')].map(c=>{
              const s=getComputedStyle(c)
              return [parseFloat(s.r),s.stroke==='none'?0:parseFloat(s.strokeWidth),s.stroke==='none'?s.fill:s.stroke]
            }).sort((a,b)=>a[0]-b[0]),
          }
        }))
        const expected=[[0],[2],[1],[3],[3],[4],[0,2],[1,2],[0,1],[3,1],[1,3],[1,1],[2,4],[1,3],[3,3],[2,3],[0],[0,3],[2],[3],[1]]
        assert.equal(samples.length,expected.length)
        for(const [i,sample] of samples.entries()){
          assert.equal(sample.height,density==='compact'?29:37)
          assert.equal(sample.x,samples[0].x)
          assert.deepEqual(sample.slot,[18,18])
          assert.deepEqual(sample.circles,expected[i].map((tone,j)=>[
            j?7:tone===0?4.375:tone===1?4:tone===3?3.5:5, j||tone===1?2:tone===0?1.25:tone===3?3:0, colors[tone],
          ]))
        }
        assert.equal(await page.locator('.session-spinner').first().evaluate(el=>getComputedStyle(el).animationName),'none')
        const pending = page.locator('.session-status [data-tone="waiting"]')
        assert.ok(await pending.evaluateAll(nodes=>nodes.every(n=>!n.getAnimations().length &&
          (n.matches('.session-child-status') ? getComputedStyle(n).strokeDasharray!=='none' : getComputedStyle(n).fill==='none'))))
        const name=palette+'-'+density+'-'+scale+'x'
        await page.locator('aside').screenshot({path:out+name+'.png'})
        const group = density + scale
        if (!gallery.has(group)) gallery.set(group, [])
        gallery.get(group).push(`<figure><figcaption>${name}</figcaption><a href="${name}.png"><img width="320" src="${name}.png"></a></figure>`)
      }
      if(scale===1){
        const mixed = page.locator('[data-session-id="mixed"] .session-select')
        await mixed.hover()
        const tooltip = page.getByRole('tooltip')
        await tooltip.waitFor({timeout:4000})
        assert.match(await tooltip.textContent(), /1 child awaiting approval · 1 child with errors · 1 child unread · 3 children running/)
        await page.screenshot({path:out+palette+'-tooltip.png'})
        await page.keyboard.press('Escape')
        await page.emulateMedia({reducedMotion:'no-preference'})
        const arcs = page.locator('[data-session-id="both"] .session-spinner')
        assert.equal(await arcs.locator('circle').count(),2)
        assert.equal(await arcs.evaluate(el=>getComputedStyle(el).animationDuration),'1.4s')
        await checkBreathing(page, palette)
        await page.emulateMedia({reducedMotion:'reduce'})
        await page.waitForFunction(()=>!document.querySelector('[data-tone="waiting"]').getAnimations().length)
        await mixed.hover()
        await page.waitForTimeout(180)
        const backgrounds = await page.evaluate(()=>[
          getComputedStyle(document.querySelector('aside')).backgroundColor,
          getComputedStyle(document.querySelector('[data-session-id="mixed"]')).backgroundColor,
          getComputedStyle(document.querySelector('[data-session-id="selected"]')).backgroundColor,
        ])
        const luminance = rgb=>rgb.match(/[0-9]+/g).reduce((sum,v,i)=>{
          const x=Number(v)/255
          return sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
        },0)
        console.log(palette,backgrounds.map(bg=>colors.map(color=>{
          const a=luminance(bg), b=luminance(color)
          return ((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2)
        })))

        await page.reload()
        await page.locator('.session-row').first().waitFor()
        await page.evaluate(()=>{
          const compare=document.createElement('section')
          compare.style.cssText='display:grid;grid-template-columns:repeat(5,108px);width:540px;background:hsl(var(--sidebar))'
          for(const svg of document.querySelectorAll('.session-status')){
            const copy=svg.cloneNode(true)
            copy.style.cssText='width:108px;height:108px'
            compare.append(copy)
          }
          document.querySelector('main').replaceChildren(compare)
        })
        await page.locator('section').screenshot({path:out+palette+'-detail.png'})
      }
    }
    if(scale===1) await checkLargeTree(page)
    await page.close()
  }
  await writeFile(out+'index.html', `<!doctype html><meta charset="utf-8"><title>Session indicators</title>
    <style>body{background:#1d1f23;color:#e4e6ea;font:16px system-ui}main{display:grid;grid-template-columns:repeat(3,320px);gap:16px}figure{margin:0}img{display:block;margin-top:8px;max-width:100%}</style>
    <h1>Session indicators</h1><p>Reduced motion · selected running parent · hovered unread result · keyboard focus on failure</p>
    <video width="960" controls loop muted playsinline src="session-activity.mp4"></video>
    <main>${[...gallery.values()].flat().join('')}</main>
    <h2>Geometry at 6× · sidebar order</h2>${Object.keys(palettes).map(p=>p+'<img src="'+p+'-detail.png"><img src="'+p+'-tooltip.png">').join('')}`)
} finally { await browser.close() }

async function checkBreathing(page, palette) {
  const pending = '.session-status [data-tone="waiting"]'
  await page.waitForFunction(sel=>document.querySelector(sel).getAnimations().length===1,pending)
  const parent = page.locator('[data-session-id="double"]')
  const box = () => parent.locator('.session-name').boundingBox()
  const before = await box()
  await page.waitForTimeout(350)
  await parent.locator('.session-disclosure').click()
  await page.locator('[data-session-id="double0"]').waitFor()
  const phases = await page.locator(pending).evaluateAll(nodes=>nodes.map(node=>{
    const [anim]=node.getAnimations()
    return [anim.startTime,anim.currentTime,anim.effect.getTiming().duration]
  }))
  assert.ok(phases.length>=10)
  for(const [start,time,duration] of phases){
    assert.equal(start,0)
    assert.equal(time,phases[0][1])
    assert.equal(duration,2200)
  }
  assert.ok(await page.locator('[data-tone="unseen"]').evaluateAll(nodes=>nodes.every(n=>!n.getAnimations().length)))
  const frames = await parent.locator(pending).evaluateAll(nodes=>nodes.map(node=>{
    const [animation]=node.getAnimations()
    animation.pause()
    return [0,1100,2200].map(t=>{
      animation.currentTime=t
      const style=getComputedStyle(node)
      return [Number(style.opacity), new DOMMatrix(style.transform).a]
    })
  }))
  const low=palette==='paper'?0.8:0.55
  assert.deepEqual(frames,[[[low,.9],[1,1],[low,.9]],[[low,1],[1,1],[low,1]]])
  await page.evaluate(()=>window.resolveInput())
  await parent.locator('[data-state="idle"]').waitFor()
  assert.equal(await parent.locator('.session-status').evaluate(el=>el.getAnimations({subtree:true}).length),0)
  assert.deepEqual(await box(),before)
}

async function checkLargeTree(page) {
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.reload()
  await page.waitForFunction(()=>typeof window.stress==='function')
  await page.evaluate(()=>window.stress())
  await page.locator('[data-session-id="extra299"]').waitFor()
  const client = await page.context().newCDPSession(page)
  await client.send('Performance.enable')
  const metrics=async()=>Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
  await page.waitForTimeout(500)
  const before=await metrics()
  const changes=await page.evaluate(async()=>{
    let count=0
    const observer=new MutationObserver(records=>count+=records.length)
    observer.observe(document.querySelector('main'),{attributes:true,subtree:true,childList:true})
    await new Promise(resolve=>setTimeout(resolve,2300))
    observer.disconnect()
    return count
  })
  const after=await metrics()
  console.log('321 rows, DOM changes',changes,'layout ms',Math.round(1000*(after.LayoutDuration-before.LayoutDuration)))
  assert.equal(changes,0)
}
