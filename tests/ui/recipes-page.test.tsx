// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import {
  RECIPE_INDEX_KEY,
  recipeItemKey,
  type KeyValueStorage,
} from '../../src/core/recipes/store'
import { RecipesPage } from '../../src/ui/RecipesPage'
import { RecipeStoreProvider } from '../../src/ui/recipes/RecipeStoreProvider'
import {
  MemoryStorage,
  ThrowingStorage,
  makeRecipe,
  seedRecipes,
  storedRecipes,
} from './recipe-test-utils'

afterEach(cleanup)

const PRIVACY_NOTE =
  'Recipes are stored only in this browser. They record column names and step settings ' +
  '(including fill values) but never file data or file names. Replay applies a saved recipe ' +
  'to a file you choose without changing the recipe.'

function setup(storage: KeyValueStorage) {
  render(
    <MemoryRouter initialEntries={['/recipes']}>
      <RecipeStoreProvider storage={storage}>
        <Routes>
          <Route path="/recipes" element={<RecipesPage />} />
          <Route path="/import" element={<h1>Import screen</h1>} />
        </Routes>
      </RecipeStoreProvider>
    </MemoryRouter>,
  )
}

function cardFor(name: string): HTMLElement {
  const card = screen.getByRole('heading', { level: 2, name }).closest('li')
  if (card === null) throw new Error(`the card for "${name}" was not found`)
  return card
}

