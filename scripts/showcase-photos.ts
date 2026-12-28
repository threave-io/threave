import { copyFile, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type BrowserContextOptions, type Page } from '../web/node_modules/playwright'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const output = join(repoRoot, '.tmp', 'showcase', 'screenshots')
const frontendURL = 'http://127.0.0.1:15273'
const backendURL = 'http://127.0.0.1:18180'
const desktopViewport = { width: 1440, height: 960 }
const harbor = 'Harbor UI'
const navigation = 'Responsive navigation'
const harborPrompt = 'Polish the dashboard for launch.'
const splitReply = 'The dashboard structure is ready.'
const finalReply = 'The navigation, empty state, and dashboard now read as one flow.'
const navigationReply = 'The active section remains visible'
const navigationTest = 'cd harbor-ui && bun run test -- Navigation'
const integrationTest = 'cd harbor-ui && bun run test && bun run build'

if (await reachable(frontendURL) || await reachable(backendURL)) {
  throw new Error('Showcase ports are already in use; stop that server before running showcase:photos')
}

// Atlas uses the production asset build while Harbor runs on isolated Vite.
const build = Bun.spawn(['bun','run','build'], {cwd:join(repoRoot,'web'),stdout:'inherit',stderr:'inherit'})
if (await build.exited !== 0) throw new Error('Could not build the synthetic review app')
const server = Bun.spawn(['bun', 'run', 'scripts/showcase.ts', '--capture'], {
  cwd: repoRoot,
  stdout: 'inherit',
  stderr: 'inherit',
})
try {
  let ready = false
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await reachable(`${backendURL}/api/health`, true) && await reachable(`${frontendURL}/api/health`, true)) {
      ready = true
      break
    }
    if (server.exitCode !== null) throw new Error(`showcase server exited with ${server.exitCode}`)
    await Bun.sleep(500)
  }
  if (!ready) throw new Error('showcase server did not become healthy')

  await captureShowcase()
} finally {
  server.kill('SIGTERM')
  await server.exited
}

