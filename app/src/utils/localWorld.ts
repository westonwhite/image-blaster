import type { LocalSplatFile, World, WorldEntry } from '../types/world'

const SPLAT_EXTENSIONS = new Set(['.spz', '.ply'])

export function isSplatFile(file: File): boolean {
  const name = file.name.toLowerCase()
  for (const ext of SPLAT_EXTENSIONS) {
    if (name.endsWith(ext)) return true
  }
  return false
}

function fileTypeOf(file: File): LocalSplatFile['fileType'] {
  return file.name.toLowerCase().endsWith('.ply') ? 'ply' : 'spz'
}

// Build a viewer entry for a splat file the user opened on this device.
// The file itself is never uploaded anywhere: `url` is a blob: URL created
// with URL.createObjectURL(file) and `localFile.bytes` carries the raw bytes
// so Spark loads from memory instead of fetching a blob: URL (whose lack of
// a file extension leaves the loader guessing the format, and whose fetch
// can fail inside Spark's worker). There is no collider mesh, panorama,
// thumbnail, or audio for a bare splat file, so those are empty and the
// viewer renders the splat only.
//
// Note flip_y is false here: bundled Marble worlds set it true because their
// splats are stored Y-flipped, but a plain .spz/.ply from anywhere else is
// already Y-up, and flipping it would hang the scene upside down.
export function makeLocalWorldEntry(file: File, url: string, bytes: Uint8Array, index: number): WorldEntry {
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
        semantics_metadata: { metric_scale_factor: 1, ground_plane_offset: 0, flip_y: false },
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
    localFile: { bytes, fileType: fileTypeOf(file), fileName: file.name },
    worldVersions: [{ index: 0, label: 'v0', world, complete: true }],
    objectAssets: [],
    allObjectAssets: [],
    sourceImageVersions: [],
    worldSfxUrls: [],
  }
}
