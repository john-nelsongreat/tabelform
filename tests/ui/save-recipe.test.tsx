// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import type { KeyValueStorage } from '../../src/core/recipes/store'
import { RECIPE_INDEX_KEY } from '../../src/core/recipes/store'
import { CleanPage } from '../../src/ui/CleanPage'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import { useCleaningSession, type CleaningSessionValue } from '../../src/ui/cleaning-session-context'
import { ImportPage } from '../../src/ui/ImportPage'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'
import { RecipeStoreProvider } from '../../src/ui/recipes/RecipeStoreProvider'
import {
  MemoryStorage,
  QuotaStorage,
  ThrowingStorage,
  makeRecipe,
  seedRecipes,
  storedRecipes,
} from './recipe-test-utils'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const SAVE_FORM = 'Save steps as a recipe'
const DISABLED_REASON = 'Add at least one step to save a recipe.'

afterEach(cleanup)

function setup(storage: KeyValueStorage) {
  let importSession: ImportSessionValue | undefined
  let cleaningSession: CleaningSessionValue | undefined

  function Probe() {
    importSession = useImportSession()
    cleaningSession = useCleaningSession()
    return null
  }

  render(
    <MemoryRouter initialEntries={['/clean']}>
      <RecipeStoreProvider storage={storage}>
        <ImportSessionProvider>
          <CleaningSessionProvider>
            <Routes>
              <Route path="/clean" element={<CleanPage />} />
              <Route path="/import" element={<ImportPage />} />
            </Routes>
            <Probe />
          </CleaningSessionProvider>
        </ImportSessionProvider>
      </RecipeStoreProvider>
    </MemoryRouter>,
  )

  const imported = (): ImportSessionValue => {
    if (importSession === undefined) throw new Error('the import probe never rendered')
    return importSession
  }
  const cleaning = (): CleaningSessionValue => {
    if (cleaningSession === undefined) throw new Error('the cleaning probe never rendered')
    return cleaningSession
  }

  async function waitForImport(): Promise<void> {
    await waitFor(
      () => {
        if (imported().result === null || imported().isReading) throw new Error('import still running')
      },
    )
  }

  async function waitForApply(): Promise<void> {
    await waitFor(
      () => {
        if (cleaning().result === null || cleaning().isApplying) throw new Error('steps still applying')
      },
    )
  }

  async function openCsv(text: string, fileName = 'sample.csv'): Promise<void> {
    act(() => {
      imported().openFile(fileName, encode(text))
    })
    await waitForImport()
  }

  async function chooseSetting(change: () => void): Promise<void> {
    act(change)
    await waitForImport()
  }

  async function addTrimStep(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await waitForApply()
  }

  function openSaveForm(): HTMLElement {
    fireEvent.click(screen.getByRole('button', { name: SAVE_FORM }))
    return screen.getByRole('form', { name: SAVE_FORM })
  }

  return {
    storage,
    importSession: imported,
    cleaning,
    openCsv,
    addTrimStep,
    waitForApply,
    openSaveForm,
    async setDelimiter(delimiter: 'auto' | ',' | ';' | '\t' | '|'): Promise<void> {
      await chooseSetting(() => imported().setDelimiter(delimiter))
    },
    async setHeaderRecordIndex(index: number): Promise<void> {
      await chooseSetting(() => imported().setHeaderRecordIndex(index))
    },
  }
}

function saveStatus(): HTMLElement {
  return screen.getByRole('status', { name: 'Recipe save status' })
}

