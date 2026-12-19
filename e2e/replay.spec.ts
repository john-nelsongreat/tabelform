import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_DIR = join(ROOT, 'fixtures')
const fixture = (name: string): string => join(FIXTURE_DIR, name)
const LARGE_FIXTURE = join(ROOT, '.cache', 'large-100k.csv')

const RECIPE_KEY_PREFIX = 'tabelform:recipes:v1:'

const FALLBACK_NOTICE =
  'Background processing is unavailable; Tabelform is running on the main page, which may freeze on large files.'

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

interface SeedRecipe {
  id: string
  name: string
  operations: readonly Record<string, unknown>[]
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
      operations: data.operations,
      sourceColumns: data.sourceColumns ?? [],
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
    }
    localStorage.setItem(`${prefix}index`, JSON.stringify([recipe.id]))
    localStorage.setItem(`${prefix}item:${recipe.id}`, JSON.stringify(recipe))
  }, input)
}

async function openSeededReplay(page: Page, input: SeedRecipe): Promise<void> {
  await page.goto(at('/recipes'))
  await seedRecipe(page, input)
  await page.goto(at(`/replay/${input.id}`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(input.name)
}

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

async function addTrimStep(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add step' }).click()
  await expect(page.getByText('Step 1: Trim whitespace (all columns)')).toBeVisible()
}

function recipeCard(page: Page, name: string) {
  return page
    .getByRole('list', { name: 'Saved recipes' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
}

function blockedRegion(page: Page) {
  return page.getByRole('region', { name: 'This recipe cannot be applied to this file.' })
}

function confirmRegion(page: Page) {
  return page.getByRole('region', { name: 'Apply to my workspace' })
}

function resultRegion(page: Page) {
  return page.getByRole('region', { name: 'Replay result' })
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const sizes = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.clientWidth)
}

const CUSTOMER_COLUMNS = [
  { name: 'id', occurrence: 1 },
  { name: 'name', occurrence: 1 },
  { name: 'email', occurrence: 1 },
  { name: 'city', occurrence: 1 },
]

const TRIM_ALL = { type: 'trim', scope: { kind: 'all' } }

function dedupeBy(column: string): Record<string, unknown> {
  return {
    type: 'removeDuplicates',
    keys: { kind: 'columns', columns: [{ name: column, occurrence: 1 }] },
    keep: 'first',
    caseSensitive: true,
    compareAfterTrim: false,
  }
}

test.describe('replay screen at 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('saves a recipe, replays it on a file with an extra column, confirms and keeps editing', async ({
    page,
  }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records')
    await continueToCleaning(page)

    await addTrimStep(page)
    await page.selectOption('#operation', 'removeDuplicates')
    await page
      .getByRole('group', { name: 'Compare' })
      .getByRole('radio', { name: 'Selected columns' })
      .check()
    await page
      .getByRole('group', { name: 'Columns to compare' })
      .getByRole('checkbox', { name: 'email', exact: true })
      .check()
    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('Step 2: Remove duplicates (1 selected column; keep first)'),
    ).toBeVisible()
    await expect(page.getByText(/5 rows imported → 4 rows now; 2 steps/)).toBeVisible()

    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    const form = page.getByRole('form', { name: 'Save steps as a recipe' })
    await form.getByLabel('Recipe name').fill('Customers cleanup')
    await form.getByRole('button', { name: 'Save recipe' }).click()
    const savedRegion = page.getByRole('status', { name: 'Recipe save status' })
    await expect(savedRegion).toContainText('Recipe saved.')
    await expect(savedRegion).toBeVisible()

    await page.getByRole('link', { name: 'View recipes' }).click()
    const card = recipeCard(page, 'Customers cleanup')
    await expect(card).toContainText('2 steps')
    await expect(card).toContainText(
      'Trim whitespace (all columns) → Remove duplicates (1 selected column; keep first)',
    )
    await card.getByRole('link', { name: 'Replay' }).click()
    await expect(page).toHaveURL(/\/replay\//)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customers cleanup')

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-extra-column.csv'))
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()

    await expect(resultRegion(page)).toContainText('Records in: 2 records')
    await expect(resultRegion(page)).toContainText('Records after the recipe: 2 records')
    await expect(resultRegion(page)).toContainText('Rows removed: 0')
    await expect(resultRegion(page)).toContainText('Values changed: 0')
    await expect(resultRegion(page)).toContainText('Columns affected: none')
    await expect(page.getByRole('region', { name: 'Notes about this file' })).toContainText(
      'Extra columns the recipe does not use: notes.',
    )
    const steps = page.getByRole('region', { name: 'Steps' })
    await expect(steps).toContainText('Step 1: Trim whitespace (all columns)')
    await expect(steps).toContainText('Step 2: Remove duplicates (1 selected column; keep first)')

    await expect(confirmRegion(page)).toContainText(
      'Your workspace already has customers-messy.csv and its steps. Applying this recipe replaces the workspace file and its steps; Cancel keeps them.',
    )
    await confirmRegion(page).getByRole('button', { name: 'Apply to my workspace' }).click()

    await expect(page).toHaveURL(/\/clean$/)
    await expect(
      page.getByText(
        'Applied "Customers cleanup" to customers-messy-extra-column.csv. The recipe steps are in the cleaning workspace.',
      ),
    ).toBeVisible()
    await expect(page.getByText(/2 rows imported → 2 rows now; 2 steps/)).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = page.getByRole('region', { name: 'Cleaned data rows' })
    await expect(cleaned.locator('tbody tr')).toHaveCount(2)
    await expect(cleaned).toContainText('Ada Lovelace')
    await expect(cleaned).toContainText('notes')

    await page.getByRole('button', { name: 'Remove step 1' }).click()
    const stepsRegion = page.getByRole('status', { name: 'Cleaning steps status' })
    await expect(stepsRegion).toContainText('Removed step 1.')
    await expect(stepsRegion).toBeVisible()
    await expect(page.getByText(/2 rows imported → 2 rows now; 1 step/)).toBeVisible()
  })

  test('blocks a renamed column, names the step, offers no confirm and recovers with another file', async ({
    page,
  }) => {
    await openSeededReplay(page, {
      id: 'recipe-e2e-replay-rename',
      name: 'Name cleanup',
      operations: [TRIM_ALL, dedupeBy('name')],
      sourceColumns: CUSTOMER_COLUMNS,
    })

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-renamed-column.csv'))
    await expect(
      page.getByRole('heading', {
        level: 2,
        name: 'This recipe cannot be applied to this file.',
      }),
    ).toBeVisible()

    await expect(blockedRegion(page)).toContainText(
      'Column "name" (occurrence 1) is missing from the new file (used in step 2).',
    )
    await expect(page.getByRole('button', { name: 'Apply to my workspace' })).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toHaveCount(0)

    const fileChooserPromise = page.waitForEvent('filechooser')
    await blockedRegion(page)
      .getByRole('button', { name: 'Choose a different file' })
      .click()
    const fileChooser = await fileChooserPromise
    await fileChooser.setFiles(fixture('customers-messy.csv'))

    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()
    await expect(blockedRegion(page)).toHaveCount(0)
    await expect(
      confirmRegion(page).getByRole('button', { name: 'Apply to my workspace' }),
    ).toBeVisible()
  })

  test('blocks a missing column with its step number and recovers through the file input', async ({
    page,
  }) => {
    await openSeededReplay(page, {
      id: 'recipe-e2e-replay-missing',
      name: 'City cleanup',
      operations: [TRIM_ALL, dedupeBy('city')],
      sourceColumns: CUSTOMER_COLUMNS,
    })

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-missing-column.csv'))
    await expect(blockedRegion(page)).toContainText(
      'Column "city" (occurrence 1) is missing from the new file (used in step 2).',
    )
    await expect(page.getByRole('button', { name: 'Apply to my workspace' })).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toHaveCount(0)

    // Input method for the recovery upload: Playwright's setInputFiles on the file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-clean.csv'))
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()
    await expect(blockedRegion(page)).toHaveCount(0)
    await expect(
      confirmRegion(page).getByRole('button', { name: 'Apply to my workspace' }),
    ).toBeVisible()
  })

  test('cancel keeps the existing workspace file and its steps', async ({ page }) => {
    await page.goto(at('/recipes'))
    await seedRecipe(page, {
      id: 'recipe-e2e-replay-cancel',
      name: 'Cancel recipe',
      operations: [TRIM_ALL],
      sourceColumns: CUSTOMER_COLUMNS,
    })

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await openImportScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-clean.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('3 records')
    await continueToCleaning(page)
    await addTrimStep(page)
    await expect(page.getByText(/3 rows imported → 3 rows now; 1 step/)).toBeVisible()

    await page.getByRole('link', { name: 'Saved recipes' }).click()
    await recipeCard(page, 'Cancel recipe').getByRole('link', { name: 'Replay' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cancel recipe')

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-extra-column.csv'))
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()
    await expect(confirmRegion(page)).toContainText('already has')
    await expect(confirmRegion(page)).toContainText('customers-clean.csv')

    await confirmRegion(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(page).toHaveURL(/\/recipes$/)

    await page.goBack()
    await page.goBack()
    await page.goBack()
    await expect(page).toHaveURL(/\/clean$/)
    await expect(
      page.getByText(/customers-clean\.csv — 3 rows imported → 3 rows now; 1 step/),
    ).toBeVisible()
    await expect(page.getByText('Step 1: Trim whitespace (all columns)')).toBeVisible()
    await expect(page.getByText(/Steps were cleared/)).toHaveCount(0)
  })

  test('confirming replaces the existing workspace and names the file it replaces', async ({
    page,
  }) => {
    await page.goto(at('/recipes'))
    await seedRecipe(page, {
      id: 'recipe-e2e-replay-replace',
      name: 'Replace recipe',
      operations: [TRIM_ALL],
      sourceColumns: CUSTOMER_COLUMNS,
    })

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await openImportScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-clean.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('3 records')
    await continueToCleaning(page)
    await addTrimStep(page)

    await page.getByRole('link', { name: 'Saved recipes' }).click()
    await recipeCard(page, 'Replace recipe').getByRole('link', { name: 'Replay' }).click()

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-extra-column.csv'))
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()
    await expect(confirmRegion(page)).toContainText(
      'Your workspace already has customers-clean.csv and its steps. Applying this recipe replaces the workspace file and its steps; Cancel keeps them.',
    )

    await confirmRegion(page).getByRole('button', { name: 'Apply to my workspace' }).click()

    await expect(page).toHaveURL(/\/clean$/)
    await expect(
      page.getByText(
        'Applied "Replace recipe" to customers-messy-extra-column.csv. The recipe steps are in the cleaning workspace.',
      ),
    ).toBeVisible()
    await expect(
      page.getByText(/customers-messy-extra-column\.csv — 2 rows imported → 2 rows now; 1 step/),
    ).toBeVisible()
    await expect(page.getByText('customers-clean.csv', { exact: false })).toHaveCount(0)
  })

  test('shows replay numbers that match the cleaning workspace after confirming', async ({
    page,
  }) => {
    await openSeededReplay(page, {
      id: 'recipe-e2e-replay-parity',
      name: 'Parity recipe',
      operations: [TRIM_ALL, dedupeBy('email')],
      sourceColumns: CUSTOMER_COLUMNS,
    })

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()

    await expect(resultRegion(page)).toContainText('Records in: 5 records')
    await expect(resultRegion(page)).toContainText('Records after the recipe: 4 records')
    await expect(resultRegion(page)).toContainText('Rows removed: 1')
    await expect(resultRegion(page)).toContainText('Values changed: 2')
    await expect(resultRegion(page)).toContainText('Columns affected: name')

    const stepItems = page.getByRole('region', { name: 'Steps' }).locator('ol > li')
    await expect(stepItems.nth(0)).toContainText('Step 1: Trim whitespace (all columns)')
    await expect(stepItems.nth(0)).toContainText('Rows removed: 0')
    await expect(stepItems.nth(0)).toContainText('Values changed: 2')
    await expect(stepItems.nth(0)).toContainText('Columns affected: name')
    await expect(stepItems.nth(1)).toContainText(
      'Step 2: Remove duplicates (1 selected column; keep first)',
    )
    await expect(stepItems.nth(1)).toContainText('Rows removed: 1')
    await expect(stepItems.nth(1)).toContainText('Values changed: 0')
    await expect(stepItems.nth(1)).toContainText('Columns affected: email')

    await confirmRegion(page).getByRole('button', { name: 'Apply to my workspace' }).click()
    await expect(page).toHaveURL(/\/clean$/)
    await expect(page.getByText(/5 rows imported → 4 rows now; 2 steps/)).toBeVisible()
    await expect(
      page.getByText('2 values changed · 0 rows removed · Columns affected: name'),
    ).toBeVisible()
    await expect(
      page.getByText('0 values changed · 1 row removed · Columns affected: email'),
    ).toBeVisible()
  })

  test('warns about an all-columns step when the column count changed and still confirms', async ({
    page,
  }) => {
    await openSeededReplay(page, {
      id: 'recipe-e2e-replay-allcolumns',
      name: 'All columns recipe',
      operations: [
        TRIM_ALL,
        {
          type: 'removeDuplicates',
          keys: { kind: 'all' },
          keep: 'first',
          caseSensitive: true,
          compareAfterTrim: false,
        },
      ],
      sourceColumns: CUSTOMER_COLUMNS,
    })

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-extra-column.csv'))
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()

    await expect(page.getByRole('region', { name: 'Warnings' })).toContainText(
      'This recipe applies a step to all columns and was saved with 4 named columns; the new file has 5.',
    )
    await expect(page.getByRole('region', { name: 'Notes about this file' })).toContainText(
      'Extra columns the recipe does not use: notes.',
    )
    await expect(
      confirmRegion(page).getByRole('button', { name: 'Apply to my workspace' }),
    ).toBeEnabled()

    await confirmRegion(page).getByRole('button', { name: 'Apply to my workspace' }).click()
    await expect(page).toHaveURL(/\/clean$/)
    await expect(page.getByText(/2 rows imported → 2 rows now; 2 steps/)).toBeVisible()
    await expect(
      page.getByText('Step 2: Remove duplicates (all columns; keep first)'),
    ).toBeVisible()
  })

  test('replays through the main thread when the worker is unavailable', async ({ page }) => {
    await page.goto(at('/'))
    await seedRecipe(page, {
      id: 'recipe-e2e-replay-fallback',
      name: 'Fallback recipe',
      operations: [TRIM_ALL],
      sourceColumns: CUSTOMER_COLUMNS,
    })
    await page.addInitScript(() => {
      Object.defineProperty(window, 'Worker', { configurable: true, value: undefined })
    })

    await page.goto(at('/replay/recipe-e2e-replay-fallback'))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fallback recipe')
    await expect(page.getByText(FALLBACK_NOTICE)).toBeVisible()

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-extra-column.csv'))
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Projected data rows' })).toContainText(
      'Ada Lovelace',
    )
    await expect(
      confirmRegion(page).getByRole('button', { name: 'Apply to my workspace' }),
    ).toBeEnabled()
  })

  test('replays a 100,000-row file without timing assertions', async ({ page }) => {
    test.slow()
    if (!existsSync(LARGE_FIXTURE)) {
      execFileSync(process.execPath, ['scripts/gen-large-fixture.mjs'], { cwd: ROOT, stdio: 'inherit' })
    }

    await openSeededReplay(page, {
      id: 'recipe-e2e-replay-large',
      name: 'Large recipe',
      operations: [TRIM_ALL],
      sourceColumns: [
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 1 },
        { name: 'email', occurrence: 1 },
        { name: 'city', occurrence: 1 },
        { name: 'amount', occurrence: 1 },
        { name: 'tag', occurrence: 1 },
      ],
    })

    // Input method for this upload: Playwright's setInputFiles with the generated file path.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( LARGE_FIXTURE)
    await expect(page.getByRole('status', { name: 'Replay status' })).toBeVisible()

    await page.getByText('Import settings for this file').click()
    await expect(page.getByLabel('Delimiter')).toBeVisible()

    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible({
      timeout: 45_000,
    })
    await expect(resultRegion(page)).toContainText('Records in: 100,000 records')
    await expect(resultRegion(page)).toContainText('Records after the recipe: 100,000 records')
    await expect(resultRegion(page)).toContainText('Rows removed: 0')
    await expect(resultRegion(page)).toContainText('Values changed: 0')
    await expect(resultRegion(page)).toContainText('Columns affected: none')
    await expect(page.getByRole('region', { name: 'Projected data rows' })).toContainText(
      'Customer 1',
    )
  })
})

test.describe('replay screen at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('never scrolls the page sideways when blocked or ready', async ({ page }) => {
    await openSeededReplay(page, {
      id: 'recipe-e2e-replay-narrow',
      name: 'A long replay recipe name that has to wrap inside the narrow layout',
      operations: [TRIM_ALL, dedupeBy('name')],
      sourceColumns: CUSTOMER_COLUMNS,
    })

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-renamed-column.csv'))
    await expect(blockedRegion(page)).toBeVisible()
    await expectNoPageScroll(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()
    await expectNoPageScroll(page)
  })
})
