import { expect, test, type Page } from '@playwright/test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
const fixture = (name: string): string => join(FIXTURE_DIR, name)

const RECIPE_KEY_PREFIX = 'tabelform:recipes:v1:'

async function clearRecipeKeys(page: Page): Promise<void> {
  await page
    .evaluate((prefix) => {
      const keys: string[] = []
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index)
        if (key !== null && key.startsWith(prefix)) keys.push(key)
      }
      for (const key of keys) localStorage.removeItem(key)
    }, RECIPE_KEY_PREFIX)
    .catch(() => undefined)
}

test.afterEach(async ({ page }) => {
  await clearRecipeKeys(page)
})

async function openImportScreen(page: Page): Promise<void> {
  await page.goto(at('/clean'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
  await page.getByRole('button', { name: 'Import' }).click()
}

async function continueToCleaning(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await expect(page).toHaveURL(/\/clean$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
}

function recipeCard(page: Page, name: string) {
  return page
    .getByRole('list', { name: 'Saved recipes' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
}

interface SeedRecipe {
  id: string
  name: string
  operations?: readonly Record<string, unknown>[]
  sourceColumns?: readonly { name: string; occurrence: number }[]
}

/** Writes one valid version-1 recipe straight into this page's real localStorage. */
async function seedRecipe(page: Page, input: SeedRecipe): Promise<void> {
  await page.evaluate((data) => {
    const prefix = 'tabelform:recipes:v1:'
    const recipe = {
      schemaVersion: 1,
      id: data.id,
      name: data.name,
      importSettings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
      operations: data.operations ?? [{ type: 'trim', scope: { kind: 'all' } }],
      sourceColumns: data.sourceColumns ?? [{ name: 'id', occurrence: 1 }],
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
    }
    localStorage.setItem(`${prefix}index`, JSON.stringify([recipe.id]))
    localStorage.setItem(`${prefix}item:${recipe.id}`, JSON.stringify(recipe))
  }, input)
}

async function addTrimStep(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add step' }).click()
  await expect(page.getByText('Step 1: Trim whitespace (all columns)')).toBeVisible()
}

test.describe('recipe screens at 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('saves a recipe from the workspace and the recipes page lists it after a reload', async ({
    page,
  }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records')
    await continueToCleaning(page)

    await addTrimStep(page)
    await page.selectOption('#operation', 'removeDuplicates')
    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('Step 2: Remove duplicates (all columns; keep first)'),
    ).toBeVisible()
    await expect(page.getByText(/5 rows imported → 5 rows now; 2 steps/)).toBeVisible()

    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    const form = page.getByRole('form', { name: 'Save steps as a recipe' })
    await expect(form.getByLabel('Recipe name')).toHaveValue('Cleaning recipe')
    await form.getByRole('button', { name: 'Save recipe' }).click()
    const savedRegion = page.getByRole('status', { name: 'Recipe save status' })
    await expect(savedRegion).toContainText('Recipe saved.')
    await expect(savedRegion).toBeVisible()

    await page.reload()
    await page.goto(at('/recipes'))

    await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible()
    const card = recipeCard(page, 'Cleaning recipe')
    await expect(card).toBeVisible()
    await expect(card).toContainText('2 steps')
    await expect(card).toContainText('Created 2026-')
    await expect(card).toContainText('Trim whitespace (all columns) → Remove duplicates (all columns; keep first)')

    await card.getByRole('button', { name: 'View steps' }).click()
    const steps = card.getByRole('list', { name: 'Steps in "Cleaning recipe"' })
    await expect(steps.getByRole('listitem')).toHaveText([
      'Trim whitespace (all columns)',
      'Remove duplicates (all columns; keep first)',
    ])
    await expect(card).toContainText('Saved import settings: Delimiter: auto-detect · Encoding: UTF-8')
    await expect(card).toContainText('Recorded columns: id, name, email, city.')
  })

  test('renames and deletes a recipe with the two-step confirmation, and both persist', async ({
    page,
  }) => {
    await page.goto(at('/recipes'))
    await seedRecipe(page, { id: 'recipe-e2e-rename01', name: 'Sample recipe' })
    await page.reload()

    const card = recipeCard(page, 'Sample recipe')
    await expect(card).toBeVisible()

    await card.getByRole('button', { name: 'Rename' }).click()
    const renameForm = card.getByRole('form', { name: 'Rename recipe' })
    await expect(renameForm.getByLabel('New name')).toBeFocused()
    await expect(renameForm.getByLabel('New name')).toHaveValue('Sample recipe')
    await renameForm.getByLabel('New name').fill('Renamed recipe')
    await renameForm.getByRole('button', { name: 'Save name' }).click()
    await expect(page.getByRole('status', { name: 'Recipe list status' })).toContainText(
      'Renamed recipe to "Renamed recipe".',
    )

    await page.reload()
    const renamedCard = recipeCard(page, 'Renamed recipe')
    await expect(renamedCard).toBeVisible()

    await renamedCard.getByRole('button', { name: 'Delete' }).click()
    await expect(
      renamedCard.getByText('Delete "Renamed recipe"? This cannot be undone.'),
    ).toBeVisible()
    await renamedCard.getByRole('button', { name: 'Keep' }).click()
    await expect(renamedCard.getByText('Delete "Renamed recipe"? This cannot be undone.')).toHaveCount(0)
    await expect(renamedCard).toBeVisible()

    await renamedCard.getByRole('button', { name: 'Delete' }).click()
    await renamedCard.getByRole('button', { name: 'Confirm delete' }).click()
    await expect(page.getByRole('status', { name: 'Recipe list status' })).toContainText(
      'Deleted "Renamed recipe".',
    )
    await expect(recipeCard(page, 'Renamed recipe')).toHaveCount(0)

    await page.reload()
    await expect(recipeCard(page, 'Renamed recipe')).toHaveCount(0)
    await expect(page.getByText(/No recipes are saved yet/)).toBeVisible()
  })

  test('rejects a name that differs only in case and offers the next free name', async ({ page }) => {
    await openImportScreen(page)
    await seedRecipe(page, { id: 'recipe-e2e-taken001', name: 'Sample recipe' })
    await page.reload()

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records')
    await continueToCleaning(page)
    await addTrimStep(page)

    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    const form = page.getByRole('form', { name: 'Save steps as a recipe' })
    await form.getByLabel('Recipe name').fill('SAMPLE RECIPE')
    await form.getByRole('button', { name: 'Save recipe' }).click()
    await expect(form.getByRole('alert')).toContainText(/already exists/i)

    await form.getByRole('button', { name: 'Use "SAMPLE RECIPE (2)"' }).click()
    await expect(form.getByLabel('Recipe name')).toHaveValue('SAMPLE RECIPE (2)')
    await expect(form.getByRole('alert')).toHaveCount(0)
    await form.getByRole('button', { name: 'Save recipe' }).click()
    const savedRegion = page.getByRole('status', { name: 'Recipe save status' })
    await expect(savedRegion).toContainText('Recipe saved.')
    await expect(savedRegion).toBeVisible()

    await page.goto(at('/recipes'))
    await expect(recipeCard(page, 'Sample recipe')).toBeVisible()
    await expect(recipeCard(page, 'SAMPLE RECIPE (2)')).toBeVisible()
  })

  test('lists a damaged stored item under Problems and discards only that item', async ({ page }) => {
    await page.goto(at('/recipes'))
    await seedRecipe(page, { id: 'recipe-e2e-healthy1', name: 'Healthy recipe' })
    await page.evaluate(() => {
      const prefix = 'tabelform:recipes:v1:'
      const index = JSON.parse(localStorage.getItem(`${prefix}index`) ?? '[]') as string[]
      index.push('recipe-e2e-broken1')
      localStorage.setItem(`${prefix}index`, JSON.stringify(index))
      localStorage.setItem(`${prefix}item:recipe-e2e-broken1`, '{not json')
    })
    await page.reload()

    await expect(recipeCard(page, 'Healthy recipe')).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Problems' })).toBeVisible()
    await expect(
      page.getByText('Stored recipe "recipe-e2e-broken1" is unreadable or invalid.'),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Discard' }).click()
    await expect(
      page.getByText('Discard this broken stored item? This cannot be undone.'),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Keep' }).click()
    await expect(
      page.getByText('Stored recipe "recipe-e2e-broken1" is unreadable or invalid.'),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Discard' }).click()
    await page.getByRole('button', { name: 'Confirm discard' }).click()
    await expect(
      page.getByText('Stored recipe "recipe-e2e-broken1" is unreadable or invalid.'),
    ).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 2, name: 'Problems' })).toHaveCount(0)
    await expect(recipeCard(page, 'Healthy recipe')).toBeVisible()

    const stored = await page.evaluate(() => {
      const prefix = 'tabelform:recipes:v1:'
      return {
        index: JSON.parse(localStorage.getItem(`${prefix}index`) ?? '[]') as string[],
        brokenItem: localStorage.getItem(`${prefix}item:recipe-e2e-broken1`),
      }
    })
    expect(stored.index).toEqual(['recipe-e2e-healthy1'])
    expect(stored.brokenItem).toBeNull()
  })

  test('never writes imported cell values or the file name into recipe storage', async ({
    page,
  }) => {
    await openImportScreen(page)

    // Input method for this upload: an in-memory file payload through setInputFiles.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( {
      name: 'private-people.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name\n1,MARKER-UNIQUE-9f3a\n', 'utf8'),
    })
    await expect(page.getByRole('table')).toBeVisible()
    await continueToCleaning(page)
    await addTrimStep(page)

    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    const form = page.getByRole('form', { name: 'Save steps as a recipe' })
    await form.getByRole('button', { name: 'Save recipe' }).click()
    const savedRegion = page.getByRole('status', { name: 'Recipe save status' })
    await expect(savedRegion).toContainText('Recipe saved.')
    await expect(savedRegion).toBeVisible()

    const stored = await page.evaluate(() => {
      const prefix = 'tabelform:recipes:v1:'
      const values: string[] = []
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index)
        if (key !== null && key.startsWith(prefix)) values.push(localStorage.getItem(key) ?? '')
      }
      return values.join('\n')
    })

    expect(stored).toContain('Cleaning recipe')
    expect(stored).toContain('sourceColumns')
    expect(stored).not.toContain('MARKER-UNIQUE-9f3a')
    expect(stored).not.toContain('private-people.csv')
  })

  test('reports blocked storage on the save form and the recipes page while the rest still works', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('Blocked by this test.', 'SecurityError')
        },
      })
    })

    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records')
    await continueToCleaning(page)
    await addTrimStep(page)

    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    const form = page.getByRole('form', { name: 'Save steps as a recipe' })
    await form.getByRole('button', { name: 'Save recipe' }).click()
    await expect(form.getByRole('alert')).toContainText(/storage is unavailable/i)

    await page.goto(at('/recipes'))
    await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('Recipes could not be read.')
    await expect(page.getByRole('alert')).toContainText(/storage is unavailable/i)

    await openImportScreen(page)
    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-clean.csv'))
    await expect(page.getByRole('table')).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Ada Lovelace' })).toBeVisible()
  })
})

test.describe('recipe screens at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('never scrolls the page sideways on /recipes or with the save form open', async ({
    page,
  }) => {
    async function expectNoPageScroll(): Promise<void> {
      const sizes = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.clientWidth)
    }

    await page.goto(at('/recipes'))
    await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible()
    await expectNoPageScroll()

    await seedRecipe(page, {
      id: 'recipe-e2e-narrow01',
      name: 'A long recipe name that has to wrap inside its card at narrow widths',
    })
    await page.reload()
    const card = recipeCard(
      page,
      'A long recipe name that has to wrap inside its card at narrow widths',
    )
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: 'View steps' }).click()
    await expect(card.getByRole('list', { name: /Steps in/ })).toBeVisible()
    await expectNoPageScroll()

    await openImportScreen(page)
    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records')
    await continueToCleaning(page)
    await addTrimStep(page)
    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    await expect(page.getByRole('form', { name: 'Save steps as a recipe' })).toBeVisible()
    await expectNoPageScroll()
  })
})
