import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

// The bundled sample world must stay a valid PLY that Spark's reader
// accepts: it is the "does the renderer work at all" control on devices
// where a big .spz shows nothing.
describe('sample-world.ply', () => {
  it('is a valid binary PLY with the splat properties Spark expects', () => {
    const file = readFileSync(new URL('../../public/sample-world.ply', import.meta.url))
    const headerEnd = file.indexOf('end_header\n')
    expect(headerEnd).toBeGreaterThan(0)
    const header = file.subarray(0, headerEnd).toString('ascii')
    expect(header).toContain('format binary_little_endian 1.0')
    const vertexLine = header.split('\n').find((line) => line.startsWith('element vertex'))
    const count = Number(vertexLine?.split(' ')[2])
    expect(count).toBeGreaterThan(100)
    for (const prop of [
      'property float x',
      'property float y',
      'property float z',
      'property float f_dc_0',
      'property float f_dc_1',
      'property float f_dc_2',
      'property float opacity',
      'property float scale_0',
      'property float scale_1',
      'property float scale_2',
      'property float rot_0',
      'property float rot_1',
      'property float rot_2',
      'property float rot_3',
    ]) {
      expect(header).toContain(prop)
    }
    // 14 float32 properties per vertex.
    expect(file.length).toBe(headerEnd + 'end_header\n'.length + count * 14 * 4)
  })
})
