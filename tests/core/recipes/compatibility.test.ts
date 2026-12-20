// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { importCsv } from '../../../src/core/import/import-csv'
import { columnDisplayNames } from '../../../src/core/import/dataset'
import { checkCompatibility, preflightImport } from '../../../src/core/recipes/compatibility'
import type { Recipe } from '../../../src/core/schemas/recipe'
import type { ImportResult, Dataset, ImportWarning } from '../../../src/core/types'

const FIXTURES = resolve(process.cwd(), 'fixtures')
const ISO = '2026-10-31T10:00:00.000Z'

function importFixture(file: string): ImportResult {
  return importCsv(readFileSync(join(FIXTURES, file)))
}

function datasetOf(file: string): Dataset {
  const result = importFixture(file)
  if (!result.ok) throw new Error(`fixture ${file} should import: ${JSON.stringify(result.errors)}`)
  return result.dataset
}

function warningsOf(file: string): ImportWarning[] {
  const result = importFixture(file)
  if (!result.ok) throw new Error(`fixture ${file} should import: ${JSON.stringify(result.errors)}`)
  return result.warnings
}

function makeRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return {
    schemaVersion: 1,
    id: 'recipe-0001',
    name: 'Compatibility recipe',
    importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    operations: [{ type: 'trim', scope: { kind: 'columns', columns: [{ name: 'id', occurrence: 1 }] } }],
    sourceColumns: [{ name: 'id', occurrence: 1 }],
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  }
}

function deepFreeze<T>(value: T, seen = new Set<unknown>()): T {
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const item of Object.values(value)) deepFreeze(item, seen)
  return Object.freeze(value)
}

const emptyInfo = {
  extraColumns: [],
  reordered: false,
  absentUnreferencedSourceColumns: [],
}

