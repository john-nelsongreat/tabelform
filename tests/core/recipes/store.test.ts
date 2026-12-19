// @vitest-environment node
import { describe, expect, it } from 'vitest'

import type { Recipe } from '../../../src/core/schemas/recipe'
import {
  MAX_RECIPE_BYTES,
  MAX_RECIPES,
  RECIPE_INDEX_KEY,
  createRecipeStore,
  recipeItemKey,
  type KeyValueStorage,
} from '../../../src/core/recipes/store'

const ISO = '2026-10-31T10:00:00.000Z'
const NOW = '2026-11-02T10:00:00.000Z'

function makeRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return {
    schemaVersion: 1,
    id: 'recipe-0001',
    name: 'Clean customers',
    importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    operations: [{ type: 'trim', scope: { kind: 'all' } }],
    sourceColumns: [],
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  }
}

class MemoryStorage implements KeyValueStorage {
  private readonly data = new Map<string, string>()

  readonly setItemOrder: string[] = []

  failMethod: string | null = null
  failKey: string | null = null
  failError: unknown = null

  private shouldFail(method: string, key?: string): boolean {
    if (this.failMethod !== method) return false
    return this.failKey === null || this.failKey === key
  }

  getItem(key: string): string | null {
    if (this.shouldFail('getItem', key)) throw this.failError
    return this.data.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    if (this.shouldFail('setItem', key)) throw this.failError
    this.setItemOrder.push(key)
    this.data.set(key, value)
  }

  removeItem(key: string): void {
    if (this.shouldFail('removeItem', key)) throw this.failError
    this.data.delete(key)
  }

  key(index: number): string | null {
    if (this.shouldFail('key')) throw this.failError
    return [...this.data.keys()][index] ?? null
  }

  get length(): number {
    if (this.shouldFail('length')) throw this.failError
    return this.data.size
  }

  seed(key: string, value: string): void {
    this.data.set(key, value)
  }

  raw(key: string): string | null {
    return this.data.get(key) ?? null
  }

  fail(method: string, error: unknown, key?: string): void {
    this.failMethod = method
    this.failKey = key ?? null
    this.failError = error
  }

  recover(): void {
    this.failMethod = null
    this.failKey = null
    this.failError = null
  }
}

const quotaError = (): Error =>
  Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' })

const securityError = (): Error =>
  Object.assign(new Error('Access is denied for this document.'), { name: 'SecurityError' })

const newStore = (storage: MemoryStorage) =>
  createRecipeStore(storage, { now: () => new Date(NOW) })

function deepFreeze<T>(value: T, seen = new Set<unknown>()): T {
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const item of Object.values(value)) deepFreeze(item, seen)
  return Object.freeze(value)
}

describe('recipe store basics', () => {
  it('saves a recipe and lists it back', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    const recipe = makeRecipe()

    expect(store.save(recipe)).toEqual({ ok: true, recipe })
    expect(store.list()).toEqual({ ok: true, recipes: [recipe], problems: [] })
    expect(store.get(recipe.id)).toEqual({ ok: true, recipe })
    expect(storage.raw(RECIPE_INDEX_KEY)).toBe(JSON.stringify([recipe.id]))
    expect(storage.raw(recipeItemKey(recipe.id))).toBe(JSON.stringify(recipe))
  })

  it('returns null for a missing recipe', () => {
    const store = newStore(new MemoryStorage())

    expect(store.get('recipe-9999')).toEqual({ ok: true, recipe: null })
  })

  it('writes the item before the index', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    const recipe = makeRecipe()

    store.save(recipe)

    expect(storage.setItemOrder).toEqual([recipeItemKey(recipe.id), RECIPE_INDEX_KEY])
  })

  it('updates an existing recipe in place without adding a second entry', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())
    const updated = makeRecipe({ name: 'Cleaner customers', updatedAt: '2026-11-01T00:00:00.000Z' })

    expect(store.save(updated)).toEqual({ ok: true, recipe: updated })
    expect(store.list()).toEqual({ ok: true, recipes: [updated], problems: [] })
  })

  it('trims names on save and stores the canonical recipe', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)

    const result = store.save(makeRecipe({ name: '  Padded name  ' }))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.recipe.name).toBe('Padded name')
    const list = store.list()
    expect(list.ok).toBe(true)
    if (!list.ok) return
    expect(list.recipes[0]?.name).toBe('Padded name')
  })

  it('does not mutate the recipe that is passed in', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    const recipe = makeRecipe()
    deepFreeze(recipe)

    expect(() => store.save(recipe)).not.toThrow()
  })

  it('returns structured-clone-safe results', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())
    const list = store.list()

    expect(structuredClone(list)).toEqual(list)
    expect(JSON.parse(JSON.stringify(list))).toEqual(list)
  })

  it('serializes no imported cell values with a recipe', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    const recipe = makeRecipe({
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
      ],
    })
    store.save(recipe)

    const raw = storage.raw(recipeItemKey(recipe.id)) ?? ''

    for (const marker of ['Ada Lovelace', 'ada@example.com', 'London', 'customers-clean.csv']) {
      expect(raw).not.toContain(marker)
    }
    expect(raw).not.toContain('"rows"')
  })

  it('removes a recipe and is idempotent', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())

    expect(store.remove('recipe-0001')).toEqual({ ok: true, removed: true })
    expect(store.list()).toEqual({ ok: true, recipes: [], problems: [] })
    expect(store.remove('recipe-0001')).toEqual({ ok: true, removed: false })
  })
})

