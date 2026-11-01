import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import {
  createRecipeStore,
  type KeyValueStorage,
  type RecipeStore,
  type RecipeStoreProblem,
} from '../../core/recipes/store'
import type { Recipe } from '../../core/schemas/recipe'
import { RecipeStoreContext, type RecipeStoreValue } from './recipe-store-context'

interface RecipeStoreProviderProps {
  /** Test seam: use this storage instead of the browser's localStorage. */
  storage?: KeyValueStorage
  children: ReactNode
}

interface RecipeListState {
  recipes: Recipe[]
  problems: RecipeStoreProblem[]
  listError: string | null
}

function readListState(store: RecipeStore): RecipeListState {
  const result = store.list()
  if (result.ok) {
    return { recipes: result.recipes, problems: result.problems, listError: null }
  }
  return { recipes: [], problems: [], listError: result.error.message }
}

function unavailableStorage(): KeyValueStorage {
  const fail = (): never => {
    throw new DOMException('Recipe storage is unavailable.', 'SecurityError')
  }
  return {
    get length() {
      return fail()
    },
    key: fail,
    getItem: fail,
    setItem: fail,
    removeItem: fail,
  }
}

function resolveStorage(injected: KeyValueStorage | undefined): KeyValueStorage {
  if (injected !== undefined) return injected
  try {
    return window.localStorage
  } catch {
    return unavailableStorage()
  }
}

export function RecipeStoreProvider({ storage, children }: RecipeStoreProviderProps) {
  const [store] = useState(() => createRecipeStore(resolveStorage(storage)))
  // The store reads synchronously, so the first render already has the list.
  const [state, setState] = useState<RecipeListState>(() => readListState(store))

  const refresh = useCallback(() => {
    setState(readListState(store))
  }, [store])

  useEffect(() => {
    const onStorage = (): void => refresh()
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [refresh])

  const value = useMemo<RecipeStoreValue>(
    () => ({
      ...state,
      refresh,
      save: (recipe) => {
        const result = store.save(recipe)
        if (result.ok) refresh()
        return result
      },
      rename: (id, name) => {
        const result = store.rename(id, name)
        if (result.ok) refresh()
        return result
      },
      remove: (id) => {
        const result = store.remove(id)
        if (result.ok) refresh()
        return result
      },
      discardProblem: (id) => {
        const result = store.discardProblem(id)
        if (result.ok) refresh()
        return result
      },
    }),
    [state, store, refresh],
  )

  return <RecipeStoreContext.Provider value={value}>{children}</RecipeStoreContext.Provider>
}