async function captureShowcase() {
  await mkdir(output, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  try {
    const frames = await mkdtemp(join(output, '.tour-'))
    try {
      await capturePages(browser, frames)
      const decision = Bun.spawn(['node', 'docs/modernization/review/tour-decision.mjs', frames], {
        cwd: repoRoot, stdout: 'inherit', stderr: 'inherit',
      })
      if (await decision.exited !== 0) throw new Error('Could not capture Atlas review')
      await encodeTour(frames)
    } finally {
      await rm(frames, { recursive: true, force: true })
    }
    console.log(`Saved synthetic showcase screenshots and a silent tour to ${output}`)
  } finally {
    await browser.close()
  }
}

async function capturePages(browser: Browser, frames: string) {
  const desktop = await showcasePage(browser, { viewport: desktopViewport, deviceScaleFactor: 1 })
  await openHome(desktop)
  await shot(desktop, join(output, 'home.png'))

  await desktop.getByRole('button', { name: 'Insights', exact: true }).click()
  const insights = desktop.getByRole('heading', { name: 'Insights', exact: true })
  await insights.waitFor()
  // The seed persists between captures. Include the same history even when it ages past seven days.
  await desktop.getByRole('button', { name: 'All time', exact: true }).click()
  await desktop.getByText(/^[1-9][\d,]* matching runs?$/).waitFor()
  await desktop.getByRole('heading', { name: 'Run activity', exact: true }).waitFor()
  await shot(desktop, join(output, 'insights.png'))
  // Keep the existing overview filename for consumers of the activity screenshot.
  await copyFile(join(output, 'insights.png'), join(output, 'overview.png'))

  await selectSession(desktop, harbor, finalReply)
  await sessions(desktop).getByRole('button', { name: navigation, exact: true }).waitFor()
  await sessions(desktop).getByRole('button', { name: 'Empty-state copy', exact: true }).waitFor()
  await desktop.getByRole('button', { name: 'Close inspector', exact: true }).waitFor()
  await chat(desktop).hover()
  await desktop.mouse.wheel(0, -10_000)
  await chat(desktop).getByText(harborPrompt, { exact: false }).scrollIntoViewIfNeeded()
  await chat(desktop).getByText(splitReply, { exact: false }).waitFor()
  await shot(desktop, join(output, 'harbor-split.png'))
  await tourFrame(desktop, join(frames, 'split.png'), 'The lead splits the dashboard work')

  await selectSession(desktop, navigation, navigationReply)
  await tourFrame(desktop, join(frames, 'child.png'), 'Open the responsive navigation child')
  await showTestEvidence(desktop, navigationReply, navigationTest, 'Tests: 6 passed')
  await shot(desktop, join(output, 'harbor-navigation.png'))
  await tourFrame(desktop, join(frames, 'evidence.png'), 'Inspect the child’s test output')

  await selectSession(desktop, harbor, finalReply)
  await showTestEvidence(desktop, finalReply, integrationTest, 'Tests: 24 passed')
  await chat(desktop).getByLabel('Tool output', { exact: true }).filter({
    hasText: 'Build completed in 1.3s',
  }).waitFor()
  await desktop.getByLabel('Session status',{exact:true}).getByText('feature/dashboard', {exact:true}).waitFor()
  await shot(desktop, join(output, 'harbor-ui.png'))
  await tourFrame(desktop, join(frames, 'review.png'), 'Return to the lead and review the integration')

  await desktop.goto(desktop.url().split('?')[0] + '/settings/schedules')
  await desktop.getByRole('button',{ name:'New schedule', exact:true }).click()
  await desktop.locator('#schedule-name').fill('Daily test report')
  await desktop.locator('#schedule-prompt').fill('Run the Harbor UI tests and summarize any failures. Include the failing command and the relevant output.')
  await desktop.locator('#schedule-prompt').blur()
  await shot(desktop, join(output, 'schedule.png'))
  await selectSession(desktop, 'Lantern API', 'A stale cursor returns a 400')
  await shot(desktop, join(output, 'lantern-api.png'))
  await desktop.context().close()

  const mobile = await showcasePage(browser, {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  })
  await openHome(mobile)
  await mobile.getByRole('button', { name: 'Open sessions', exact: true }).click()
  await selectSession(mobile, harbor, finalReply)
  await mobile.getByRole('dialog', { name: 'Sessions', exact: true }).waitFor({ state: 'hidden' })
  await shot(mobile, join(output, 'harbor-ui-mobile.png'))
  const phone = await mobile.screenshot({animations:'disabled', caret:'hide'})
  await mobile.context().close()
  const end = await browser.newPage({viewport:desktopViewport})
  await end.setContent(`<body style="background:#fcfbf6;color:#163934;display:flex;justify-content:center;align-items:center;gap:110px;margin:0;font:24px system-ui">
    <div style="width:470px"><p style="color:#06765d">Synthetic demo · Harbor UI</p>
    <h1 style="font-size:56px;letter-spacing:-2px;line-height:1.1">Pick up on<br>your phone.</h1>
    <p style="line-height:1.5">Reopen the same session to review the result and ask a follow-up.</p></div>
    <img style="height:810px;border:1px solid #bfd0c9;border-radius:22px;box-shadow:0 18px 50px #173a331a" src="data:image/png;base64,${phone.toString('base64')}">`)
  await shot(end, join(frames,'mobile.png'))
  await end.close()
}

async function showcasePage(browser: Browser, options: BrowserContextOptions) {
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    ...options,
  })
  await context.addInitScript(origin => {
    if (window.location.origin !== origin) return
    localStorage.setItem('gorchestra.theme', 'light')
    localStorage.setItem('gorchestra.density', 'compact')
    localStorage.setItem('threave.guide.hidden', 'true')
  }, frontendURL)
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  return page
}