describe('checkCompatibility', () => {
  it('reports a recipe whose columns all exist as compatible and quiet', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: {
            kind: 'columns',
            columns: [
              { name: 'name', occurrence: 1 },
              { name: 'city', occurrence: 1 },
            ],
          },
        },
        { type: 'removeEmptyRows' },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, datasetOf('customers-clean.csv'), [])

    expect(result).toEqual({
      status: 'compatible',
      blocking: [],
      warnings: [],
      info: emptyInfo,
    })
  })

  it('blocks a missing column once per distinct reference with every step index', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'city', occurrence: 1 }] },
        },
        {
          type: 'handleMissingValues',
          action: {
            kind: 'fill',
            columns: [
              { name: 'city', occurrence: 1 },
              { name: 'name', occurrence: 1 },
            ],
            value: 'unknown',
          },
        },
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'city', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(
      recipe,
      datasetOf('customers-messy-missing-column.csv'),
      [],
    )

    expect(result.status).toBe('blocked')
    expect(result.blocking).toEqual([
      {
        code: 'missing-column',
        column: { name: 'city', occurrence: 1 },
        stepIndexes: [0, 1, 2],
        message:
          'Column "city" (occurrence 1) is missing from the new file (used in steps 1, 2, 3).',
      },
    ])
    expect(result.info).toEqual(emptyInfo)
  })

  it('blocks when a referenced column was renamed and lists the new column as extra', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(
      recipe,
      datasetOf('customers-messy-renamed-column.csv'),
      [],
    )

    expect(result.status).toBe('blocked')
    expect(result.blocking).toEqual([
      {
        code: 'missing-column',
        column: { name: 'name', occurrence: 1 },
        stepIndexes: [0],
        message: 'Column "name" (occurrence 1) is missing from the new file (used in step 1).',
      },
    ])
    expect(columnDisplayNames(result.info.extraColumns)).toEqual(['full_name'])
    expect(result.info.reordered).toBe(false)
    expect(result.info.absentUnreferencedSourceColumns).toEqual([])
  })

  it('lists extra target columns as harmless info', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'email', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(
      recipe,
      datasetOf('customers-messy-extra-column.csv'),
      [],
    )

    expect(result.status).toBe('compatible')
    expect(result.blocking).toEqual([])
    expect(columnDisplayNames(result.info.extraColumns)).toEqual(['city', 'notes'])
    expect(result.info.reordered).toBe(false)
    expect(result.info.absentUnreferencedSourceColumns).toEqual([])
  })

  it('detects reordered columns without blocking', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'item', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'warehouse', occurrence: 1 },
        { name: 'price', occurrence: 1 },
        { name: 'qty', occurrence: 1 },
        { name: 'item', occurrence: 1 },
        { name: 'sku', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, datasetOf('inventory-messy.csv'), [])

    expect(result.status).toBe('compatible')
    expect(result.info.reordered).toBe(true)
    expect(result.info.extraColumns).toEqual([])
    expect(result.info.absentUnreferencedSourceColumns).toEqual([])
  })

  it('lists absent source columns that no step references', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'id', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'legacy', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, datasetOf('customers-clean.csv'), [])

    expect(result.status).toBe('compatible')
    expect(columnDisplayNames(result.info.extraColumns)).toEqual(['name', 'email', 'city'])
    expect(result.info.absentUnreferencedSourceColumns).toEqual([
      { name: 'legacy', occurrence: 1 },
    ])
    expect(result.info.reordered).toBe(false)
  })

  it('warns once when a referenced column is entirely empty', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'notes', occurrence: 1 }] },
        },
        {
          type: 'handleMissingValues',
          action: {
            kind: 'dropRows',
            columns: [{ name: 'notes', occurrence: 1 }],
            match: 'any',
          },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'notes', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, datasetOf('all-empty-column.csv'), [])

    expect(result.status).toBe('compatible')
    expect(result.warnings).toEqual([
      {
        code: 'column-all-empty',
        column: { name: 'notes', occurrence: 1 },
        stepIndexes: [0, 1],
        message:
          'Column "notes" (occurrence 1) is entirely empty in the new file (used in steps 1, 2).',
      },
    ])
  })

  it('does not warn about an empty column when the target has no data rows', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, datasetOf('headers-only.csv'), [])

    expect(result.status).toBe('compatible')
    expect(result.warnings).toEqual([])
  })

  it('does not treat an all-columns scope as an explicit column reference', () => {
    const recipe = makeRecipe({
      operations: [{ type: 'trim', scope: { kind: 'all' } }, { type: 'removeEmptyRows' }],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'notes', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, datasetOf('all-empty-column.csv'), [])

    expect(result.status).toBe('compatible')
    expect(result.warnings).toEqual([])
  })

  it('warns when an all-columns step meets a file with a different named-column count', () => {
    const recipe = makeRecipe({
      operations: [{ type: 'trim', scope: { kind: 'all' } }],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(
      recipe,
      datasetOf('customers-messy-extra-column.csv'),
      [],
    )

    expect(result.status).toBe('compatible')
    expect(result.blocking).toEqual([])
    expect(result.warnings).toEqual([
      {
        code: 'all-columns-scope-column-count-changed',
        sourceColumnCount: 4,
        targetColumnCount: 5,
        stepIndexes: [0],
        message:
          'This recipe applies a step to all columns and was saved with 4 named columns; ' +
          'the new file has 5.',
      },
    ])
  })

  it('warns for all-columns duplicate keys and lists every all-columns step', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'removeDuplicates',
          keys: { kind: 'all' },
          keep: 'first',
          caseSensitive: false,
          compareAfterTrim: true,
        },
        { type: 'removeEmptyRows' },
        { type: 'trim', scope: { kind: 'all' } },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(
      recipe,
      datasetOf('customers-messy-extra-column.csv'),
      [],
    )

    expect(result.warnings).toEqual([
      {
        code: 'all-columns-scope-column-count-changed',
        sourceColumnCount: 4,
        targetColumnCount: 5,
        stepIndexes: [0, 2],
        message:
          'This recipe applies a step to all columns and was saved with 4 named columns; ' +
          'the new file has 5.',
      },
    ])
  })

  it('does not warn about an all-columns scope when the named-column counts match', () => {
    const recipe = makeRecipe({
      operations: [{ type: 'trim', scope: { kind: 'all' } }],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, datasetOf('customers-clean.csv'), [])

    expect(result.warnings).toEqual([])
  })

  it('does not warn about a changed column count without an all-columns step', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'city', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(
      recipe,
      datasetOf('customers-messy-extra-column.csv'),
      [],
    )

    expect(result.status).toBe('compatible')
    expect(result.warnings).toEqual([])
  })

  it('does not warn about an all-columns scope when no source columns were recorded', () => {
    const recipe = makeRecipe({
      operations: [{ type: 'trim', scope: { kind: 'all' } }],
      sourceColumns: [],
    })

    const result = checkCompatibility(
      recipe,
      datasetOf('customers-messy-extra-column.csv'),
      [],
    )

    expect(result.status).toBe('compatible')
    expect(result.warnings).toEqual([])
  })

  it('orders the all-columns warning after column-all-empty and before occurrence changes', () => {
    const emptyRecipe = makeRecipe({
      operations: [
        { type: 'trim', scope: { kind: 'all' } },
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'notes', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'notes', occurrence: 1 },
      ],
    })

    const emptyResult = checkCompatibility(emptyRecipe, datasetOf('all-empty-column.csv'), [])

    expect(emptyResult.warnings.map((warning) => warning.code)).toEqual([
      'column-all-empty',
      'all-columns-scope-column-count-changed',
    ])

    const imported = importFixture('duplicate-header-target.csv')
    if (!imported.ok) throw new Error('duplicate-header-target.csv should import')
    const duplicateRecipe = makeRecipe({
      operations: [
        { type: 'trim', scope: { kind: 'all' } },
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'Name', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'Name', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const duplicateResult = checkCompatibility(
      duplicateRecipe,
      imported.dataset,
      imported.warnings,
    )

    expect(duplicateResult.warnings.map((warning) => warning.code)).toEqual([
      'duplicate-header',
      'all-columns-scope-column-count-changed',
      'duplicate-header-occurrences-changed',
    ])
  })

  it('is deterministic and does not mutate inputs when warning about an all-columns scope', () => {
    const recipe = makeRecipe({
      operations: [{ type: 'trim', scope: { kind: 'all' } }],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })
    const imported = importFixture('customers-messy-extra-column.csv')
    if (!imported.ok) throw new Error('customers-messy-extra-column.csv should import')
    deepFreeze(recipe)
    deepFreeze(imported.dataset)
    deepFreeze(imported.warnings)

    const first = checkCompatibility(recipe, imported.dataset, imported.warnings)
    const second = checkCompatibility(recipe, imported.dataset, imported.warnings)

    expect(first.warnings).toHaveLength(1)
    expect(second).toEqual(first)
    expect(structuredClone(first)).toEqual(first)
  })

  it('forwards import warnings, then warns about a changed duplicate-header occurrence count', () => {
    const imported = importFixture('duplicate-header-target.csv')
    if (!imported.ok) throw new Error('duplicate-header-target.csv should import')
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'Name', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'Name', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, imported.dataset, imported.warnings)

    expect(result.status).toBe('compatible')
    expect(result.blocking).toEqual([])
    expect(result.warnings).toEqual([
      imported.warnings[0],
      {
        code: 'duplicate-header-occurrences-changed',
        name: 'Name',
        sourceOccurrences: 1,
        targetOccurrences: 2,
        message: 'Column "Name" had 1 occurrence when this recipe was saved; the new file has 2.',
      },
    ])
    expect(columnDisplayNames(result.info.extraColumns)).toEqual(['Name (2)'])
  })

  it('does not warn about occurrence counts for a name no step references', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'id', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'Name', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(
      recipe,
      datasetOf('duplicate-headers.csv'),
      warningsOf('duplicate-headers.csv'),
    )

    expect(result.status).toBe('compatible')
    expect(result.warnings.map((warning) => warning.code)).toEqual(['duplicate-header'])
  })

  it('forwards import warnings unchanged and keeps their order', () => {
    const imported = importFixture('ragged.csv')
    if (!imported.ok) throw new Error('ragged.csv should import')
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'id', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, imported.dataset, imported.warnings)

    expect(result.status).toBe('compatible')
    expect(result.warnings).toEqual(imported.warnings)
    expect(result.warnings.map((warning) => warning.code)).toEqual([
      'short-row-padded',
      'extra-columns-added',
    ])
    expect(columnDisplayNames(result.info.extraColumns)).toEqual(['Extra 1'])
  })

  it('orders missing-column blockers by first step and then name', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: {
            kind: 'columns',
            columns: [
              { name: 'zeta', occurrence: 1 },
              { name: 'beta', occurrence: 1 },
            ],
          },
        },
        {
          type: 'trim',
          scope: {
            kind: 'columns',
            columns: [
              { name: 'alpha', occurrence: 1 },
              { name: 'zeta', occurrence: 1 },
            ],
          },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'alpha', occurrence: 1 },
        { name: 'beta', occurrence: 1 },
        { name: 'zeta', occurrence: 1 },
      ],
    })

    const result = checkCompatibility(recipe, datasetOf('customers-clean.csv'), [])

    expect(result.blocking.map((issue) => issue.code === 'missing-column' && issue.column.name)).toEqual([
      'beta',
      'zeta',
      'alpha',
    ])
    expect(
      result.blocking.map((issue) => issue.code === 'missing-column' && issue.stepIndexes),
    ).toEqual([[0], [0, 1], [1]])
  })

  it('is deterministic and does not mutate its inputs', () => {
    const imported = importFixture('duplicate-header-target.csv')
    if (!imported.ok) throw new Error('duplicate-header-target.csv should import')
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'Name', occurrence: 1 }] },
        },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'Name', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })
    deepFreeze(recipe)
    deepFreeze(imported.dataset)
    deepFreeze(imported.warnings)

    const first = checkCompatibility(recipe, imported.dataset, imported.warnings)
    const second = checkCompatibility(recipe, imported.dataset, imported.warnings)

    expect(second).toEqual(first)
    expect(structuredClone(first)).toEqual(first)
    expect(JSON.parse(JSON.stringify(first))).toEqual(first)
  })
})

