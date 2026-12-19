// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { nextRevision } from '../../src/compute/revisions'

describe('revision allocator', () => {
  it('hands out strictly increasing revisions and never repeats one', () => {
    const seen = new Set<number>()
    let previous = Number.NEGATIVE_INFINITY

    for (let index = 0; index < 500; index += 1) {
      const revision = nextRevision()
      expect(Number.isSafeInteger(revision)).toBe(true)
      expect(revision).toBeGreaterThan(previous)
      expect(seen.has(revision)).toBe(false)
      seen.add(revision)
      previous = revision
    }

    expect(seen.size).toBe(500)
  })
})