async function openHome(page: Page) {
  await page.goto(frontendURL, { waitUntil: 'domcontentloaded' })
  const home = page.getByRole('region', { name: 'Home', exact: true })
  await home.getByRole('heading', { name: 'Home', exact: true }).waitFor()
  await home.getByRole('region', { name: 'Recent activity', exact: true })
    .getByRole('link', { name: /^Harbor UI\b/ }).waitFor()
}

function sessions(page: Page) {
  return page.getByRole('complementary', { name: 'Sessions', exact: true })
}

function chat(page: Page) {
  return page.getByRole('log', { name: 'Chat messages', exact: true })
}

async function selectSession(page: Page, title: string, reply: string) {
  await sessions(page).getByRole('button', { name: title, exact: true }).click()
  await chat(page).getByText(reply, { exact: false }).scrollIntoViewIfNeeded()
}

async function showTestEvidence(page: Page, reply: string, command: string, expected: string) {
  const turn = chat(page).getByRole('article').filter({ hasText: reply })
  const group = turn.getByRole('button', { name: /\b\d+ (commands|actions)$/, expanded: false })
  const expand = turn.getByRole('button', { name: `Expand ${command}`, exact: true })
  const collapsed = turn.getByRole('button', { name: `Collapse ${command}`, exact: true })
  await expand.or(collapsed).or(group).first().waitFor()
  if (await group.isVisible()) await group.click()
  if (!(await collapsed.isVisible())) await expand.click()
  await turn.getByLabel('Tool output', { exact: true }).filter({ hasText: expected }).scrollIntoViewIfNeeded()
  await turn.getByText(reply, { exact: false }).scrollIntoViewIfNeeded()
}

async function shot(page: Page, path: string, style?: string) {
  await page.mouse.move(0, 0)
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({ path, style, animations: 'disabled', caret: 'hide' })
}

async function tourFrame(page: Page, path: string, caption: string) {
  // The desktop status bar has room between its left and right groups for a capture-only caption.
  await shot(page, path, `
    html::after {
      content: ${JSON.stringify(`Synthetic demo · ${caption}`)};
      position: fixed;
      z-index: 100;
      inset: auto auto 2px 50%;
      transform: translateX(-50%);
      padding: 4px 10px;
      border-radius: 4px;
      background: hsl(var(--foreground));
      color: hsl(var(--background));
      font: 600 14px/20px system-ui, sans-serif;
      pointer-events: none;
    }
  `)
}

async function encodeTour(frames: string) {
  // Only ready states reach the timeline, including the very first frame.
  const scenes = [
    { file: 'split.png', seconds: 6 },
    { file: 'child.png', seconds: 4 },
    { file: 'evidence.png', seconds: 6 },
    { file: 'review.png', seconds: 6 },
    { file: 'decision.png', seconds: 6 },
    { file: 'mobile.png', seconds: 5 },
  ]
  const inputs = scenes.flatMap(({ file, seconds }) => [
    '-loop', '1', '-framerate', '24', '-t', String(seconds), '-i', join(frames, file),
  ])
  const streams = scenes.map((_, index) => `[${index}:v]`).join('')
  const movie = join(frames, 'tour.mp4')
  const conversion = Bun.spawn(['ffmpeg', '-y', '-loglevel', 'error', ...inputs,
    '-filter_complex', `${streams}concat=n=${scenes.length}:v=1:a=0[tour]`, '-map', '[tour]',
    '-an', '-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie],
    { cwd: repoRoot, stdout: 'inherit', stderr: 'inherit' })
  if (await conversion.exited !== 0) throw new Error('Could not encode showcase tour to MP4')
  await rename(movie, join(output, 'tour.mp4'))
}

async function reachable(url: string, requireOK = false) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(700) })
    await response.body?.cancel()
    return !requireOK || response.ok
  } catch {
    return false
  }
}
