import worlds from 'virtual:worlds'
import { type World, type WorldEntry } from '../types/world'

export function loadWorlds(): WorldEntry[] {
  return worlds as WorldEntry[]
}

export async function fetchWorlds(): Promise<WorldEntry[]> {
  if (!import.meta.env.DEV) return loadWorlds()

  const response = await fetch('/__worlds', { cache: 'no-store' })
  if (!response.ok) throw new Error(await response.text())
  return response.json() as Promise<WorldEntry[]>
}

// A world asset URL is loadable by the viewer when it points at a bundled
// world under the site base path, or at a file the user opened on this
// device (a blob: URL created from a local .spz/.ply). Anything else
// (provider URLs, absolute paths outside the site) is rejected so the
// viewer never tries to fetch assets from somewhere unexpected.
export function isLocalWorldAssetUrl(url: string | undefined): boolean {
  if (!url) return false
  if (url.startsWith('blob:')) return true
  const base = import.meta.env.BASE_URL || '/'
  return url.startsWith(`${base}worlds/`)
}

function localWorldAssetUrl(url: string | undefined): string {
  return isLocalWorldAssetUrl(url) ? (url ?? '') : ''
}

export function getSplatUrl(world: World): string {
  const urls = world.assets.splats.spz_urls
  return localWorldAssetUrl(urls.full_res)
}