describe('recipes page', () => {
  it('lists saved recipes with dates, step count and a one-line summary, and links each recipe to its replay screen', () => {
    const storage = new MemoryStorage()
    const recipe = makeRecipe({
      name: 'Trim and dedupe',
      operations: [
        { type: 'trim', scope: { kind: 'all' } },
        {
          type: 'removeDuplicates',
          keys: { kind: 'all' },
          keep: 'first',
          caseSensitive: false,
          compareAfterTrim: true,
        },
      ],
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-02T10:00:00.000Z',
    })
    seedRecipes(storage, [recipe])

    setup(storage)

    expect(screen.getByRole('heading', { level: 1, name: 'Recipes' })).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Saved recipes' })
    expect(within(list).getByRole('heading', { level: 2, name: 'Trim and dedupe' })).toBeInTheDocument()
    expect(
      within(list).getByText('Created 2026-11-01 · Updated 2026-11-02 · 2 steps'),
    ).toBeInTheDocument()
    expect(
      within(list).getByText(
        'Trim whitespace (all columns) → Remove duplicates (all columns; keep first, ignore case, ignore surrounding spaces)',
      ),
    ).toBeInTheDocument()

    expect(screen.getByText(/stored only in this browser/i)).toBeInTheDocument()
    expect(screen.getByText(/never file data or file names/i)).toBeInTheDocument()
    expect(
      screen.getByText(/Replay applies a saved recipe to a file you choose/),
    ).toBeInTheDocument()
    expect(within(list).getByRole('link', { name: 'Replay' })).toHaveAttribute(
      'href',
      `/replay/${recipe.id}`,
    )
    expect(within(list).getByRole('link', { name: 'Batch replay' })).toHaveAttribute(
      'href',
      `/batch-replay/${recipe.id}`,
    )
    expect(screen.queryByRole('button', { name: /replay/i })).toBeNull()
    expect(screen.queryByText(/not built yet/)).toBeNull()
  })

  it('shows every saved step, the import settings and recorded columns in a read-only view', () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [
      makeRecipe({
        name: 'Column cleanup',
        importSettings: { delimiter: ';', encoding: 'windows-1252', headerRecordIndex: 2 },
        operations: [
          { type: 'trim', scope: { kind: 'all' } },
          { type: 'removeEmptyRows' },
        ],
        sourceColumns: [
          { name: 'id', occurrence: 1 },
          { name: 'name', occurrence: 2 },
        ],
      }),
    ])

    setup(storage)

    const viewButton = screen.getByRole('button', { name: 'View steps' })
    expect(viewButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('list', { name: 'Steps in "Column cleanup"' })).toBeNull()

    fireEvent.click(viewButton)

    const hideButton = screen.getByRole('button', { name: 'Hide steps' })
    expect(hideButton).toHaveAttribute('aria-expanded', 'true')
    const steps = screen.getByRole('list', { name: 'Steps in "Column cleanup"' })
    expect(within(steps).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Trim whitespace (all columns)',
      'Remove empty rows',
    ])
    expect(
      screen.getByText(
        'Saved import settings: Delimiter: semicolon · Encoding: Windows-1252 · Header: record 2.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Recorded columns: id, name (2).')).toBeInTheDocument()

    fireEvent.click(hideButton)
    expect(screen.queryByRole('list', { name: 'Steps in "Column cleanup"' })).toBeNull()
  })

  it('renames a recipe after empty and duplicate names are rejected with a one-click suggestion', () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [
      makeRecipe({ name: 'First recipe' }),
      makeRecipe({ name: 'Second recipe' }),
    ])
    setup(storage)

    const status = screen.getByRole('status', { name: 'Recipe list status' })
    expect(status.textContent).toBe('')
    expect(status.className).toContain('sr-only')

    const card = cardFor('First recipe')
    fireEvent.click(within(card).getByRole('button', { name: 'Rename' }))

    const form = within(card).getByRole('form', { name: 'Rename recipe' })
    const input = within(form).getByLabelText('New name')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('First recipe')

    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save name' }))
    expect(within(form).getByRole('alert')).toHaveTextContent('Enter a recipe name.')

    fireEvent.change(input, { target: { value: 'second RECIPE' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save name' }))
    expect(within(form).getByRole('alert')).toHaveTextContent(/already exists/i)
    expect(storedRecipes(storage).map((recipe) => recipe.name)).toEqual([
      'First recipe',
      'Second recipe',
    ])

    fireEvent.click(within(form).getByRole('button', { name: 'Use "second RECIPE (2)"' }))
    expect(input).toHaveValue('second RECIPE (2)')
    expect(within(form).queryByRole('alert')).toBeNull()
    expect(storedRecipes(storage).map((recipe) => recipe.name)).toEqual([
      'First recipe',
      'Second recipe',
    ])

    fireEvent.click(within(form).getByRole('button', { name: 'Save name' }))

    expect(screen.getByRole('status', { name: 'Recipe list status' })).toBe(status)
    expect(status).toHaveTextContent('Renamed recipe to "second RECIPE (2)".')
    expect(screen.getByRole('heading', { level: 2, name: 'second RECIPE (2)' })).toBeInTheDocument()
    expect(storedRecipes(storage).map((recipe) => recipe.name)).toEqual([
      'second RECIPE (2)',
      'Second recipe',
    ])
    expect(within(cardFor('second RECIPE (2)')).getByRole('button', { name: 'Rename' })).toHaveFocus()
  })

  it('deletes a recipe only after a second confirmation', () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [
      makeRecipe({ name: 'First recipe' }),
      makeRecipe({ name: 'Second recipe' }),
    ])
    setup(storage)

    const status = screen.getByRole('status', { name: 'Recipe list status' })
    expect(status.textContent).toBe('')

    const card = cardFor('First recipe')
    const deleteButton = within(card).getByRole('button', { name: 'Delete' })

    fireEvent.click(deleteButton)
    expect(
      within(card).getByText('Delete "First recipe"? This cannot be undone.'),
    ).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Keep' }))

    expect(within(card).queryByText(/This cannot be undone/)).toBeNull()
    expect(deleteButton).toHaveFocus()
    expect(screen.getByRole('heading', { level: 2, name: 'First recipe' })).toBeInTheDocument()
    expect(storedRecipes(storage)).toHaveLength(2)

    fireEvent.click(deleteButton)
    fireEvent.click(within(card).getByRole('button', { name: 'Confirm delete' }))

    expect(screen.queryByRole('heading', { level: 2, name: 'First recipe' })).toBeNull()
    expect(screen.getByRole('status', { name: 'Recipe list status' })).toBe(status)
    expect(status).toHaveTextContent('Deleted "First recipe".')
    expect(screen.getByRole('heading', { level: 1, name: 'Recipes' })).toHaveFocus()
    expect(storedRecipes(storage).map((recipe) => recipe.name)).toEqual(['Second recipe'])
  })

  it('lists damaged stored items under Problems and discards only the confirmed item', () => {
    const storage = new MemoryStorage()
    const valid = makeRecipe({ id: 'recipe-valid001', name: 'Working recipe' })
    seedRecipes(storage, [valid])
    storage.setItem(RECIPE_INDEX_KEY, JSON.stringify([valid.id, 'broken-recipe']))
    storage.setItem(recipeItemKey('broken-recipe'), '{not json')

    setup(storage)

    expect(screen.getByRole('heading', { level: 2, name: 'Working recipe' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Problems' })).toBeInTheDocument()
    const problems = screen.getByRole('region', { name: 'Problems' })
    expect(within(problems).queryByRole('link', { name: 'Replay' })).toBeNull()
    expect(
      screen.getByText('Stored recipe "broken-recipe" is unreadable or invalid.'),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(
      screen.getByText('Discard this broken stored item? This cannot be undone.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(
      screen.getByText('Stored recipe "broken-recipe" is unreadable or invalid.'),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm discard' }))

    expect(
      screen.queryByText('Stored recipe "broken-recipe" is unreadable or invalid.'),
    ).toBeNull()
    expect(screen.queryByRole('heading', { level: 2, name: 'Problems' })).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Working recipe' })).toBeInTheDocument()
    expect(storedRecipes(storage).map((recipe) => recipe.name)).toEqual(['Working recipe'])
    expect(storage.getItem(recipeItemKey('broken-recipe'))).toBeNull()
  })

  it('refreshes the list when another tab changes recipe storage', () => {
    const storage = new MemoryStorage()
    setup(storage)

    expect(screen.getByText(/No recipes are saved yet/)).toBeInTheDocument()

    seedRecipes(storage, [makeRecipe({ name: 'From another tab' })])
    act(() => {
      window.dispatchEvent(new Event('storage'))
    })

    expect(
      screen.getByRole('heading', { level: 2, name: 'From another tab' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/No recipes are saved yet/)).toBeNull()
  })

  it('shows storage-unavailable errors while keeping the page usable', () => {
    setup(new ThrowingStorage())

    expect(screen.getByRole('heading', { level: 1, name: 'Recipes' })).toBeInTheDocument()
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Recipes could not be read.')
    expect(alert).toHaveTextContent(/storage is unavailable/i)
    expect(screen.getByText(/Importing and cleaning still work/)).toBeInTheDocument()
    expect(screen.getByText(PRIVACY_NOTE)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Saved recipes' })).toBeNull()
  })

  it('shows an empty state that explains recipes and links to import', () => {
    setup(new MemoryStorage())

    expect(
      screen.getByText(
        'Recipes save an ordered set of cleaning steps in this browser so you can reuse them later.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText(/No recipes are saved yet/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Cleaning workspace' })).toHaveAttribute(
      'href',
      '/clean',
    )
    expect(screen.queryByRole('list', { name: 'Saved recipes' })).toBeNull()
  })

  it('cancel closes rename without saving and returns focus to its trigger', () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [makeRecipe({ name: 'First recipe' })])
    setup(storage)

    const card = cardFor('First recipe')
    const renameButton = within(card).getByRole('button', { name: 'Rename' })
    fireEvent.click(renameButton)

    const form = within(card).getByRole('form', { name: 'Rename recipe' })
    fireEvent.change(within(form).getByLabelText('New name'), {
      target: { value: 'A different name' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }))

    expect(within(card).queryByRole('form', { name: 'Rename recipe' })).toBeNull()
    expect(renameButton).toHaveFocus()
    expect(screen.getByRole('heading', { level: 2, name: 'First recipe' })).toBeInTheDocument()
    expect(storedRecipes(storage).map((recipe) => recipe.name)).toEqual(['First recipe'])
  })

  it('associates the inline rename error with the new-name input', () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [
      makeRecipe({ name: 'First recipe' }),
      makeRecipe({ name: 'Second recipe' }),
    ])
    setup(storage)

    const card = cardFor('First recipe')
    fireEvent.click(within(card).getByRole('button', { name: 'Rename' }))
    const form = within(card).getByRole('form', { name: 'Rename recipe' })
    const input = within(form).getByLabelText('New name')
    expect(input).not.toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save name' }))

    const alert = within(form).getByRole('alert')
    expect(alert.id).not.toBe('')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAttribute('aria-describedby', alert.id)
    expect(input).toHaveAccessibleDescription('Enter a recipe name.')
  })

  it('associates the inline duplicate-name rename error with the new-name input', () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [
      makeRecipe({ name: 'First recipe' }),
      makeRecipe({ name: 'Second recipe' }),
    ])
    setup(storage)

    const card = cardFor('First recipe')
    fireEvent.click(within(card).getByRole('button', { name: 'Rename' }))
    const form = within(card).getByRole('form', { name: 'Rename recipe' })
    const input = within(form).getByLabelText('New name')

    fireEvent.change(input, { target: { value: 'second RECIPE' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save name' }))

    const alert = within(form).getByRole('alert')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAttribute('aria-describedby', alert.id)
    expect(input).toHaveAccessibleDescription(/already exists/i)
  })
})