describe('saving steps as a recipe', () => {
  it('saves the ordered steps, chosen settings and named columns, and never the file data', async () => {
    const harness = setup(new MemoryStorage())
    await harness.openCsv('id;name\n1;MARKER-UNIQUE-9f3a\n2;Grace\n', 'people.csv')
    await harness.setDelimiter(';')
    await harness.addTrimStep()
    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'removeEmptyRows' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    await harness.waitForApply()

    const status = saveStatus()
    expect(status.textContent).toBe('')
    expect(status.className).toContain('sr-only')

    const form = harness.openSaveForm()
    const nameInput = within(form).getByLabelText('Recipe name')
    expect(nameInput).toHaveValue('Cleaning recipe')
    expect(nameInput).toHaveFocus()

    expect(within(form).getByText('Trim whitespace (all columns)')).toBeInTheDocument()
    expect(within(form).getByText('Remove empty rows')).toBeInTheDocument()
    expect(within(form).getByText(/Delimiter: semicolon/)).toBeInTheDocument()
    expect(within(form).getByText(/Encoding: UTF-8/)).toBeInTheDocument()
    expect(within(form).getByText(/2 column names will be recorded/)).toBeInTheDocument()
    expect(within(form).getByText(/file name and its data are not saved/i)).toBeInTheDocument()

    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))

    expect(saveStatus()).toBe(status)
    expect(status).toHaveTextContent('Recipe saved.')
    expect(screen.getByRole('link', { name: 'View recipes' })).toHaveAttribute('href', '/recipes')
    expect(screen.queryByRole('form', { name: SAVE_FORM })).toBeNull()
    expect(screen.getByRole('button', { name: SAVE_FORM })).toHaveFocus()
    expect(screen.getByText('Step 1: Trim whitespace (all columns)')).toBeInTheDocument()
    expect(harness.cleaning().operations).toHaveLength(2)

    const recipes = storedRecipes(harness.storage as MemoryStorage)
    expect(recipes).toHaveLength(1)
    const recipe = recipes[0]
    if (recipe === undefined) throw new Error('the recipe was not stored')
    expect(recipe).toMatchObject({
      schemaVersion: 1,
      name: 'Cleaning recipe',
      importSettings: { delimiter: ';', encoding: 'utf-8', headerRecordIndex: 1 },
      operations: [
        { type: 'trim', scope: { kind: 'all' } },
        { type: 'removeEmptyRows' },
      ],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
      ],
    })
    const index = JSON.parse(harness.storage.getItem(RECIPE_INDEX_KEY) ?? '[]') as string[]
    expect(index).toEqual([recipe.id])
    expect(Number.isNaN(Date.parse(recipe.createdAt))).toBe(false)
    expect(Number.isNaN(Date.parse(recipe.updatedAt))).toBe(false)

    const dump = (harness.storage as MemoryStorage)
      .entries()
      .map(([, value]) => value)
      .join('\n')
    expect(dump).not.toContain('MARKER-UNIQUE-9f3a')
    expect(dump).not.toContain('people.csv')
  })

  it('keeps an automatic delimiter automatic and records the chosen header row', async () => {
    const harness = setup(new MemoryStorage())
    await harness.openCsv('meta\nid,name\n1,Ada\n2,Grace\n')
    await harness.setHeaderRecordIndex(2)
    await harness.addTrimStep()

    const form = harness.openSaveForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))

    const stored = storedRecipes(harness.storage as MemoryStorage)[0]
    if (stored === undefined) throw new Error('the recipe was not stored')
    expect(stored.importSettings).toEqual({
      delimiter: 'auto',
      encoding: 'utf-8',
      headerRecordIndex: 2,
    })
    expect(stored.sourceColumns).toEqual([
      { name: 'id', occurrence: 1 },
      { name: 'name', occurrence: 1 },
    ])
  })

  it('prefills the next free name, ignoring case', async () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [
      makeRecipe({ name: 'cleaning RECIPE' }),
      makeRecipe({ name: 'Cleaning recipe (2)' }),
    ])
    const harness = setup(storage)
    await harness.openCsv('id,name\n1,Ada\n')
    await harness.addTrimStep()

    const form = harness.openSaveForm()

    expect(within(form).getByLabelText('Recipe name')).toHaveValue('Cleaning recipe (3)')
  })

  it('rejects empty, too long and duplicate names with inline alerts and a one-click suggestion', async () => {
    const storage = new MemoryStorage()
    seedRecipes(storage, [makeRecipe({ name: 'SAMPLE recipe' })])
    const harness = setup(storage)
    await harness.openCsv('id,name\n1, Ada \n')
    await harness.addTrimStep()
    const form = harness.openSaveForm()
    const nameInput = within(form).getByLabelText('Recipe name')

    fireEvent.change(nameInput, { target: { value: '   ' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a recipe name.')

    fireEvent.change(nameInput, { target: { value: 'x'.repeat(81) } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Use 80 characters or fewer for the recipe name.')

    fireEvent.change(nameInput, { target: { value: 'Sample recipe' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/already exists/i)
    expect(storedRecipes(storage)).toHaveLength(1)

    const suggestion = within(form).getByRole('button', { name: 'Use "Sample recipe (2)"' })
    fireEvent.click(suggestion)
    expect(nameInput).toHaveValue('Sample recipe (2)')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(storedRecipes(storage)).toHaveLength(1)

    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))
    expect(saveStatus()).toBeDefined()
    expect(storedRecipes(storage).map((recipe) => recipe.name)).toEqual([
      'SAMPLE recipe',
      'Sample recipe (2)',
    ])
  })

  it('blocks saving at 50 recipes and points to the recipes page', async () => {
    const storage = new MemoryStorage()
    seedRecipes(
      storage,
      Array.from({ length: 50 }, (_, index) => makeRecipe({ name: `Recipe ${index + 1}` })),
    )
    const harness = setup(storage)
    await harness.openCsv('id,name\n1,Ada\n')
    await harness.addTrimStep()

    const form = harness.openSaveForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(/50 recipes/)
    expect(alert).toHaveTextContent(/Delete one/)
    expect(within(form).getByRole('link', { name: 'Open the recipes page' })).toHaveAttribute(
      'href',
      '/recipes',
    )
    expect(storedRecipes(storage)).toHaveLength(50)
    expect(within(form).getByLabelText('Recipe name')).toBeInTheDocument()
  })

  it('shows a storage-full message when the browser rejects the write', async () => {
    const harness = setup(new QuotaStorage())
    await harness.openCsv('id,name\n1,Ada\n')
    await harness.addTrimStep()

    const form = harness.openSaveForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))

    expect(screen.getByRole('alert')).toHaveTextContent(/storage is full/i)
    expect(harness.storage.getItem(RECIPE_INDEX_KEY)).toBeNull()
    expect(within(form).getByLabelText('Recipe name')).toBeInTheDocument()
  })

  it('shows the storage-unavailable message when browser storage is blocked', async () => {
    const harness = setup(new ThrowingStorage())
    await harness.openCsv('id,name\n1, Ada \n')
    await harness.addTrimStep()

    const form = harness.openSaveForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))

    expect(screen.getByRole('alert')).toHaveTextContent(/storage is unavailable/i)
    expect(within(form).getByLabelText('Recipe name')).toBeInTheDocument()
  })

  it('disables saving and names the reason when there are no steps', async () => {
    const harness = setup(new MemoryStorage())
    await harness.openCsv('id,name\n1,Ada\n')

    const trigger = screen.getByRole('button', { name: SAVE_FORM })
    expect(trigger).toBeDisabled()
    expect(screen.getByText(DISABLED_REASON)).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: SAVE_FORM })).toBeNull()

    fireEvent.click(trigger)
    expect(screen.queryByRole('form', { name: SAVE_FORM })).toBeNull()
  })

  it('cancel closes the form, returns focus and saves nothing', async () => {
    const harness = setup(new MemoryStorage())
    await harness.openCsv('id,name\n1,Ada\n')
    await harness.addTrimStep()

    const form = harness.openSaveForm()
    expect(within(form).getByLabelText('Recipe name')).toHaveFocus()
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('form', { name: SAVE_FORM })).toBeNull()
    expect(screen.getByRole('button', { name: SAVE_FORM })).toHaveFocus()
    expect(harness.storage.getItem(RECIPE_INDEX_KEY)).toBeNull()
    expect(harness.cleaning().operations).toHaveLength(1)
  })

  it('associates the inline name error with the recipe name input', async () => {
    const harness = setup(new MemoryStorage())
    await harness.openCsv('id,name\n1,Ada\n')
    await harness.addTrimStep()

    const form = harness.openSaveForm()
    const nameInput = within(form).getByLabelText('Recipe name')
    expect(nameInput).not.toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(nameInput, { target: { value: '   ' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save recipe' }))

    const alert = screen.getByRole('alert')
    expect(alert.id).not.toBe('')
    expect(nameInput).toHaveAttribute('aria-invalid', 'true')
    expect(nameInput).toHaveAttribute('aria-describedby', alert.id)
    expect(nameInput).toHaveAccessibleDescription('Enter a recipe name.')
  })
})
