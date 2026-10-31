// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { importCsv } from '../../../src/core/import/import-csv'
import { checkCompatibility } from '../../../src/core/recipes/compatibility'
import { parseRecipe } from '../../../src/core/schemas/recipe'

const RECIPE_FIXTURES = resolve(process.cwd(), 'fixtures/recipes')
const FIXTURES = resolve(process.cwd(), 'fixtures')
const README = join(FIXTURES, 'README.md')

function readText(file: string): string {
  return readFileSync(join(RECIPE_FIXTURES, file), 'utf8')
}

function parseJsonFixture(file: string): unknown {
  return JSON.parse(readText(file)) as unknown
}

interface ValidCase {
  file: string
  id: string
  name: string
  delimiter: string
  encoding: string
  headerRecordIndex: number
  operations: unknown[]
  sourceColumns: unknown[]
}

const VALID_CASES: ValidCase[] = [
  {
    file: 'valid-minimal.json',
    id: 'recipe-minimal-01',
    name: 'Trim customer names',
    delimiter: 'auto',
    encoding: 'utf-8',
    headerRecordIndex: 1,
    operations: [
      {
        type: 'trim',
        scope: {
          kind: 'columns',
          columns: [{ name: 'name', occurrence: 1 }],
        },
      },
    ],
    sourceColumns: [
      { name: 'id', occurrence: 1 },
      { name: 'name', occurrence: 1 },
      { name: 'email', occurrence: 1 },
      { name: 'city', occurrence: 1 },
    ],
  },
  {
    file: 'valid-four-operations.json',
    id: 'recipe-four-ops-01',
    name: 'Clean messy customers',
    delimiter: ';',
    encoding: 'windows-1252',
    headerRecordIndex: 2,
    operations: [
      { type: 'trim', scope: { kind: 'all' } },
      { type: 'removeEmptyRows' },
      {
        type: 'removeDuplicates',
        keys: { kind: 'all' },
        keep: 'first',
        caseSensitive: false,
        compareAfterTrim: true,
      },
      {
        type: 'handleMissingValues',
        action: {
          kind: 'dropRows',
          columns: [
            { name: 'name', occurrence: 1 },
            { name: 'email', occurrence: 1 },
          ],
          match: 'any',
        },
      },
    ],
    sourceColumns: [
      { name: 'id', occurrence: 1 },
      { name: 'name', occurrence: 1 },
      { name: 'email', occurrence: 1 },
      { name: 'city', occurrence: 1 },
    ],
  },
]

describe('valid recipe fixtures', () => {
  for (const fixture of VALID_CASES) {
    it(`parses ${fixture.file} into the recipe the file describes`, () => {
      const result = parseRecipe(parseJsonFixture(fixture.file))

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.recipe.schemaVersion).toBe(1)
      expect(result.recipe.id).toBe(fixture.id)
      expect(result.recipe.name).toBe(fixture.name)
      expect(result.recipe.importSettings).toEqual({
        delimiter: fixture.delimiter,
        encoding: fixture.encoding,
        headerRecordIndex: fixture.headerRecordIndex,
      })
      expect(result.recipe.operations).toEqual(fixture.operations)
      expect(result.recipe.sourceColumns).toEqual(fixture.sourceColumns)
    })
  }

  it('gives every valid fixture ISO timestamps and a unique id', () => {
    const ids = new Set<string>()

    for (const fixture of VALID_CASES) {
      const result = parseRecipe(parseJsonFixture(fixture.file))
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      expect(new Date(result.recipe.createdAt).toISOString()).toBe(result.recipe.createdAt)
      expect(new Date(result.recipe.updatedAt).toISOString()).toBe(result.recipe.updatedAt)
      ids.add(result.recipe.id)
    }

    expect(ids.size).toBe(VALID_CASES.length)
  })

  it('replays the four-operation recipe against the messy customers fixture', () => {
    const parsed = parseRecipe(parseJsonFixture('valid-four-operations.json'))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const imported = importCsv(readFileSync(join(FIXTURES, 'customers-messy.csv')))
    expect(imported.ok).toBe(true)
    if (!imported.ok) return

    const compatibility = checkCompatibility(
      parsed.recipe,
      imported.dataset,
      imported.warnings,
    )

    expect(compatibility.status).toBe('compatible')
    expect(compatibility.blocking).toEqual([])
    expect(compatibility.info.extraColumns).toEqual([])
    expect(compatibility.info.reordered).toBe(false)
    expect(compatibility.info.absentUnreferencedSourceColumns).toEqual([])
  })
})

interface InvalidCase {
  file: string
  code: string
  path: string
}

const INVALID_CASES: InvalidCase[] = [
  { file: 'invalid-version.json', code: 'unsupported-schema-version', path: 'schemaVersion' },
  { file: 'invalid-extra-key.json', code: 'invalid-recipe', path: 'fileData' },
  { file: 'invalid-empty-operations.json', code: 'invalid-recipe', path: 'operations' },
  { file: 'invalid-name.json', code: 'invalid-recipe', path: 'name' },
  { file: 'invalid-unknown-operation.json', code: 'invalid-recipe', path: 'operations.0.type' },
]

describe('invalid recipe fixtures', () => {
  for (const fixture of INVALID_CASES) {
    it(`rejects ${fixture.file} with ${fixture.code} at ${fixture.path}`, () => {
      const result = parseRecipe(parseJsonFixture(fixture.file))

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.errors[0]?.code).toBe(fixture.code)
      expect(result.errors[0]?.path).toBe(fixture.path)
    })
  }

  it('rejects the corrupted file as not being a recipe object', () => {
    const raw = readText('corrupted-not-json.txt')

    expect(() => JSON.parse(raw)).toThrow()
    const result = parseRecipe(raw)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]?.code).toBe('invalid-recipe')
  })
})

describe('recipe fixtures manifest', () => {
  const readme = readFileSync(README, 'utf8')

  function recipeSection(): string {
    const start = readme.indexOf('\n## Recipe fixtures\n')
    expect(start).toBeGreaterThan(-1)
    const after = readme.slice(start + 1)
    const next = after.indexOf('\n## ', 1)
    return next === -1 ? after : after.slice(0, next)
  }

  it('lists every recipe fixture on disk exactly once', () => {
    const listed = [...recipeSection().matchAll(/^- `([^`]+)` — /gm)].map(
      (match) => match[1]!,
    )
    const onDisk = readdirSync(RECIPE_FIXTURES).sort()

    expect(listed).toHaveLength(onDisk.length)
    expect(new Set(listed).size).toBe(listed.length)
    expect([...listed].sort()).toEqual(onDisk)
    expect(onDisk).toHaveLength(8)
  })

  it('keeps the recipe fixtures out of the CSV manifest table', () => {
    const csvTableRows = readme
      .split('\n')
      .filter((line) => line.startsWith('|') && /\.csv`/.test(line))

    expect(csvTableRows.every((line) => !line.includes('recipes/'))).toBe(true)
  })

  it('points at the folder that holds the fixtures', () => {
    expect(recipeSection()).toContain('`fixtures/recipes/`')
  })
})
