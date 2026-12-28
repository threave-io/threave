// Render real browser pixels and verify that appearance never controls geometry.
import {chromium} from '../../../web/node_modules/playwright/index.mjs'
import {mkdir,writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {sizes} from './atlas.mjs'
const dir='.tmp/modernization/reference/'
await mkdir(dir,{recursive:true})
const browser=await chromium.launch()
const errors=[]
const measures=[]
const source=pathToFileURL(dir+'workspace.html').href
try{
  const page=await browser.newPage({reducedMotion:'reduce'})
  page.setDefaultTimeout(3500)
  page.on('pageerror',e=>{console.error(e);errors.push(e.message)})
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height})
    for(const inspector of width>=1280?['open','closed']:['closed']){
      let comparison
      for(const palette of ['paper','midnight','forest']){
        const name=[width,palette,inspector].join('-')
        await page.goto(source+'?'+new URLSearchParams({palette,inspector,density:'compact'}))
        await page.locator('table').waitFor()
        await page.evaluate(()=>document.fonts.ready)
        await page.screenshot({path:dir+name+'.png',animations:'disabled'})
        const geometry=await page.evaluate(()=>{
          const box=s=>{
            const e=document.querySelector(s)
            if(!e)return null
            const {x,y,width,height}=e.getBoundingClientRect()
            return [x,y,width,height]
          }
          const el=document.querySelector('.transcript')
          return {mast:box('.mast'), search:box('.find'), tree:box('.tree'), read:box('.read'), inspector:box('.inspector'),
            report:box('table'),summary:box('.summary'),conclusion:box('.conclusion'),composer:box('.composer'),
            footer:box('footer'),extra:el.scrollWidth-el.clientWidth,children:document.querySelectorAll('.branch').length}
        })
        console.log(name,geometry.read[2],geometry.conclusion[1]+geometry.conclusion[3],geometry.composer[1],geometry.extra)
        if(comparison)assert.deepEqual(geometry,comparison,name)
        comparison=geometry
        assert.equal(geometry.extra,0,name)
        assert.equal(geometry.children,20)
        assert.equal(Boolean(geometry.inspector),inspector==='open')
        assert.ok(geometry.summary[1]+geometry.summary[3]<=geometry.composer[1])
        if(width>=1280)assert.ok(Math.abs(geometry.search[0]+geometry.search[2]/2-width/2)<=1)
        measures.push({name,...geometry})
      }
    }
  }
  assert.deepEqual(errors,[])
  await writeFile(dir+'geometry.json',JSON.stringify(measures,null,2))
}finally{await browser.close()}

const {readFile}=await import('node:fs/promises')
const inline=async (path,type)=>'data:'+type+';base64,'+(await readFile(path)).toString('base64')
const images={}
for (const {name} of measures.filter(m=>m.mast[2]>=1280&&!m.name.includes('forest'))){
  images[name]=await inline(dir+name+'.png','image/png')
}
assert.equal(Object.keys(images).length,8)
const html=(await readFile('docs/modernization/review/review.html','utf8'))
  .replace('DM_SOURCE',await inline('site/assets/fonts/dm-sans.woff2','font/woff2'))
  .replace('MARK_SOURCE',await inline('site/assets/mark.svg','image/svg+xml'))
  .replace('FRAME_IMAGES',JSON.stringify(images))
await writeFile(dir+'index.html',html)
