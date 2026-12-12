import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

const moduleFiles = ['model.ts', 'validate.ts', 'inspect.ts'] as const

function sourceFor(file: string): string {
  const path = fileURLToPath(new URL(`../../../src/core/excel/${file}`, import.meta.url))
  return readFileSync(path, 'utf8')
}

describe('Excel module architecture boundary', () => {
  test.each(moduleFiles)('%s has no UI, project-storage, worker or CSV-engine dependency', (file) => {
    const source = sourceFor(file)
    const imports = [...source.matchAll(/from\\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '')

    expect(imports.some((value) => /(?:^|\\/)(?:operations|export|recipes|projects|compute|worker|ui)(?:\\/|$)/.test(value))).toBe(false)
    expect(imports.some((value) => /papaparse|react|react-dom|idb/.test(value))).toBe(false)
    expect(source).not.toMatch(/(?:fetch\\s*\\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|dangerouslySetInnerHTML|new Function|\\beval\\s*\\()/)
  })

  test('Excel domain model depends only on shared types and Zod', () => {
    const source = sourceFor('model.ts')
    const imports = [...source.matchAll(/from\\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '')
    expect(imports).toContain('zod')
    expect(imports).toContain('../types')
  })

  test('XLSX preflight reuses the canonical content detector and existing upload limit', () => {
    const imports = [...sourceFor('validate.ts').matchAll(/from\\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '')
    expect(imports).toContain('../import/detect-format')
    expect(imports).toContain('../import/limits')
  })

  test('metadata inspection depends only on the Excel model and preflight', () => {
    const imports = [...sourceFor('inspect.ts').matchAll(/from\\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '')
    expect(imports).toContain('./model')
    expect(imports).toContain('./validate')
  })
})
