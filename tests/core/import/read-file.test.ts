import { describe, expect, it, vi } from 'vitest'

import { MAX_FILE_BYTES } from '../../../src/core/import/limits'
import { readFileBytes } from '../../../src/core/import/read-file'

describe('readFileBytes', () => {
  it('rejects a file over the hard limit before reading its bytes', async () => {
    const arrayBuffer = vi.fn<() => Promise<ArrayBuffer>>()
    const file = { size: MAX_FILE_BYTES + 1, arrayBuffer }

    await expect(readFileBytes(file)).rejects.toThrow('larger than the 50 MiB limit')
    expect(arrayBuffer).not.toHaveBeenCalled()
  })

  it('rejects invalid file sizes before reading', async () => {
    const arrayBuffer = vi.fn<() => Promise<ArrayBuffer>>()
    await expect(readFileBytes({ size: Number.NaN, arrayBuffer })).rejects.toThrow('invalid size')
    expect(arrayBuffer).not.toHaveBeenCalled()
  })

  it('reads valid file bytes without changing them', async () => {
    const original = new Uint8Array([0x61, 0x2c, 0x62, 0x0a])
    const arrayBuffer = vi.fn(async () => original.slice().buffer)
    const result = await readFileBytes({ size: original.byteLength, arrayBuffer })

    expect([...result]).toEqual([...original])
    expect(arrayBuffer).toHaveBeenCalledOnce()
  })

  it('surfaces file read failures to the caller', async () => {
    const arrayBuffer = vi.fn(async () => { throw new DOMException('NotReadable', 'NotReadableError') })
    await expect(readFileBytes({ size: 4, arrayBuffer })).rejects.toMatchObject({ name: 'NotReadableError' })
  })
})
