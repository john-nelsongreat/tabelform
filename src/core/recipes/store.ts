import { recipeNameSchema, recipeSchema, renameRecipe } from '../schemas/recipe.ts'
import type { Recipe } from '../schemas/recipe.ts'

export const RECIPE_INDEX_KEY = 'cleansheet:recipes:v1:index'
export const RECIPE_ITEM_KEY_PREFIX = 'cleansheet:recipes:v1:item:'
export const MAX_RECIPES = 50
export const MAX_RECIPE_BYTES = 100 * 1024

export interface KeyValueStorage {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export type RecipeStoreErrorCode =
  | 'storage-unavailable'
  | 'quota-exceeded'
  | 'too-many-recipes'
  | 'recipe-too-large'
  | 'duplicate-name'
  | 'not-found'
  | 'invalid-recipe'
  | 'invalid-name'

export interface RecipeStoreError {
  code: RecipeStoreErrorCode
  message: string
}

export type RecipeStoreResult<T> =
  | ({ ok: true } & T)
  | { ok: false; error: RecipeStoreError }

export type RecipeStoreProblemCode =
  | 'index-rebuilt'
  | 'invalid-item'
  | 'missing-item'
  | 'duplicate-index-entry'

export interface RecipeStoreProblem {
  id: string | null
  code: RecipeStoreProblemCode
  message: string
}

export interface RecipeListData {
  recipes: Recipe[]
  problems: RecipeStoreProblem[]
}

export interface RecipeStore {
  list(): RecipeStoreResult<RecipeListData>
  get(id: string): RecipeStoreResult<{ recipe: Recipe | null }>
  save(recipe: Recipe): RecipeStoreResult<{ recipe: Recipe }>
  rename(id: string, name: string): RecipeStoreResult<{ recipe: Recipe }>
  remove(id: string): RecipeStoreResult<{ removed: boolean }>
  discardProblem(id: string): RecipeStoreResult<{ discarded: boolean }>
}

export interface RecipeStoreOptions {
  now?: () => Date
}

export function recipeItemKey(id: string): string {
  return `${RECIPE_ITEM_KEY_PREFIX}${id}`
}

function itemIdFromKey(key: string): string | null {
  return key.startsWith(RECIPE_ITEM_KEY_PREFIX)
    ? key.slice(RECIPE_ITEM_KEY_PREFIX.length)
    : null
}

function isQuotaExceeded(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true
  }
  const code = (error as { code?: unknown }).code
  return code === 22 || code === 1014
}

function storageFailure(error: unknown): { ok: false; error: RecipeStoreError } {
  if (isQuotaExceeded(error)) {
    return {
      ok: false,
      error: {
        code: 'quota-exceeded',
        message: 'Browser storage is full. Delete a recipe and try again.',
      },
    }
  }
  return {
    ok: false,
    error: {
      code: 'storage-unavailable',
      message: 'Recipe storage is unavailable in this browser session.',
    },
  }
}

function failure(code: RecipeStoreErrorCode, message: string): { ok: false; error: RecipeStoreError } {
  return { ok: false, error: { code, message } }
}

interface LoadedIndex {
  ids: string[]
  problems: RecipeStoreProblem[]
}

function dedupeIds(ids: readonly string[]): { ids: string[]; duplicates: string[] } {
  const seen = new Set<string>()
  const unique: string[] = []
  const duplicates: string[] = []
  for (const id of ids) {
    if (seen.has(id)) {
      if (!duplicates.includes(id)) duplicates.push(id)
      continue
    }
    seen.add(id)
    unique.push(id)
  }
  return { ids: unique, duplicates }
}