describe('preflightImport', () => {
  it('blocks with import-failed when the new file could not be imported', () => {
    const recipe = makeRecipe()
    const imported = importFixture('malformed-unterminated-quote.csv')
    expect(imported.ok).toBe(false)

    const result = preflightImport(recipe, imported)

    expect(result).toEqual({
      status: 'blocked',
      blocking: [
        {
          code: 'import-failed',
          message: 'The new file could not be imported, so this recipe cannot be replayed.',
        },
      ],
      warnings: [],
      info: emptyInfo,
    })
  })

  it('runs the compatibility check when the import succeeded', () => {
    const recipe = makeRecipe({
      operations: [
        {
          type: 'trim',
          scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] },
        },
      ],
    })
    const imported = importFixture('customers-clean.csv')

    const result = preflightImport(recipe, imported)

    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    expect(result).toEqual(checkCompatibility(recipe, imported.dataset, imported.warnings))
  })
})


describe('B8.1 advanced operation recipe compatibility', () => {
  it('preflights filter, sort and conditional transformation column references', () => {
    const recipe = makeRecipe({
      operations: [
        { type: 'filterRows', conditions: [{ column: { name: 'missing-filter', occurrence: 1 }, condition: { kind: 'equals', value: 'x' } }], match: 'all', keepMatches: true },
        { type: 'sortRows', keys: [{ column: { name: 'missing-sort', occurrence: 1 }, direction: 'ascending' }] },
        { type: 'conditionalTransform', column: { name: 'missing-transform', occurrence: 1 }, condition: { kind: 'is-blank' }, action: { kind: 'set-value', value: 'x' } },
      ],
    })
    const result = checkCompatibility(recipe, datasetOf('customers-clean.csv'), [])
    expect(result.status).toBe('blocked')
    expect(result.blocking.filter((item) => item.code === 'missing-column').map((item) => [item.column.name, item.stepIndexes])).toEqual([
      ['missing-filter', [0]],
      ['missing-sort', [1]],
      ['missing-transform', [2]],
    ])
  })
})

