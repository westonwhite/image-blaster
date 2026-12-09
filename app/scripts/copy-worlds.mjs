#!/usr/bin/env node
// Copy generated world assets (worlds/<slug>/...) into the Vite build output
// so a production build actually serves them. Vite only copies app/public/
// on its own; the worlds live one level up, next to the app, and the viewer
// manifest references them under /worlds/<slug>/....
// Hidden files (request metadata like .1-world-request.json) are skipped:
// they are resume/provenance data, not assets the viewer loads.
// Usage: node scripts/copy-worlds.mjs [worldsDir] [distDir]
import { cp, mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const worldsDir = path.resolve(process.argv[2] ?? path.join(here, '..', '..', 'worlds'))
const distDir = path.resolve(process.argv[3] ?? path.join(here, '..', 'dist'))
const destDir = path.join(distDir, 'worlds')

async function copyVisible(src, dest) {
  const entries = await readdir(src, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const from = path.join(src, entry.name)
    const to = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      await mkdir(to, { recursive: true })
      await copyVisible(from, to)
    } else if (entry.isFile()) {
      await cp(from, to)
    }
  }
}

async function main() {
  const slugs = await readdir(worldsDir, { withFileTypes: true }).catch(() => [])
  const dirs = slugs.filter((e) => e.isDirectory() && !e.name.startsWith('.'))
  if (!dirs.length) {
    console.log('copy-worlds: no worlds to copy.')
    return
  }
  await mkdir(destDir, { recursive: true })
  for (const dir of dirs) {
    await copyVisible(path.join(worldsDir, dir.name), path.join(destDir, dir.name))
  }
  console.log(`copy-worlds: copied ${dirs.length} world(s) to ${destDir}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