function readIndex(storage: KeyValueStorage): LoadedIndex {
  const raw = storage.getItem(RECIPE_INDEX_KEY)

  if (raw !== null) {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = undefined
    }

    if (Array.isArray(parsed) && parsed.every((id) => typeof id === 'string')) {
      const { ids, duplicates } = dedupeIds(parsed as string[])
      return {
        ids,
        problems: duplicates.map((id) => ({
          id,
          code: 'duplicate-index-entry' as const,
          message: `Recipe "${id}" appears more than once in the recipe index.`,
        })),
      }
    }
  }

  const scanned: string[] = []
  const length = storage.length
  for (let index = 0; index < length; index += 1) {
    const key = storage.key(index)
    if (key === null) continue
    const id = itemIdFromKey(key)
    if (id !== null) scanned.push(id)
  }
  scanned.sort()
  const ids = dedupeIds(scanned).ids
  const shouldReport = raw !== null || ids.length > 0

  if (shouldReport) {
    try {
      storage.setItem(RECIPE_INDEX_KEY, JSON.stringify(ids))
    } catch {
      // A read must still return the recipes it found; the next write retries the repair.
    }
  }

  return {
    ids,
    problems: shouldReport
      ? [
          {
            id: null,
            code: 'index-rebuilt',
            message:
              'The recipe index was missing or unreadable and was rebuilt from stored recipes.',
          },
        ]
      : [],
  }
}

type ItemRead =
  | { kind: 'missing' }
  | { kind: 'invalid' }
  | { kind: 'recipe'; recipe: Recipe }

function readItem(storage: KeyValueStorage, id: string): ItemRead {
  const raw = storage.getItem(recipeItemKey(id))
  if (raw === null) return { kind: 'missing' }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { kind: 'invalid' }
  }

  const result = recipeSchema.safeParse(parsed)
  if (!result.success || result.data.id !== id) return { kind: 'invalid' }
  return { kind: 'recipe', recipe: result.data }
}

function duplicateNameFailure(name: string): { ok: false; error: RecipeStoreError } {
  return failure(
    'duplicate-name',
    `A recipe named "${name}" already exists. Choose another name.`,
  )
}

