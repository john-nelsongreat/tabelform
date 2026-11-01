import { createContext, useContext } from 'react'

import type { RecipeStoreProblem, RecipeStoreResult } from '../../core/recipes/store'
import type { Recipe } from '../../core/schemas/recipe'

export interface RecipeStoreValue {
  recipes: readonly Recipe[]
  problems: readonly RecipeStoreProblem[]
  /** A plain-language message when the list could not be read; null otherwise. */
  listError: string | null
  refresh: () => void
  save: (recipe: Recipe) => RecipeStoreResult<{ recipe: Recipe }>
  rename: (id: string, name: string) => RecipeStoreResult<{ recipe: Recipe }>
  remove: (id: string) => RecipeStoreResult<{ removed: boolean }>
  discardProblem: (id: string) => RecipeStoreResult<{ discarded: boolean }>
}

export const RecipeStoreContext = createContext<RecipeStoreValue | null>(null)

export function useRecipeStore(): RecipeStoreValue {
  const value = useContext(RecipeStoreContext)
  if (value === null) {
    throw new Error('useRecipeStore must be used inside a RecipeStoreProvider')
  }
  return value
}

/** For screens that can render without recipes when no provider is mounted. */
export function useRecipeStoreIfAvailable(): RecipeStoreValue | null {
  return useContext(RecipeStoreContext)
}