describe('recipe name uniqueness', () => {
  it('rejects a duplicate name case-insensitively and never suffixes it', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe({ id: 'recipe-0001', name: 'Clean customers' }))

    const result = store.save(
      makeRecipe({ id: 'recipe-0002', name: '  clean CUSTOMERS  ' }),
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('duplicate-name')
    expect(result.error.message).toContain('clean CUSTOMERS')
    expect(storage.raw(recipeItemKey('recipe-0002'))).toBeNull()
    expect(store.list().ok).toBe(true)
  })

  it('allows saving a recipe with its own existing name', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())

    expect(store.save(makeRecipe({ updatedAt: '2026-11-01T00:00:00.000Z' })).ok).toBe(true)
  })

  it('renames a recipe, updates updatedAt and persists the change', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())

    const result = store.rename('recipe-0001', '  Cleaner customers  ')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.recipe.name).toBe('Cleaner customers')
    expect(result.recipe.updatedAt).toBe(NOW)
    expect(store.get('recipe-0001')).toEqual({ ok: true, recipe: result.recipe })
  })

  it('rejects a rename to a name another recipe already uses', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe({ id: 'recipe-0001', name: 'First' }))
    store.save(makeRecipe({ id: 'recipe-0002', name: 'Second' }))

    const result = store.rename('recipe-0002', 'FIRST')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('duplicate-name')
    expect(store.get('recipe-0002')).toMatchObject({ ok: true, recipe: { name: 'Second' } })
  })

  it('rejects an empty rename without throwing', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())

    const result = store.rename('recipe-0001', '   ')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('invalid-name')
  })

  it('reports a rename of an unknown recipe', () => {
    const store = newStore(new MemoryStorage())

    expect(store.rename('recipe-9999', 'Name')).toEqual({
      ok: false,
      error: { code: 'not-found', message: 'Recipe "recipe-9999" was not found.' },
    })
  })
})

describe('recipe store limits', () => {
  it(`refuses more than ${MAX_RECIPES} recipes`, () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)

    for (let index = 1; index <= MAX_RECIPES; index += 1) {
      const id = `recipe-${String(index).padStart(4, '0')}`
      const saved = store.save(makeRecipe({ id, name: `Recipe ${index}` }))
      expect(saved.ok).toBe(true)
    }

    const result = store.save(makeRecipe({ id: 'recipe-0051', name: 'Recipe 51' }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('too-many-recipes')
    expect(storage.raw(recipeItemKey('recipe-0051'))).toBeNull()
    const list = store.list()
    expect(list.ok).toBe(true)
    if (!list.ok) return
    expect(list.recipes).toHaveLength(MAX_RECIPES)
  })

  it('refuses a recipe whose serialized form exceeds 100 KiB', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    const recipe = makeRecipe({
      sourceColumns: Array.from({ length: 500 }, () => ({
        name: 'x'.repeat(300),
        occurrence: 1,
      })),
    })
    expect(JSON.stringify(recipe).length).toBeGreaterThan(MAX_RECIPE_BYTES)

    const result = store.save(recipe)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('recipe-too-large')
    expect(storage.raw(recipeItemKey(recipe.id))).toBeNull()
  })
})

