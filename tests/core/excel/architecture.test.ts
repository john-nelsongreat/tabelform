import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

describe('B5.1 Excel module architecture boundary', () => {
  test('domain model depends only on shared contracts and its validation library', () => {
    const path = fileURLToPath(new URL('../../../src/core/excel/model.ts', import.meta.url))
    const source = readFileSync(path, 'utf8')
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '')

    expect(imports).toContain('zod')
    expect(imports).toContain('../types')
    expect(imports.some((value) => /(?:^|\/)(?:import|operations|export|recipes|projects|compute|worker|ui)(?:\/|$)/.test(value))).toBe(false)
    expect(source).not.toMatch(/from\s+['"][^'"]*\.\.\/\.\.\//)
  })
})
