import { describe, it, expect } from 'vitest'
import { isSplatFile, makeLocalWorldEntry } from './localWorld'

function splatFile(name: string): File {
  return new File(['x'], name, { type: 'application/octet-stream' })
}

describe('localWorld', () => {
  it('accepts .spz and .ply files', () => {
    expect(isSplatFile(splatFile('room.spz'))).toBe(true)
    expect(isSplatFile(splatFile('ROOM.SPZ'))).toBe(true)
    expect(isSplatFile(splatFile('room.ply'))).toBe(true)
  })

  it('rejects anything else', () => {
    expect(isSplatFile(splatFile('photo.jpg'))).toBe(false)
    expect(isSplatFile(splatFile('scene.glb'))).toBe(false)
    expect(isSplatFile(splatFile('spz.txt'))).toBe(false)
  })

  it('builds a complete viewer entry from a local file', () => {
    const url = 'blob:http://localhost:4173/abc'
    const bytes = new Uint8Array([1, 2, 3])
    const entry = makeLocalWorldEntry(splatFile('snow-street.spz'), url, bytes, 0)

    expect(entry.slug).toBe('local-0')
    expect(entry.project.display_name).toBe('snow-street')
    expect(entry.world?.assets.splats.spz_urls.full_res).toBe(url)
    expect(entry.localFile).toEqual({ bytes, fileType: 'spz', fileName: 'snow-street.spz' })
    expect(entry.world?.assets.splats.semantics_metadata).toEqual({
      metric_scale_factor: 1,
      ground_plane_offset: 0,
      // Plain .spz files are Y-up already; only Marble worlds need the flip.
      flip_y: false,
    })
    expect(entry.world?.assets.mesh.collider_mesh_url).toBe('')
    expect(entry.worldVersions).toHaveLength(1)
    expect(entry.worldVersions[0].complete).toBe(true)
    expect(entry.worldVersions[0].world).toBe(entry.world)
    expect(entry.objectAssets).toEqual([])
  })

  it('numbers local slugs by index', () => {
    const entry = makeLocalWorldEntry(splatFile('a.spz'), 'blob:x', new Uint8Array(), 3)
    expect(entry.slug).toBe('local-3')
  })
})