describe('B8.2 calculated expression recipe preflight', () => {
  it('blocks missing source columns referenced by a calculated expression', () => {
    const recipe = makeRecipe({
      operations: [{
        type: 'addCalculatedColumn',
        name: 'Computed',
        expression: 'NUMBER(COL("missing amount")) * 2',
      }],
    })
    const result = checkCompatibility(recipe, datasetOf('customers-clean.csv'), [])
    expect(result.blocking.filter((item) => item.code === 'missing-column')).toMatchObject([
      { column: { name: 'missing amount', occurrence: 1 }, stepIndexes: [0] },
    ])
  })

  it('does not mistake a prior calculated column for a missing source column', () => {
    const recipe = makeRecipe({
      operations: [
        { type: 'addCalculatedColumn', name: 'ID Copy', expression: 'TEXT(COL("id"))' },
        { type: 'addCalculatedColumn', name: 'ID Label', expression: 'CONCAT(COL("ID Copy"), "!")' },
      ],
    })
    expect(checkCompatibility(recipe, datasetOf('customers-clean.csv'), []).status).toBe('compatible')
  })

  it('blocks malformed calculated expressions during recipe preflight', () => {
    const recipe = makeRecipe({
      operations: [{ type: 'addCalculatedColumn', name: 'Computed', expression: 'NUMBER(COL("id")' }],
    })
    expect(checkCompatibility(recipe, datasetOf('customers-clean.csv'), []).blocking).toMatchObject([
      { code: 'invalid-expression', stepIndex: 0 },
    ])
  })

  it('blocks duplicate calculated output names during recipe preflight', () => {
    const recipe = makeRecipe({
      operations: [
        { type: 'addCalculatedColumn', name: 'id', expression: 'TEXT(COL("name"))' },
        { type: 'addCalculatedColumn', name: 'ID', expression: 'TEXT(COL("name"))' },
      ],
    })
    expect(checkCompatibility(recipe, datasetOf('customers-clean.csv'), []).blocking).toMatchObject([
      { code: 'duplicate-column-name', stepIndex: 0 },
      { code: 'duplicate-column-name', stepIndex: 1 },
    ])
  })
})