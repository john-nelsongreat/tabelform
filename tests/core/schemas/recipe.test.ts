// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  createRecipe,
  migrateRecipe,
  parseRecipe,
  renameRecipe,
  type Recipe,
} from '../../../src/core/schemas/recipe'

const ISO = '2026-10-31T10:00:00.000Z'

function recipeInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: 'recipe-0001',
    name: 'Clean customers',
    importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    operations: [{ type: 'trim', scope: { kind: 'all' } }],
    sourceColumns: [
      { name: 'id', occurrence: 1 },
      { name: 'name', occurrence: 1 },
    ],
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  }
}

const validRecipe = (): Recipe => {
  const result = parseRecipe(recipeInput())
  if (!result.ok) throw new Error(`the base recipe should parse: ${JSON.stringify(result.errors)}`)
  return result.recipe
}

const errorCodes = (input: unknown): string[] => {
  const result = parseRecipe(input)
  return result.ok ? [] : result.errors.map((error) => error.code)
}

describe('parseRecipe', () => {
  it('accepts a complete v1 recipe and returns the parsed value', () => {
    const result = parseRecipe(recipeInput())

    expect(result).toEqual({
      ok: true,
      recipe: {
        schemaVersion: 1,
        id: 'recipe-0001',
        name: 'Clean customers',
        importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
        operations: [{ type: 'trim', scope: { kind: 'all' } }],
        sourceColumns: [
          { name: 'id', occurrence: 1 },
          { name: 'name', occurrence: 1 },
        ],
        createdAt: ISO,
        updatedAt: ISO,
      },
    })
  })

  it.each(['auto', ',', ';', '\t', '|'])('accepts the delimiter %j', (delimiter) => {
    const result = parseRecipe(
      recipeInput({
        importSettings: { delimiter, encoding: 'utf-8', headerRecordIndex: 1 },
      }),
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.recipe.importSettings.delimiter).toBe(delimiter)
  })

  it.each(['utf-8', 'windows-1252', 'iso-8859-1'])('accepts the encoding %j', (encoding) => {
    const result = parseRecipe(
      recipeInput({ importSettings: { delimiter: 'auto', encoding, headerRecordIndex: 1 } }),
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.recipe.importSettings.encoding).toBe(encoding)
  })

  it('rejects a word delimiter such as "comma"', () => {
    const result = parseRecipe(
      recipeInput({
        importSettings: { delimiter: 'comma', encoding: 'utf-8', headerRecordIndex: 1 },
      }),
    )

    expect(result.ok).toBe(false)
  })

  it('accepts header rows 1 and 20 and rejects 0, 21 and fractions', () => {
    for (const headerRecordIndex of [1, 20]) {
      expect(
        parseRecipe(
          recipeInput({
            importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex },
          }),
        ).ok,
      ).toBe(true)
    }
    for (const headerRecordIndex of [0, 21, 1.5]) {
      expect(
        parseRecipe(
          recipeInput({
            importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex },
          }),
        ).ok,
      ).toBe(false)
    }
  })

  it('accepts ids of 8 and 64 characters and rejects 7 and 65', () => {
    for (const id of ['a'.repeat(8), 'a'.repeat(64)]) {
      expect(parseRecipe(recipeInput({ id })).ok).toBe(true)
    }
    for (const id of ['a'.repeat(7), 'a'.repeat(65)]) {
      expect(parseRecipe(recipeInput({ id })).ok).toBe(false)
    }
  })

  it('rejects ids with characters outside A-Z, a-z, 0-9 and hyphen', () => {
    for (const id of ['recipe_0001', 'recipe 0001', 'récipe-0001', 'recipe.0001']) {
      expect(parseRecipe(recipeInput({ id })).ok).toBe(false)
    }
  })

  it('trims the name before measuring it', () => {
    const result = parseRecipe(recipeInput({ name: `  ${'n'.repeat(80)}  ` }))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.recipe.name).toBe('n'.repeat(80))
  })

  it('rejects an empty name, including one that is only whitespace', () => {
    for (const name of ['', '   ', '\t\n']) {
      expect(parseRecipe(recipeInput({ name })).ok).toBe(false)
    }
  })

  it('rejects a name longer than 80 characters after trimming', () => {
    expect(parseRecipe(recipeInput({ name: 'n'.repeat(81) })).ok).toBe(false)
  })

  it('requires at least one operation and at most 50', () => {
    expect(parseRecipe(recipeInput({ operations: [] })).ok).toBe(false)
    expect(
      parseRecipe(
        recipeInput({
          operations: Array.from({ length: 50 }, () => ({ type: 'removeEmptyRows' })),
        }),
      ).ok,
    ).toBe(true)
    expect(
      parseRecipe(
        recipeInput({
          operations: Array.from({ length: 51 }, () => ({ type: 'removeEmptyRows' })),
        }),
      ).ok,
    ).toBe(false)
  })

  it('rejects an operation that the operation schema rejects', () => {
    expect(parseRecipe(recipeInput({ operations: [{ type: 'trim' }] })).ok).toBe(false)
    expect(parseRecipe(recipeInput({ operations: [{ type: 'sort' }] })).ok).toBe(false)
  })

  it('accepts up to 500 source columns and rejects 501', () => {
    const ref = { name: 'id', occurrence: 1 }
    expect(
      parseRecipe(recipeInput({ sourceColumns: Array.from({ length: 500 }, () => ref) })).ok,
    ).toBe(true)
    expect(
      parseRecipe(recipeInput({ sourceColumns: Array.from({ length: 501 }, () => ref) })).ok,
    ).toBe(false)
  })

  it('accepts an empty sourceColumns list because the field is informational', () => {
    expect(parseRecipe(recipeInput({ sourceColumns: [] })).ok).toBe(true)
  })

  it('rejects invalid source column references', () => {
    expect(
      parseRecipe(recipeInput({ sourceColumns: [{ name: '', occurrence: 1 }] })).ok,
    ).toBe(false)
    expect(
      parseRecipe(recipeInput({ sourceColumns: [{ name: 'id', occurrence: 0 }] })).ok,
    ).toBe(false)
  })

  it('rejects ISO timestamps that are not valid', () => {
    for (const createdAt of ['yesterday', '2026-10-31', '2026-13-01T00:00:00.000Z']) {
      expect(parseRecipe(recipeInput({ createdAt })).ok).toBe(false)
    }
  })

  it('accepts ISO timestamps with a Z offset or a numeric offset', () => {
    expect(parseRecipe(recipeInput({ updatedAt: '2026-10-31T12:00:00+02:00' })).ok).toBe(true)
  })

  it('rejects unknown top-level fields', () => {
    const result = parseRecipe(recipeInput({ fileData: 'secret' }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toEqual([
      {
        code: 'invalid-recipe',
        path: 'fileData',
        message: 'Unknown field "fileData" is not allowed in a recipe.',
      },
    ])
  })

  it('rejects unknown fields inside importSettings and source column references', () => {
    expect(errorCodes(recipeInput({
      importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1, file: 'x' },
    }))).toEqual(['invalid-recipe'])
    expect(errorCodes(recipeInput({
      sourceColumns: [{ name: 'id', occurrence: 1, values: ['a'] }],
    }))).toEqual(['invalid-recipe'])
  })

  it('reports every schema issue with a path', () => {
    const result = parseRecipe(recipeInput({ id: 'short', name: '   ' }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((error) => error.path).sort()).toEqual(['id', 'name'])
    expect(result.errors.every((error) => error.code === 'invalid-recipe')).toBe(true)
  })

  it('uses a distinct code for a newer schema version and explains it', () => {
    const result = parseRecipe(recipeInput({ schemaVersion: 2 }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]?.code).toBe('unsupported-schema-version')
    expect(result.errors[0]?.path).toBe('schemaVersion')
    expect(result.errors[0]?.message).toContain('version 2')
    expect(result.errors[0]?.message).toContain('newer')
  })

  it('uses the unsupported-version code for any other version, even with other bad fields', () => {
    const result = parseRecipe(recipeInput({ schemaVersion: 99, name: '' }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((error) => error.code)).toEqual(['unsupported-schema-version'])
  })

  it('rejects inputs that are not objects with an invalid-recipe error', () => {
    for (const input of [null, undefined, 'recipe', 42, [] as unknown[]]) {
      const result = parseRecipe(input)
      expect(result.ok).toBe(false)
      if (result.ok) continue
      expect(result.errors[0]?.code).toBe('invalid-recipe')
    }
  })

  it('reports a missing schemaVersion as invalid-recipe', () => {
    const input = recipeInput()
    delete input.schemaVersion

    expect(errorCodes(input)).toEqual(['invalid-recipe'])
  })
})

describe('migrateRecipe', () => {
  it('accepts a version 1 recipe unchanged', () => {
    const recipe = validRecipe()

    expect(migrateRecipe(recipe)).toEqual({ ok: true, recipe })
  })

  it('rejects a version 2 recipe with the unsupported-version code', () => {
    const result = migrateRecipe(recipeInput({ schemaVersion: 2 }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]?.code).toBe('unsupported-schema-version')
  })
})

describe('createRecipe', () => {
  const fixedNow = () => new Date('2026-10-31T09:30:00.000Z')

  it('builds a deterministic v1 recipe from the injected clock and id', () => {
    const recipe = createRecipe(
      {
        name: '  Clean customers  ',
        importSettings: { delimiter: 'auto', encoding: 'windows-1252', headerRecordIndex: 3 },
        operations: [{ type: 'removeEmptyRows' }],
        sourceColumns: [{ name: 'id', occurrence: 1 }],
      },
      { now: fixedNow, newId: () => 'recipe-0001' },
    )

    expect(recipe).toEqual({
      schemaVersion: 1,
      id: 'recipe-0001',
      name: 'Clean customers',
      importSettings: { delimiter: 'auto', encoding: 'windows-1252', headerRecordIndex: 3 },
      operations: [{ type: 'removeEmptyRows' }],
      sourceColumns: [{ name: 'id', occurrence: 1 }],
      createdAt: '2026-10-31T09:30:00.000Z',
      updatedAt: '2026-10-31T09:30:00.000Z',
    })
  })

  it('rejects an input that would produce an invalid recipe', () => {
    expect(() =>
      createRecipe(
        {
          name: '   ',
          importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
          operations: [{ type: 'removeEmptyRows' }],
          sourceColumns: [],
        },
        { now: fixedNow, newId: () => 'recipe-0001' },
      ),
    ).toThrow()
  })
})

describe('renameRecipe', () => {
  it('trims the new name, updates updatedAt and keeps everything else', () => {
    const original = validRecipe()
    const renamed = renameRecipe(original, '  Cleaner customers  ', {
      now: () => new Date('2026-11-01T08:00:00.000Z'),
    })

    expect(renamed.name).toBe('Cleaner customers')
    expect(renamed.updatedAt).toBe('2026-11-01T08:00:00.000Z')
    expect(renamed.createdAt).toBe(original.createdAt)
    expect(renamed.id).toBe(original.id)
    expect(renamed.operations).toEqual(original.operations)
  })

  it('does not mutate the original recipe', () => {
    const original = validRecipe()
    const frozen = Object.freeze(original)

    expect(() =>
      renameRecipe(frozen, 'New name', { now: () => new Date('2026-11-01T08:00:00.000Z') }),
    ).not.toThrow()
    expect(original.name).toBe('Clean customers')
    expect(original.updatedAt).toBe(ISO)
  })

  it('rejects an empty name instead of writing an invalid recipe', () => {
    expect(() =>
      renameRecipe(validRecipe(), '  ', { now: () => new Date('2026-11-01T08:00:00.000Z') }),
    ).toThrow()
  })
})
