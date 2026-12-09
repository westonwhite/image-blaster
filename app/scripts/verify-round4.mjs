// Round 4 headless verification for the image-blaster viewer.
// Two checks the main harness does not cover:
//
//   A. H-A reproduction: persist objectRenderMode 'wireframe' (the
//      leading hypothesis for the phone's grey screen: a non-Lit mode
//      hides the SparkRenderer mesh, so its sort never starts), then open
//      the sample world and confirm the splats still draw — the local
//      file must never be hidden by a persisted debug render mode.
//   B. Fallback rendering: open the sample world, force the sort
//      watchdog's unsorted fallback via __ibDebug.forceUnsortedFallback,
//      and confirm the identity ordering draws (activeSplats 780,
//      ordering ready, triangles on screen, no console errors).
//
// Usage: node scripts/verify-round4.mjs
import { createServer } from 'node:http'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { spawn } from 'node:child_process'

const DIST = join(process.cwd(), 'dist')
const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`
const OUT = '/tmp/ib-verify-r4'
const PORT = 8932
const DEBUG_PORT = 9334

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ply': 'application/octet-stream',
  '.spz': 'application/octet-stream',
}

function serve() {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      try {
        let url = decodeURIComponent(new URL(req.url, 'http://x').pathname)
        if (url === '/') {
          res.writeHead(302, { Location: '/image-blaster/' })
          return res.end()
        }
        if (!url.startsWith('/image-blaster/')) {
          res.writeHead(404)
          return res.end('not found')
        }
        let rel = url.slice('/image-blaster/'.length) || 'index.html'
        if (rel.endsWith('/')) rel += 'index.html'
        const path = join(DIST, rel)
        if (!existsSync(path)) {
          const index = await readFile(join(DIST, 'index.html'))
          res.writeHead(200, { 'Content-Type': 'text/html' })
          return res.end(index)
        }
        const data = await readFile(path)
        res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' })
        res.end(data)
      } catch (err) {
        res.writeHead(500)
        res.end(String(err))
      }
    })
    server.listen(PORT, '127.0.0.1', () => resolve(server))
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.console = []
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
        this.console.push(`[${msg.params.type}] ${text}`)
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.console.push(`[exception] ${msg.params.exceptionDetails.text} ${msg.params.exceptionDetails.exception?.description ?? ''}`)
      }
    }
  }

  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`evaluate failed: ${JSON.stringify(r.exceptionDetails)}`)
    return r.result.value
  }

  async waitFor(expression, timeoutMs, label) {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      try {
        const v = await this.evaluate(expression)
        if (v) return v
      } catch { /* keep waiting */ }
      await sleep(500)
    }
    throw new Error(`timeout waiting for: ${label}`)
  }
}

async function connectPage() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)
      const targets = await res.json()
      const page = targets.find((t) => t.type === 'page')
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => {
          ws.onopen = resolve
          ws.onerror = reject
        })
        return new Cdp(ws)
      }
    } catch { /* not up yet */ }
    await sleep(500)
  }
  throw new Error('could not connect to chrome devtools')
}

async function clickSample(cdp) {
  await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Try a sample world'))
    if (!b) return 'no sample button'
    b.click()
    return 'clicked'
  })()`)
}

async function waitReady(cdp, name) {
  await cdp.waitFor(
    `window.__ibDebug && (window.__ibDebug.snapshot().phase === 'ready' || window.__ibDebug.snapshot().phase === 'error') ? window.__ibDebug.snapshot() : null`,
    150000,
    `${name}: splat ready/error`,
  )
  await cdp.waitFor(
    `window.__ibDebug && (window.__ibDebug.snapshot().activeSplats ?? 0) > 0 ? true : null`,
    60000,
    `${name}: splats drawing`,
  )
  await sleep(1500)
}

async function snapAndShot(cdp, name) {
  const snap = await cdp.evaluate(`window.__ibDebug ? window.__ibDebug.snapshot() : null`)
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
  const file = `${OUT}/${name}.png`
  await writeFile(file, Buffer.from(shot.data, 'base64'))
  console.log(`\n=== ${name} ===`)
  console.log(JSON.stringify(snap, null, 2))
  console.log(`screenshot: ${file}`)
  return snap
}

function check(name, snap, assertions) {
  const failures = []
  for (const [label, ok] of assertions) {
    if (!ok) failures.push(label)
  }
  if (failures.length > 0) {
    throw new Error(`${name} FAILED: ${failures.join(', ')}`)
  }
  console.log(`${name}: all checks passed`)
}

