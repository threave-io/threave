// Local interactive review. Build web first. Stop with Ctrl-C to discard the
// synthetic workspace. Never bind the preview to the LAN or a human stack.
import { preview } from '../../../web/node_modules/vite/dist/node/index.js'
import { fileURLToPath } from 'node:url'
import { withAtlas } from './atlas-server.mjs'

const port = Number(process.env.ATLAS_PREVIEW_PORT || 15275)
if (![15275, 15276, 15277].includes(port)) throw new Error('Use an isolated Atlas preview port')
const root = fileURLToPath(new URL('../../../web/', import.meta.url))
await withAtlas(async ({baseURL}) => {
  const server = await preview({
    root, configFile: false,
    preview: {
      host: '127.0.0.1', port, strictPort: true, open: false,
      proxy: { '/api': { target: baseURL, ws: false } },
      headers: { 'Cache-Control': 'no-store' },
    },
  })
  console.log(`Atlas preview ready at http://127.0.0.1:${port}/sessions/atlas-release-audit`)
  await new Promise(resolve => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, resolve)
  })
  await server.close()
})
