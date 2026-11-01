import { createRecipe } from '../../src/core/schemas/recipe'
import type {
  Recipe,
  RecipeImportSettings,
  RecipeSourceColumn,
} from '../../src/core/schemas/recipe'
import type { Operation } from '../../src/core/schemas/operations'
import {
  RECIPE_INDEX_KEY,
  recipeItemKey,
  type KeyValueStorage,
} from '../../src/core/recipes/store'

export class MemoryStorage implements KeyValueStorage {
  private readonly values = new Map<string, string>()

  get length(): number {
    return this.values.size
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  entries(): [string, string][] {
    return Array.from(this.values.entries())
  }
}

function blocked(): never {
  throw new DOMException('Blocked by this test.', 'SecurityError')
}

export class ThrowingStorage implements KeyValueStorage {
  get length(): number {
    return blocked()
  }

  key(): string | null {
    return blocked()
  }

  getItem(): string | null {
    return blocked()
  }

  setItem(): void {
    blocked()
  }

  removeItem(): void {
    blocked()
  }
}

export class QuotaStorage extends MemoryStorage {
  override setItem(): void {
    const error = new Error('The quota has been exceeded.')
    error.name = 'QuotaExceededError'
    throw error
  }
}

interface RecipeOverrides {
  id?: string
  name?: string
  importSettings?: RecipeImportSettings
  operations?: Operation[]
  sourceColumns?: RecipeSourceColumn[]
  createdAt?: string
  updatedAt?: string
}

let nextRecipeNumber = 0

export function makeRecipe(overrides: RecipeOverrides = {}): Recipe {
  nextRecipeNumber += 1
  const now = new Date(overrides.createdAt ?? '2026-11-01T09:00:00.000Z')
  const recipe = createRecipe(
    {
      name: overrides.name ?? `Sample recipe ${nextRecipeNumber}`,
      importSettings: overrides.importSettings ?? {
        delimiter: 'auto',
        encoding: 'utf-8',
        headerRecordIndex: 1,
      },
      operations: overrides.operations ?? [{ type: 'trim', scope: { kind: 'all' } }],
      sourceColumns: overrides.sourceColumns ?? [{ name: 'id', occurrence: 1 }],
    },
    {
      now: () => now,
      newId: () => overrides.id ?? `recipe-${String(nextRecipeNumber).padStart(8, '0')}`,
    },
  )
  return overrides.updatedAt === undefined ? recipe : { ...recipe, updatedAt: overrides.updatedAt }
}

export function seedRecipes(storage: MemoryStorage, recipes: readonly Recipe[]): void {
  storage.setItem(RECIPE_INDEX_KEY, JSON.stringify(recipes.map((recipe) => recipe.id)))
  for (const recipe of recipes) {
    storage.setItem(recipeItemKey(recipe.id), JSON.stringify(recipe))
  }
}

export function storedRecipes(storage: MemoryStorage): Recipe[] {
  const rawIndex = storage.getItem(RECIPE_INDEX_KEY)
  if (rawIndex === null) return []
  const ids = JSON.parse(rawIndex) as string[]
  return ids.flatMap((id) => {
    const raw = storage.getItem(recipeItemKey(id))
    return raw === null ? [] : [JSON.parse(raw) as Recipe]
  })
}
