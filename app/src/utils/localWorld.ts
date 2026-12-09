import type { World, WorldEntry } from '../types/world'

const SPLAT_EXTENSIONS = new Set(['.spz', '.ply'])

export function isSplatFile(file: File): boolean {
  const name = file.name.toLowerCase()
  for (const ext of SPLAT_EXTENSIONS) {
    if (name.endsWith(ext)) return true
  }
  return false
}

// Build a viewer entry for a splat file the user opened on this device.
// The file itself is never uploaded anywhere: `url` is a blob: URL created
// with URL.createObjectURL(file), so the bytes stay in the browser. There
// is no collider mesh, panorama, thumbnail, or audio for a bare splat file,
// so those are empty and the viewer renders the splat only.
export function makeLocalWorldEntry(file: File, url: string, index: number): WorldEntry {
  const displayName = file.name.replace(/\.(spz|ply)$/i, '') || file.name
  const slug = `local-${index}`
  const world: World = {
    world_id: slug,
    display_name: displayName,
    assets: {
      mesh: { collider_mesh_url: '' },
      imagery: { pano_url: '' },
      splats: {
        spz_urls: { full_res: url },
        semantics_metadata: { metric_scale_factor: 1, ground_plane_offset: 0, flip_y: true },
      },
      thumbnail_url: '',
      caption: `Opened from ${file.name} on this device. Nothing was uploaded.`,
    },
    world_marble_url: '',
    tags: null,
    world_prompt: null,
    created_at: new Date().toISOString(),
    updated_at: null,
  }
  return {
    slug,
    project: { slug, display_name: displayName },
    world,
    worldVersions: [{ index: 0, label: 'v0', world, complete: true }],
    objectAssets: [],
    allObjectAssets: [],
    sourceImageVersions: [],
    worldSfxUrls: [],
  }
}