export function createRecipeStore(
  storage: KeyValueStorage,
  options: RecipeStoreOptions = {},
): RecipeStore {
  const now = options.now ?? (() => new Date())

  function writeItemAndIndex(
    recipe: Recipe,
    serialized: string,
    nextIds: readonly string[],
  ): RecipeStoreResult<{ recipe: Recipe }> {
    const itemKey = recipeItemKey(recipe.id)
    const previous = storage.getItem(itemKey)
    storage.setItem(itemKey, serialized)

    try {
      storage.setItem(RECIPE_INDEX_KEY, JSON.stringify(nextIds))
    } catch (error) {
      try {
        if (previous === null) storage.removeItem(itemKey)
        else storage.setItem(itemKey, previous)
      } catch {
        // Rollback is best-effort; the index still points at the previous state.
      }
      return storageFailure(error)
    }

    return { ok: true, recipe }
  }

  type DeleteResult = RecipeStoreResult<{ removed: boolean; found: boolean }>

  function deleteEntry(id: string): DeleteResult {
    const index = readIndex(storage)
    const itemKey = recipeItemKey(id)
    const previous = storage.getItem(itemKey)
    const inIndex = index.ids.includes(id)
    if (previous === null && !inIndex) {
      return { ok: true, removed: false, found: false }
    }

    const nextIds = index.ids.filter((existing) => existing !== id)
    if (previous !== null) storage.removeItem(itemKey)

    try {
      storage.setItem(RECIPE_INDEX_KEY, JSON.stringify(nextIds))
    } catch (error) {
      try {
        if (previous !== null) storage.setItem(itemKey, previous)
      } catch {
        // Restored on the next successful write; report the original failure.
      }
      return storageFailure(error)
    }

    return { ok: true, removed: previous !== null, found: true }
  }

  return {
    list() {
      try {
        const index = readIndex(storage)
        const recipes: Recipe[] = []
        const problems: RecipeStoreProblem[] = [...index.problems]

        for (const id of index.ids) {
          const item = readItem(storage, id)
          if (item.kind === 'missing') {
            problems.push({
              id,
              code: 'missing-item',
              message: `Recipe "${id}" is listed in the index but its data is missing.`,
            })
          } else if (item.kind === 'invalid') {
            problems.push({
              id,
              code: 'invalid-item',
              message: `Stored recipe "${id}" is unreadable or invalid.`,
            })
          } else {
            recipes.push(item.recipe)
          }
        }

        return { ok: true, recipes, problems }
      } catch (error) {
        return storageFailure(error)
      }
    },

    get(id) {
      try {
        const item = readItem(storage, id)
        if (item.kind === 'missing') return { ok: true, recipe: null }
        if (item.kind === 'invalid') {
          return failure(
            'invalid-recipe',
            `Stored recipe "${id}" is unreadable or invalid.`,
          )
        }
        return { ok: true, recipe: item.recipe }
      } catch (error) {
        return storageFailure(error)
      }
    },

    save(recipe) {
      try {
        const parsed = recipeSchema.safeParse(recipe)
        if (!parsed.success) {
          return failure('invalid-recipe', 'The recipe is not valid and was not saved.')
        }
        const candidate = parsed.data
        const index = readIndex(storage)
        const isUpdate = index.ids.includes(candidate.id)

        if (!isUpdate && index.ids.length >= MAX_RECIPES) {
          return failure(
            'too-many-recipes',
            `Recipe storage is limited to ${MAX_RECIPES} recipes. Delete one before saving another.`,
          )
        }

        const serialized = JSON.stringify(candidate)
        if (new TextEncoder().encode(serialized).byteLength > MAX_RECIPE_BYTES) {
          return failure(
            'recipe-too-large',
            'This recipe is larger than 100 KiB and was not saved.',
          )
        }

        for (const id of index.ids) {
          if (id === candidate.id) continue
          const existing = readItem(storage, id)
          if (
            existing.kind === 'recipe' &&
            existing.recipe.name.toLowerCase() === candidate.name.toLowerCase()
          ) {
            return duplicateNameFailure(candidate.name)
          }
        }

        const nextIds = isUpdate ? index.ids : [...index.ids, candidate.id]
        return writeItemAndIndex(candidate, serialized, nextIds)
      } catch (error) {
        return storageFailure(error)
      }
    },

    rename(id, name) {
      try {
        const item = readItem(storage, id)
        if (item.kind === 'missing') {
          return failure('not-found', `Recipe "${id}" was not found.`)
        }
        if (item.kind === 'invalid') {
          return failure(
            'invalid-recipe',
            `Stored recipe "${id}" is unreadable or invalid.`,
          )
        }

        const parsedName = recipeNameSchema.safeParse(name)
        if (!parsedName.success) {
          return failure(
            'invalid-name',
            'Recipe names must be between 1 and 80 characters after trimming.',
          )
        }

        const index = readIndex(storage)
        for (const otherId of index.ids) {
          if (otherId === id) continue
          const other = readItem(storage, otherId)
          if (
            other.kind === 'recipe' &&
            other.recipe.name.toLowerCase() === parsedName.data.toLowerCase()
          ) {
            return duplicateNameFailure(parsedName.data)
          }
        }

        const renamed = renameRecipe(item.recipe, parsedName.data, { now })
        const nextIds = index.ids.includes(id) ? index.ids : [...index.ids, id]
        return writeItemAndIndex(renamed, JSON.stringify(renamed), nextIds)
      } catch (error) {
        return storageFailure(error)
      }
    },

    remove(id) {
      try {
        const result = deleteEntry(id)
        if (!result.ok) return result
        return { ok: true, removed: result.removed }
      } catch (error) {
        return storageFailure(error)
      }
    },

    discardProblem(id) {
      try {
        const result = deleteEntry(id)
        if (!result.ok) return result
        return { ok: true, discarded: result.found }
      } catch (error) {
        return storageFailure(error)
      }
    },
  }
}
