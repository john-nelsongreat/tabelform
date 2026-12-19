// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import {
  RECIPE_INDEX_KEY,
  recipeItemKey,
  type KeyValueStorage,
} from '../../src/core/recipes/store'
import { RecipeStoreProvider } from '../../src/ui/recipes/RecipeStoreProvider'
import { useRecipeStore, type RecipeStoreValue } from '../../src/ui/recipes/recipe-store-context'
import {
  MemoryStorage,
  ThrowingStorage,
  makeRecipe,
  seedRecipes,
} from './recipe-test-utils'

afterEach(cleanup)

function setup(storage: KeyValueStorage) {
  let current: RecipeStoreValue | undefined

  function Probe() {
    current = useRecipeStore()
    return <p data-testid="names">{current.recipes.map((recipe) => recipe.name).join(' | ')}</p>
  }

  render(
    <RecipeStoreProvider storage={storage}>
      <Probe />
    </RecipeStoreProvider>,
  )

  const store = (): RecipeStoreValue => {
    if (current === undefined) throw new Error('probe never rendered')
    return current
  }

  return { storage, store }
}

describe('recipe store provider', () => {
  it('lists the stored recipes when it mounts', () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [makeRecipe({ name: 'First recipe' }), makeRecipe({ name: 'Second recipe' })])

    const harness = setup(storage)

    expect(screen.getByTestId('names')).toHaveTextContent('First recipe | Second recipe')
    expect(harness.store().listError).toBeNull()
  })

  it('refreshes the list after a successful save, rename and remove', async () => {
    const harness = setup(new MemoryStorage())
    expect(screen.getByTestId('names').textContent).toBe('')

    const recipe = makeRecipe({ name: 'Saved later' })
    act(() => {
      const result = harness.store().save(recipe)
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(screen.getByTestId('names')).toHaveTextContent('Saved later'))

    act(() => {
      const result = harness.store().rename(recipe.id, 'Renamed later')
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(screen.getByTestId('names')).toHaveTextContent('Renamed later'))

    act(() => {
      const result = harness.store().remove(recipe.id)
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(screen.getByTestId('names').textContent).toBe(''))
  })

  it('refreshes the list when another tab changes storage', async () => {
    const storage = new MemoryStorage()
    setup(storage)
    expect(screen.getByTestId('names').textContent).toBe('')

    const recipe = makeRecipe({ name: 'From another tab' })
    act(() => {
      seedRecipes(storage, [recipe])
      window.dispatchEvent(new Event('storage'))
    })

    await waitFor(() =>
      expect(screen.getByTestId('names')).toHaveTextContent('From another tab'),
    )
  })

  it('reports unavailable storage instead of crashing and returns typed errors', () => {
    const harness = setup(new ThrowingStorage())

    expect(harness.store().listError).toMatch(/storage is unavailable/i)
    expect(harness.store().recipes).toEqual([])
    expect(screen.getByTestId('names').textContent).toBe('')

    const result = harness.store().save(makeRecipe())
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('the save unexpectedly succeeded')
    expect(result.error.code).toBe('storage-unavailable')
  })

  it('uses the browser localStorage when no storage is injected', () => {
    function NamesProbe() {
      const store = useRecipeStore()
      return (
        <p data-testid="names">{store.recipes.map((recipe) => recipe.name).join(' | ')}</p>
      )
    }

    const recipe = makeRecipe({ name: 'Browser stored', id: 'recipe-browser-01' })
    window.localStorage.setItem(RECIPE_INDEX_KEY, JSON.stringify([recipe.id]))
    window.localStorage.setItem(recipeItemKey(recipe.id), JSON.stringify(recipe))
    try {
      render(
        <RecipeStoreProvider>
          <NamesProbe />
        </RecipeStoreProvider>,
      )
      expect(screen.getByTestId('names')).toHaveTextContent('Browser stored')
    } finally {
      window.localStorage.removeItem(RECIPE_INDEX_KEY)
      window.localStorage.removeItem(recipeItemKey(recipe.id))
    }
  })
})
