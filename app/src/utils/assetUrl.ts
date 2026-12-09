// Join a site-root-relative asset path (e.g. '/butterfly/butterfly-loop.glb')
// onto the build base path, so the app also works when it is served from a
// subpath such as /image-blaster/ on GitHub Pages.
export function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/'
  return `${base}${path.replace(/^\//, '')}`
}
