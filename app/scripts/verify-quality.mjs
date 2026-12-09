// Headless verification for the image-blaster viewer (no playwright needed).
// Serves app/dist under /image-blaster/, drives the Playwright Chromium via
// CDP with Node's built-in WebSocket, and exercises the real upload flow in
// desktop and mobile emulation:
//   1. "Try a sample world" button (tiny 780-splat PLY control)
//   2. snow-street.spz via the file input (1M-splat real file)
// For each case it records window.__ibDebug.snapshot(), console errors, and
// a screenshot for pixel analysis.
// Usage: node scripts/verify-headless.mjs [desktop|mobile|both]
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { spawn } from 'node:child_process'
import { writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const DIST = join(process.cwd(), 'dist')
const SPZ = '/home/hatch/workspace/snow-street.spz'
const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`
const OUT = '/tmp/ib-verify-q'
const PORT = 8931
const DEBUG_PORT = 9333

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
          // SPA fallback for client-side routes.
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

async function runCase(cdp, name, quality, setup) {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  // Seed the persisted debug store BEFORE the app loads, so this case runs
  // at the requested quality (the store rehydrates viewerQuality from
  // localStorage on load; without this the previous case's quality leaks in
  // through the shared profile).
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/image-blaster/?seed=1` })
  await cdp.waitFor(`document.body.innerText.length > 0`, 30000, 'seed page')
  await cdp.evaluate(`localStorage.setItem('image-blaster-debug', JSON.stringify({state:{viewerQuality:'${quality}'},version:11}))`)
  // Unique query string forces a full reload: the app keeps local worlds in
  // memory across hash changes, so a plain re-navigate would land back in
  // the viewer instead of on the upload screen.
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/image-blaster/?verify=${name}` })
  await cdp.waitFor(
    `document.body.innerText.includes('Open a 3D world file')`,
    30000,
    'upload screen',
  )
  await setup(cdp)
  let snap
  try {
    snap = await cdp.waitFor(
      `window.__ibDebug && (window.__ibDebug.snapshot().phase === 'ready' || window.__ibDebug.snapshot().phase === 'error') ? window.__ibDebug.snapshot() : null`,
      150000,
      `${name}: splat ready/error`,
    )
  } catch (err) {
    // Report the stuck state instead of failing blind.
    const stuck = await cdp.evaluate(`(() => ({
      ibDebug: window.__ibDebug ? window.__ibDebug.snapshot() : null,
      bodyText: document.body.innerText.slice(0, 300),
      url: location.href,
    }))()`).catch(() => null)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }).catch(() => null)
    if (shot) await writeFile(`${OUT}/${name}-stuck.png`, Buffer.from(shot.data, 'base64'))
    console.log(`\n=== ${name} STUCK ===`)
    console.log(JSON.stringify(stuck, null, 2))
    console.log(`console (${cdp.console.length}):`)
    for (const l of cdp.console.slice(-10)) console.log(`  ${l.slice(0, 400)}`)
    throw err
  }
  // Wait until the probe has sampled at least one rendered frame (camera +
  // draw calls populated), so the screenshot shows a settled view.
  try {
    await cdp.waitFor(
      `window.__ibDebug && window.__ibDebug.snapshot().camera !== null && window.__ibDebug.snapshot().renderCalls > 0 ? true : null`,
      30000,
      `${name}: first sampled frame`,
    )
  } catch {
    console.log(`(note: ${name} never sampled a frame's draw calls)`)
  }
  // Wait until the worker sort has finished and the splats are actually
  // drawing (activeSplats > 0). 'ready' only means the file decoded; on a
  // cold start the WASM sort can lag the screenshot by seconds, which used
  // to fake a grey screen.
  try {
    await cdp.waitFor(
      `window.__ibDebug && (window.__ibDebug.snapshot().activeSplats ?? 0) > 0 ? true : null`,
      60000,
      `${name}: splats drawing`,
    )
  } catch {
    console.log(`(note: ${name} activeSplats never rose above 0)`)
  }
  await sleep(1500) // let a few more frames render after load
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
  const file = `${OUT}/${name}.png`
  await writeFile(file, Buffer.from(shot.data, 'base64'))
  const finalSnap = await cdp.evaluate(`window.__ibDebug ? window.__ibDebug.snapshot() : null`)
  console.log(`\n=== ${name} ===`)
  console.log(JSON.stringify(finalSnap, null, 2))
  console.log(`screenshot: ${file}`)
  const errors = cdp.console.filter((l) => l.startsWith('[error]') || l.startsWith('[exception]'))
  console.log(`console errors (${errors.length}):`)
  for (const e of errors.slice(0, 10)) console.log(`  ${e.slice(0, 400)}`)
  const warnings = cdp.console.filter((l) => l.startsWith('[warning]'))
  console.log(`console warnings (${warnings.length}):`)
  for (const w of warnings.slice(0, 10)) console.log(`  ${w.slice(0, 400)}`)
  cdp.console = []
  return finalSnap
}

async function setFileInput(cdp, filePath) {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  if (!nodeId) throw new Error('no file input found')
  await cdp.send('DOM.setFileInputFiles', { files: [filePath], nodeId })
  await cdp.evaluate(`(() => {
    const input = document.querySelector('input[type=file]')
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return input.files.length
  })()`)
}

async function main() {
  const mode = process.argv[2] || 'both'
  await mkdir(OUT, { recursive: true })
  const server = await serve()
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--no-sandbox',
    '--use-angle=swiftshader',
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--user-data-dir=/tmp/ib-verify-profile',
    '--window-size=1280,800',
    'about:blank',
  ], { stdio: 'ignore' })

  try {
    const cdp = await connectPage()

    // Device x quality matrix. Round 2 verified desktop+mobile without
    // controlling quality; the device failure ran at High while headless
    // mobile defaults to Low, so each combo is run explicitly. The hidpi
    // combo also matches the phone's devicePixelRatio (~3).
    // Pass a prefix on the command line (e.g. "mobile") to run only
    // matching combos; Chrome can wedge after the heavy snow-street loads,
    // so mobile is often run as its own fresh invocation.
    const only = process.argv[2] || ''
    const runs = [
      { device: 'desktop', quality: 'high' },
      { device: 'desktop', quality: 'low' },
      { device: 'mobile', quality: 'high' },
      { device: 'mobile', quality: 'low' },
      { device: 'mobile-hidpi', quality: 'high' },
    ].filter((r) => !only || `${r.device}-${r.quality}`.startsWith(only))

    for (const { device, quality } of runs) {
      const modeName = `${device}-${quality}`
      if (device === 'mobile' || device === 'mobile-hidpi') {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: 390, height: 844, deviceScaleFactor: device === 'mobile-hidpi' ? 3 : 1, mobile: true,
        })
        await cdp.send('Emulation.setUserAgentOverride', {
          userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
        })
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      } else {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
        })
        await cdp.send('Emulation.setUserAgentOverride', {
          userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        })
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      }

      await runCase(cdp, `${modeName}-sample`, quality, async () => {
        await cdp.evaluate(`(() => {
          const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Try a sample world'))
          if (!b) return 'no sample button'
          b.click()
          return 'clicked'
        })()`)
      })

      await runCase(cdp, `${modeName}-snow-street`, quality, async () => {
        await setFileInput(cdp, SPZ)
      })
    }
  } finally {
    chrome.kill()
    server.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
