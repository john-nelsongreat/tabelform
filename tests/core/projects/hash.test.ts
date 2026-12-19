import { describe, expect, it } from 'vitest'

import { sha256Blob } from '../../../src/core/projects/hash'

describe('source Blob SHA-256 hashing', () => {
  it('returns the standard SHA-256 digest for known content', async () => {
    expect(await sha256Blob(new Blob([]))).toBe('sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(await sha256Blob(new Blob(['abc']))).toBe('sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('produces the same content hash for equal bytes regardless of filename', async () => {
    const first = await sha256Blob(new Blob(['name,age\\nAda,36\\n'], { type: 'text/csv' }))
    const second = await sha256Blob(new Blob(['name,age\\nAda,36\\n'], { type: 'text/plain' }))
    expect(first).toBe(second)
  })

  it('rejects non-Blob input', async () => {
    await expect(sha256Blob({} as Blob)).rejects.toThrow('A Blob is required')
  })
})
