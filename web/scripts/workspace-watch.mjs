// Run with node web/scripts/workspace-watch.mjs. Requires Playwright Chromium.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { once } from 'node:events'
import { createServer as tcpServer } from 'node:net'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const web = fileURLToPath(new URL('../', import.meta.url))
const tmp = mkdtempSync(join(tmpdir(), 'threave-watch-'))
const cwd = join(tmp, 'repo')
const binary = join(tmp, 'threave')
const env = { PATH: process.env.PATH, HOME: tmp, GORCHESTRA_OPEN: 'false' }
for (const provider of ['CODEX', 'CLAUDE', 'PI', 'OPENCODE']) {
  env[`GORCHESTRA_${provider}_BIN`] = '/usr/bin/false'
}
const git = (...args) => execFileSync('git', args, { cwd, env })
const write = (name, content) => writeFileSync(join(cwd, name), content)
let backend, frontend, browser
try {
  mkdirSync(cwd)
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Watcher test')
  git('config', 'user.email', 'watch@example.invalid')
  mkdirSync(join(cwd, 'internal/webassets/dist'), { recursive: true })
  write('internal/webassets/dist/index.html', 'initial')
  mkdirSync(join(cwd, '.cache'))
  write('.cache/note.md', '# Cached original')
  write('README.md', '# Initial')
  git('add', '.')
  git('commit', '-qm', 'Initial')
  execFileSync('go', ['build', '-o', binary, './cmd/app'], { cwd: join(web, '..') })
  const probe = tcpServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  probe.close()
  const target = 'http://127.0.0.1:' + port
  backend = spawn(binary, ['serve', '--db', join(tmp, 'test.db'), '--workspace', cwd], {
    cwd, env: { ...env, PORT: String(port), GORCHESTRA_HOST: '127.0.0.1' }, stdio: 'inherit',
  })
  for (let i = 0; i < 100; i++) {
    if (backend.exitCode !== null) throw Error('backend exited')
    if ((await fetch(target + '/api/health').catch(() => null))?.ok) break
    await sleep(100)
  }
  const response = await fetch(target + '/api/sessions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent_type: 'fake', title: 'Watcher test', workspace_path: cwd }),
  })
  if (!response.ok) throw Error(await response.text())
  const { session_id } = await response.json()
  frontend = await createServer({
    root: web, cacheDir: join(tmp, 'vite'), server: { host: '127.0.0.1', proxy: { '/api': { target } } },
  })
  await frontend.listen()
  const url = frontend.resolvedUrls.local[0] + 'sessions/' + session_id
  browser = await chromium.launch()
  async function open(path) {
    const page = await browser.newPage({ viewport: { width: 1700, height: 960 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', console.error)
    await page.goto(url + path)
    return page
  }
  const rail = await open('')
  const files = await open('/files')
  const views = [rail.locator('.command-rail'), files.locator('.host-console-frame')]
  async function check(text, state = 'visible') {
    await Promise.all(views.map(view => view.getByText(text, { exact: true }).waitFor({ state })))
    console.log(text, state, 'in both browsers')
  }
  await check('README.md')
  await check('main')
  // Let initial subscription handshakes settle before editing outside the app.
  await sleep(1000)
  write('outside.txt', 'external write')
  await check('outside.txt')
  await check('+1')
  renameSync(join(cwd, 'outside.txt'), join(cwd, 'renamed.txt'))
  await check('renamed.txt')
  await check('outside.txt', 'hidden')
  rmSync(join(cwd, 'renamed.txt'))
  await check('renamed.txt', 'hidden')
  write('README.md', '# Modified')
  await check('~1')
  git('add', '.')
  git('commit', '-qm', 'External commit')
  await check('~1', 'hidden')
  write('internal/webassets/dist/index.html', 'rebuilt')
  await check('~1')
  git('restore', 'internal/webassets/dist/index.html')
  await check('~1', 'hidden')
  git('switch', '-qc', 'external-branch')
  await check('external-branch')
  await views[1].getByText('README.md', { exact: true }).click()
  await files.getByRole('heading', { name: 'Modified' }).waitFor()
  write('README.md', '# Live preview')
  await files.getByRole('heading', { name: 'Live preview' }).waitFor()
  console.log('Open preview updated')
  rmSync(join(cwd, 'README.md'))
  await files.getByText('This file was deleted from disk.').waitFor()
  await rail.locator('.command-rail').getByText('-1', { exact: true }).waitFor()
  console.log('Open file deletion reported')

  // A deep edit in a pruned directory needs the slower reconciliation path.
  await files.getByRole('button', { name: 'Close file viewer' }).click()
  await views[1].getByText('.cache', { exact: true }).click()
  await views[1].getByText('note.md', { exact: true }).click()
  await files.getByRole('heading', { name: 'Cached original' }).waitFor()
  write('.cache/note.md', '# Cached change')
  await files.getByRole('heading', { name: 'Cached change' }).waitFor({ timeout: 22000 })
  console.log('Reconciled an external edit in a skipped directory')
} finally {
  await browser?.close()
  await frontend?.close()
  if (backend && backend.exitCode === null) {
    backend.kill()
    await once(backend, 'exit')
  }
  rmSync(tmp, { recursive: true, force: true })
}