async function main() {
  await mkdir(OUT, { recursive: true })
  const server = await serve()
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--no-sandbox',
    '--use-angle=swiftshader',
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--user-data-dir=/tmp/ib-verify-profile-r4',
    '--window-size=1280,800',
    'about:blank',
  ], { stdio: 'ignore' })

  try {
    const cdp = await connectPage()
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')

    // --- Test A: H-A reproduction (persisted wireframe mode) ---
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/image-blaster/?verify=r4-wireframe` })
    await cdp.waitFor(`document.body.innerText.includes('Open a 3D world file')`, 30000, 'upload screen')
    // Persist a non-Lit object render mode exactly the way the app does
    // (read the stored shape, flip the one field, write it back), then
    // reload so the store rehydrates with wireframe active.
    await cdp.evaluate(`(() => {
      const raw = localStorage.getItem('image-blaster-debug')
      const parsed = raw ? JSON.parse(raw) : { state: {}, version: 11 }
      parsed.state = { ...(parsed.state || {}), objectRenderMode: 'wireframe' }
      localStorage.setItem('image-blaster-debug', JSON.stringify(parsed))
      return parsed.state.objectRenderMode
    })()`)
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/image-blaster/?verify=r4-wireframe-2` })
    await cdp.waitFor(`document.body.innerText.includes('Open a 3D world file')`, 30000, 'upload screen after reload')
    await clickSample(cdp)
    await waitReady(cdp, 'r4-wireframe-sample')
    const snapA = await snapAndShot(cdp, 'r4-wireframe-sample')
    check('r4-wireframe-sample', snapA, [
      ['objectRenderMode is wireframe', snapA.objectRenderMode === 'wireframe'],
      ['local file forced visible despite wireframe', snapA.showSplat === true],
      ['spark mesh visible', snapA.sparkVisible === true],
      ['spark mesh rendered (instanceCount finite)', snapA.sparkRendered === true],
      ['780 active splats', snapA.activeSplats === 780],
      ['ordering ready', snapA.orderingReady === true],
      ['splats drew triangles', (snapA.renderTriangles ?? 0) > 1000],
      ['no error', snapA.lastError === null],
    ])

    // --- Test B: unsorted-fallback rendering ---
    // Restore Lit mode so the fallback is the only variable.
    await cdp.evaluate(`(() => {
      const raw = localStorage.getItem('image-blaster-debug')
      const parsed = raw ? JSON.parse(raw) : { state: {}, version: 11 }
      parsed.state = { ...(parsed.state || {}), objectRenderMode: 'lit' }
      localStorage.setItem('image-blaster-debug', JSON.stringify(parsed))
      return true
    })()`)
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/image-blaster/?verify=r4-fallback` })
    await cdp.waitFor(`document.body.innerText.includes('Open a 3D world file')`, 30000, 'upload screen')
    await clickSample(cdp)
    await cdp.waitFor(
      `window.__ibDebug && window.__ibDebug.snapshot().phase === 'ready' ? true : null`,
      150000,
      'r4-fallback: splat ready',
    )
    const forced = await cdp.evaluate(`window.__ibDebug ? window.__ibDebug.forceUnsortedFallback() : false`)
    console.log(`forceUnsortedFallback returned: ${forced}`)
    await sleep(2000)
    const snapB = await snapAndShot(cdp, 'r4-fallback-sample')
    check('r4-fallback-sample', snapB, [
      ['fallback applied', forced === true],
      ['fallback active in diagnostics', snapB.sortFallbackActive === true],
      ['780 active splats under fallback', snapB.activeSplats === 780],
      ['ordering ready under fallback', snapB.orderingReady === true],
      ['splats drew triangles under fallback', (snapB.renderTriangles ?? 0) > 1000],
      ['no error', snapB.lastError === null],
    ])

    const errors = cdp.console.filter((l) => l.startsWith('[error]') || l.startsWith('[exception]'))
    console.log(`\nconsole errors (${errors.length}):`)
    for (const e of errors.slice(0, 10)) console.log(`  ${e.slice(0, 400)}`)
    if (errors.length > 0) throw new Error('console errors present')
    console.log('\nROUND 4 HEADLESS: ALL PASSED')
  } finally {
    chrome.kill()
    server.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
