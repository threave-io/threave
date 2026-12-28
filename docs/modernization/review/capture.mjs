import {chromium} from '../../../web/node_modules/playwright/index.mjs'
import {mkdir} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {sizes} from './atlas.mjs'

const dest='.tmp/modernization/'
const browser=await chromium.launch()
const errors=[]
try{
  for(const direction of process.argv.slice(2).length?process.argv.slice(2):['forest','paper','midnight']){
    await mkdir(dest+direction,{recursive:true})
    for (const [width,height] of sizes){
      const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce',isMobile:width<=390,hasTouch:width<=390})
      page.setDefaultTimeout(3000)
      page.on('pageerror',e=>{console.error(e);errors.push(e.message)})
      await page.goto(pathToFileURL(dest+'study.html').href+'#'+direction+'/busy')
      await page.locator('table').waitFor()
      await page.evaluate(()=>document.fonts.ready)
      await page.screenshot({path:dest+direction+'/'+width+'-audit.png'})
      console.log(direction,width,await page.evaluate(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect()
        const transcript=document.querySelector('.transcript')
        return [rect('.summary').width,Math.round(rect('.conclusion').bottom),Math.round(rect('.composer').top),
          transcript.scrollWidth-transcript.clientWidth,transcript.scrollHeight-transcript.clientHeight]
      }))
      await page.close()
    }
  }
  assert.deepEqual(errors,[])
}finally{await browser.close()}
