// Run with Node from the worktree root. Write only ignored, self-contained review files.
import {createRequire} from 'node:module'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
const {build}=createRequire(resolve('web/package.json'))('esbuild')
const dir='docs/modernization/review/'
const dest='.tmp/modernization/'
await mkdir(dest,{recursive:true})
const asset=async (file,mime)=>'data:'+mime+';base64,'+(await readFile('site/assets/'+file)).toString('base64')
const css=(await readFile(dir+'study.css','utf8'))
  .replace('DM_SOURCE',await asset('fonts/dm-sans.woff2','font/woff2'))
  .replace('SERIF_SOURCE',await asset('fonts/source-serif-4.woff2','font/woff2'))
const {outputFiles:[js]}=await build({
  entryPoints:[dir+'study.jsx'],nodePaths:[resolve('web/node_modules')],bundle:true,write:false,
  platform:'browser',target:'es2022',minify:true,
  define:{MARK:JSON.stringify(await asset('mark.svg','image/svg+xml')),
    LANDSCAPE:JSON.stringify(await asset('highlands.webp','image/webp'))}
})
const shell='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; font-src data:; img-src data:"><title>Threave · Atlas study</title><style>'+css+'</style><div id="root"></div>'
const config='<script>const [direction="forest",state="busy",appearance="default"]=location.hash.slice(1).split("/");window.EXAMPLE={direction:direction||"forest",state,appearance};</script>'
const script='<script>'+js.text.replace(/<\/script/gi,'<\\/script')+'</script></html>'
await writeFile(dest+'study.html',shell+config+script)

const embed=value=>JSON.stringify(value).replaceAll('<','\\u003c')
const review=(await readFile(dir+'review.html','utf8'))
  .replace('DM_SOURCE',await asset('fonts/dm-sans.woff2','font/woff2'))
  .replaceAll('MARK_SOURCE',await asset('mark.svg','image/svg+xml'))
  .replace('STUDY_SHELL',()=>embed(shell))
  .replace('STUDY_SCRIPT',()=>embed(script))
await writeFile(dest+'review.html',review)
