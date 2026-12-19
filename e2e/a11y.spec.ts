import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'
import { buildWorksheetFixture } from '../tests/support/xlsx-fixture'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_DIR = join(ROOT, 'fixtures')
const fixture = (name: string): string => join(FIXTURE_DIR, name)

const EXCEL_FIXTURE_DIR = join(ROOT, '.cache', 'excel-a11y')
const EXCEL_FIXTURE = join(EXCEL_FIXTURE_DIR, 'worksheet.xlsx')
mkdirSync(EXCEL_FIXTURE_DIR, { recursive: true })
writeFileSync(EXCEL_FIXTURE, buildWorksheetFixture())

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

const RECIPE_ID = 'recipe-e2e-a11y'
const RECIPE_NAME = 'Accessibility recipe'
const SAVE_FORM = 'Save steps as a recipe'

async function failOnSeriousViolations(page: Page, state: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const moderate = results.violations.filter(
    (violation) => violation.impact === 'moderate' || violation.impact === 'minor',
  )
  if (moderate.length > 0) {
    console.log(`[${state}] moderate/minor axe findings (printed only):`)
    for (const violation of moderate) {
      console.log(
        `- ${violation.id} (${violation.impact}): ${violation.help} ` +
          `— ${violation.nodes.length} node(s): ${violation.nodes
            .map((node) => node.target.join(' '))
            .join('; ')}`,
      )
    }
  }
  const serious = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  )
  const details = serious
    .map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.help}\n` +
        violation.nodes.map((node) => `  ${node.target.join(' ')}: ${node.failureSummary}`).join('\n'),
    )
    .join('\n')
  expect(serious, `serious or critical axe violations on ${state}:\n${details}`).toEqual([])
}

async function expectNoPageSidewaysScroll(page: Page, state: string): Promise<void> {
  const sizes = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(
    sizes.scrollWidth,
    `the page scrolls sideways on ${state} (${sizes.scrollWidth} > ${sizes.clientWidth})`,
  ).toBeLessThanOrEqual(sizes.clientWidth)
}

async function openImport(page: Page, file: string): Promise<void> {
  await page.goto(at('/clean'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
  await page.getByRole('button', { name: 'Import' }).click()
  await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(fixture(file))
  await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('records')
}

async function openWorkspace(page: Page, file: string): Promise<void> {
  await openImport(page, file)
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
}

async function addTrimStep(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add step' }).click()
  await expect(page.getByText('Step 1: Trim whitespace (all columns)')).toBeVisible()
}

async function seedRecipe(page: Page): Promise<void> {
  await page.evaluate(
    ([id, name]) => {
      const prefix = 'tabelform:recipes:v1:'
      const recipe = {
        schemaVersion: 1,
        id,
        name,
        importSettings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
        operations: [
          {
            type: 'removeDuplicates',
            keys: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] },
            keep: 'first',
            caseSensitive: true,
            compareAfterTrim: false,
          },
        ],
        sourceColumns: [
          { name: 'id', occurrence: 1 },
          { name: 'name', occurrence: 1 },
          { name: 'email', occurrence: 1 },
          { name: 'city', occurrence: 1 },
        ],
        createdAt: '2026-11-01T09:00:00.000Z',
        updatedAt: '2026-11-01T09:00:00.000Z',
      }
      localStorage.setItem(`${prefix}index`, JSON.stringify([recipe.id]))
      localStorage.setItem(`${prefix}item:${recipe.id}`, JSON.stringify(recipe))
    },
    [RECIPE_ID, RECIPE_NAME] as const,
  )
}

const THEMES = ['light', 'dark'] as const
type Theme = (typeof THEMES)[number]

/** T9: every route is measured at both viewports in both themes, so four axe combinations per route. */
const VIEWPORT_THEMES: readonly { width: number; theme: Theme }[] = THEMES.flatMap((theme) =>
  [1440, 375].map((width) => ({ width, theme })),
)

for (const { width, theme } of VIEWPORT_THEMES) {
  test.describe(`axe checks at ${width} px in the ${theme} theme`, () => {
    test.use({ viewport: { width, height: 900 } })

    // Registered before the test navigates, so the anti-flash script paints the measured theme.
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => {
          window.localStorage.setItem(key, value)
        },
        ['tabelform:theme:v1', theme] as const,
      )
      await page.goto(at('/'))
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    })

    test('home', async ({ page }) => {
      await page.goto(at('/'))
      await expect(page.getByRole('heading', { level: 1, name: 'Tabelform' })).toBeVisible()
      await failOnSeriousViolations(page, `home at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `home at ${width}`)
    })

    test('import screen with no file', async ({ page }) => {
      await page.goto(at('/clean'))
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
      await expect(page.getByRole('button', { name: 'Import' })).toBeVisible()
      await failOnSeriousViolations(page, `import empty at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `import empty at ${width}`)
    })

    test('import screen with an imported file', async ({ page }) => {
      await openImport(page, 'customers-messy.csv')
      await expect(page.getByRole('table')).toBeVisible()
      await failOnSeriousViolations(page, `import loaded at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `import loaded at ${width}`)
    })

    test('Excel screen with no file', async ({ page }) => {
      await page.goto(at('/clean'))
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
      await expect(page.getByRole('button', { name: 'Import' })).toBeVisible()
      await failOnSeriousViolations(page, `excel empty at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `excel empty at ${width}`)
    })

    test('Excel screen with a worksheet loaded', async ({ page }) => {
      await page.goto(at('/clean'))
      await page.getByRole('button', { name: 'Import' }).click()
      await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(EXCEL_FIXTURE)
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.getByRole('checkbox', { name: /^Data / })).toBeChecked()
      await expect(page.getByLabel('Header row for Data')).toBeVisible()
      await page.getByRole('checkbox', { name: /^Hidden / }).check()
      await expect(page.getByText(/This worksheet is marked hidden in the workbook/)).toBeVisible()
      await failOnSeriousViolations(page, `excel loaded at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `excel loaded at ${width}`)
    })

    test('import screen with the sample loaded', async ({ page }) => {
      await page.goto(at('/clean'))
      await page.getByRole('button', { name: 'Try the sample file' }).click()
      await expect(page.getByText('File: sample-customers.csv')).toBeVisible()
      await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('30 records')
      await failOnSeriousViolations(page, `import sample at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `import sample at ${width}`)
    })

    test('cleaning screen with the sample loaded and the export copy visible', async ({ page }) => {
      await page.goto(at('/clean'))
      await page.getByRole('button', { name: 'Try the sample file' }).click()
      await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('30 records')
      await page.getByRole('button', { name: 'Continue to cleaning' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
      await expect(page.getByText('The export will contain 30 rows × 6 columns.')).toBeVisible()
      await expect(
        page.getByText(
          '8 values contain non-ASCII characters. Excel on Windows shows them garbled unless the BOM option is on.',
        ),
      ).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Formula-like values found' })).toBeVisible()
      await failOnSeriousViolations(page, `cleaning sample at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `cleaning sample at ${width}`)
    })

    test('import screen with decode warnings', async ({ page }) => {
      await page.goto(at('/clean'))
      await page.getByRole('button', { name: 'Import' }).click()
      await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(fixture('windows-1252.csv'))
      await expect(
        page.getByRole('article', { name: 'Text that could not be decoded' }),
      ).toBeVisible()
      await failOnSeriousViolations(page, `import warnings at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `import warnings at ${width}`)
    })

    test('cleaning screen with a step, formula findings and the export options open', async ({
      page,
    }) => {
      await openWorkspace(page, 'formula-like.csv')
      await addTrimStep(page)
      await expect(page.getByText('The export will contain 4 rows × 2 columns.')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Formula-like values found' })).toBeVisible()
      await page.getByRole('button', { name: 'Export options' }).click()
      await expect(page.getByLabel('Include a UTF-8 byte order mark (BOM)')).toBeVisible()
      await failOnSeriousViolations(page, `cleaning at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `cleaning at ${width}`)
    })

    test('recipes screen with no recipes', async ({ page }) => {
      await page.goto(at('/recipes'))
      await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible()
      await expect(page.getByText(/No recipes are saved yet/)).toBeVisible()
      await failOnSeriousViolations(page, `recipes empty at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `recipes empty at ${width}`)
    })

    test('recipes screen with a recipe saved through the UI', async ({ page }) => {
      await openWorkspace(page, 'customers-clean.csv')
      await addTrimStep(page)
      await page.getByRole('button', { name: SAVE_FORM }).click()
      const form = page.getByRole('form', { name: SAVE_FORM })
      await form.getByLabel('Recipe name').fill(RECIPE_NAME)
      await form.getByRole('button', { name: 'Save recipe' }).click()
      const savedRegion = page.getByRole('status', { name: 'Recipe save status' })
      await expect(savedRegion).toContainText('Recipe saved.')
      await expect(savedRegion).toBeVisible()
      await page.goto(at('/recipes'))
      await expect(
        page.getByRole('heading', { level: 2, name: RECIPE_NAME }),
      ).toBeVisible()
      await failOnSeriousViolations(page, `recipes saved at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `recipes saved at ${width}`)
    })

    test('replay screen in the blocked state', async ({ page }) => {
      await page.goto(at('/recipes'))
      await seedRecipe(page)
      await page.goto(at(`/replay/${RECIPE_ID}`))
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(RECIPE_NAME)
      await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy-renamed-column.csv'))
      await expect(
        page.getByRole('region', { name: 'This recipe cannot be applied to this file.' }),
      ).toBeVisible()
      await failOnSeriousViolations(page, `replay blocked at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `replay blocked at ${width}`)
    })

    test('replay screen in the ready state', async ({ page }) => {
      await page.goto(at('/recipes'))
      await seedRecipe(page)
      await page.goto(at(`/replay/${RECIPE_ID}`))
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(RECIPE_NAME)
      await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
      await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()
      await failOnSeriousViolations(page, `replay ready at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `replay ready at ${width}`)
    })

    test('not-found screen', async ({ page }) => {
      await page.goto(at('/no-such-page'))
      await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()
      await failOnSeriousViolations(page, `not found at ${width}`)
      if (width <= 640) await expectNoPageSidewaysScroll(page, `not found at ${width}`)
    })
  })
}

test.describe('200% zoom proxy at 640 px', () => {
  test.use({ viewport: { width: 640, height: 900 } })

  test('no page scrolls sideways', async ({ page }) => {
    await page.goto(at('/'))
    await expectNoPageSidewaysScroll(page, 'home at 640')

    await openImport(page, 'customers-messy.csv')
    await expectNoPageSidewaysScroll(page, 'import loaded at 640')

    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
    await expect(page.getByText('The export will contain')).toBeVisible()
    await expectNoPageSidewaysScroll(page, 'cleaning at 640')

    await page.goto(at('/recipes'))
    await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible()
    await expectNoPageSidewaysScroll(page, 'recipes at 640')

    await page.goto(at('/no-such-page'))
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()
    await expectNoPageSidewaysScroll(page, 'not found at 640')
  })
})