describe('recipe store corruption handling', () => {
  it('isolates an invalid item, reports it and never deletes it', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())
    storage.seed(recipeItemKey('broken-0001'), '{not json')
    storage.seed(
      RECIPE_INDEX_KEY,
      JSON.stringify(['recipe-0001', 'broken-0001']),
    )

    const result = store.list()

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.recipes.map((recipe) => recipe.id)).toEqual(['recipe-0001'])
    expect(result.problems).toEqual([
      {
        id: 'broken-0001',
        code: 'invalid-item',
        message: 'Stored recipe "broken-0001" is unreadable or invalid.',
      },
    ])
    expect(storage.raw(recipeItemKey('broken-0001'))).toBe('{not json')
  })

  it('reports an item that is missing from storage', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    storage.seed(RECIPE_INDEX_KEY, JSON.stringify(['ghost-0001']))

    expect(store.list()).toEqual({
      ok: true,
      recipes: [],
      problems: [
        {
          id: 'ghost-0001',
          code: 'missing-item',
          message: 'Recipe "ghost-0001" is listed in the index but its data is missing.',
        },
      ],
    })
  })

  it('rebuilds a corrupt index by scanning item keys and reports it', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    const first = makeRecipe({ id: 'recipe-0001', name: 'First' })
    const second = makeRecipe({ id: 'recipe-0002', name: 'Second' })
    storage.seed(recipeItemKey(second.id), JSON.stringify(second))
    storage.seed(recipeItemKey(first.id), JSON.stringify(first))
    storage.seed(RECIPE_INDEX_KEY, 'not an index')

    const result = store.list()

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.recipes.map((recipe) => recipe.id)).toEqual(['recipe-0001', 'recipe-0002'])
    expect(result.problems).toEqual([
      {
        id: null,
        code: 'index-rebuilt',
        message: 'The recipe index was missing or unreadable and was rebuilt from stored recipes.',
      },
    ])
    expect(storage.raw(RECIPE_INDEX_KEY)).toBe(
      JSON.stringify(['recipe-0001', 'recipe-0002']),
    )
    expect(store.list()).toEqual({
      ok: true,
      recipes: [first, second],
      problems: [],
    })
  })

  it('rebuilds a missing index when item keys exist', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    const recipe = makeRecipe()
    storage.seed(recipeItemKey(recipe.id), JSON.stringify(recipe))

    const result = store.list()

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.recipes).toEqual([recipe])
    expect(result.problems.map((problem) => problem.code)).toEqual(['index-rebuilt'])
    expect(storage.raw(RECIPE_INDEX_KEY)).toBe(JSON.stringify([recipe.id]))
    expect(store.list()).toEqual({ ok: true, recipes: [recipe], problems: [] })
  })

  it('treats a missing index on an empty store as normal', () => {
    expect(newStore(new MemoryStorage()).list()).toEqual({ ok: true, recipes: [], problems: [] })
  })

  it('discards a problem item only when asked, removing it from storage', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    storage.seed(recipeItemKey('broken-0001'), '{not json')
    storage.seed(RECIPE_INDEX_KEY, JSON.stringify(['broken-0001']))

    expect(store.discardProblem('broken-0001')).toEqual({ ok: true, discarded: true })
    expect(storage.raw(recipeItemKey('broken-0001'))).toBeNull()
    expect(store.list()).toEqual({ ok: true, recipes: [], problems: [] })
    expect(store.discardProblem('broken-0001')).toEqual({ ok: true, discarded: false })
  })

  it('reports an invalid item from get instead of returning it', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    storage.seed(recipeItemKey('broken-0001'), '{not json')

    const result = store.get('broken-0001')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('invalid-recipe')
  })
})

describe('recipe store failure handling', () => {
  it('returns a typed storage-unavailable error when reads are denied', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    storage.fail('getItem', securityError(), RECIPE_INDEX_KEY)

    expect(() => store.list()).not.toThrow()
    expect(store.list()).toEqual({
      ok: false,
      error: {
        code: 'storage-unavailable',
        message: 'Recipe storage is unavailable in this browser session.',
      },
    })
  })

  it('returns quota-exceeded when the item write is refused', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    storage.fail('setItem', quotaError(), recipeItemKey('recipe-0001'))

    const result = store.save(makeRecipe())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('quota-exceeded')
    expect(storage.raw(RECIPE_INDEX_KEY)).toBeNull()
  })

  it('returns storage-unavailable for a SecurityError on write', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    storage.fail('setItem', securityError(), recipeItemKey('recipe-0001'))

    const result = store.save(makeRecipe())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('storage-unavailable')
  })

  it('rolls back a new item when the index write fails', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    storage.fail('setItem', quotaError(), RECIPE_INDEX_KEY)

    const result = store.save(makeRecipe())

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('quota-exceeded')
    expect(storage.raw(recipeItemKey('recipe-0001'))).toBeNull()
    expect(storage.raw(RECIPE_INDEX_KEY)).toBeNull()
  })

  it('restores the previous item when an update cannot write the index', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())
    const previousItem = storage.raw(recipeItemKey('recipe-0001'))
    const previousIndex = storage.raw(RECIPE_INDEX_KEY)
    storage.fail('setItem', quotaError(), RECIPE_INDEX_KEY)

    const result = store.save(makeRecipe({ name: 'Changed' }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('quota-exceeded')
    expect(storage.raw(recipeItemKey('recipe-0001'))).toBe(previousItem)
    expect(storage.raw(RECIPE_INDEX_KEY)).toBe(previousIndex)
  })

  it('returns a typed error and keeps the stored recipe when rename fails', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())
    const previousItem = storage.raw(recipeItemKey('recipe-0001'))
    storage.fail('setItem', quotaError(), recipeItemKey('recipe-0001'))

    const result = store.rename('recipe-0001', 'New name')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('quota-exceeded')
    expect(storage.raw(recipeItemKey('recipe-0001'))).toBe(previousItem)
  })

  it('returns a typed error when removing is refused', () => {
    const storage = new MemoryStorage()
    const store = newStore(storage)
    store.save(makeRecipe())
    storage.fail('removeItem', securityError(), recipeItemKey('recipe-0001'))

    const result = store.remove('recipe-0001')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('storage-unavailable')
    expect(storage.raw(recipeItemKey('recipe-0001'))).not.toBeNull()
  })
})
