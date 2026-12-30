// Run unread.mjs first. Sample the real browser animations at 30 fps for
// four breathing cycles, then switch the browser to reduced motion.
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const out = '.tmp/modernization/unread/'
const themes = ['paper','midnight','forest']
await writeFile(out+'motion.html', `<!doctype html><meta charset="utf-8"><title>Session activity</title>
<style>
body{margin:0;display:flex;background:#1d1f23;color:#e4e6ea;font:500 14px system-ui}
header{padding:0 16px;line-height:40px;text-transform:capitalize}
iframe{display:block;border:0;width:320px;height:660px}
span{float:right;font-size:12px;color:#b7bdc7;text-transform:none}
span:after{content:"Motion on"}@media(prefers-reduced-motion:reduce){span:after{content:"Reduced motion"}}
</style>${themes.map(t=>'<section><header>'+t+'<span></span></header><iframe title="'+t+'" src="'+t+'.html"></iframe></section>').join('')}`)

const browser=await chromium.launch()
try {
  const page=await browser.newPage({viewport:{width:960,height:700},deviceScaleFactor:2,reducedMotion:'no-preference'})
  await page.goto(pathToFileURL(out+'motion.html').href)
  const frames=page.mainFrame().childFrames()
  assert.equal(frames.length,3)
  await Promise.all(frames.map(async frame=>{
    await frame.locator('.session-row').last().waitFor()
    await frame.evaluate(async()=>{
      await document.fonts.ready
      window.motion = document.querySelector('aside').getAnimations({subtree:true})
      window.motion.forEach(a=>a.pause())
    })
    assert.ok(await frame.evaluate(()=>window.motion.some(a=>a.effect.getTiming().duration===2200)))
  }))
  const ffmpeg=spawn('ffmpeg',['-loglevel','error','-y','-f','image2pipe','-framerate','30','-i','-',
    '-c:v','libx264','-crf','14','-pix_fmt','yuv420p','-movflags','+faststart',out+'session-activity.mp4'],
    {stdio:['pipe','ignore','inherit']})
  const done=once(ffmpeg,'close')
  const send=async data=>{if(!ffmpeg.stdin.write(data))await once(ffmpeg.stdin,'drain')}
  try {
    for(let i=0;i<264;i++){
      await Promise.all(frames.map(f=>f.evaluate(t=>window.motion.forEach(a=>{a.currentTime=t}),i*1000/30)))
      await send(await page.screenshot())
    }
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.waitForTimeout(250)
    const still=await page.screenshot({path:out+'reduced.png'})
    for(let i=0;i<96;i++)await send(still)
  } finally {ffmpeg.stdin.end()}
  assert.equal((await done)[0],0)
} finally {await browser.close()}
