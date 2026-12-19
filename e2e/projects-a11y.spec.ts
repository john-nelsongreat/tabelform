import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { at } from '../mount-path'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const THEMES = ['light', 'dark'] as const

async function openProjects(page: Page) {
  await page.goto(at('/projects'))
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
}

async function createProject(page: Page, name: string): Promise<string> {
  await openProjects(page)
  await page.getByLabel('Project name').fill(name)
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  return page.url().split('/projects/')[1] ?? ''
}

async function importIntoProject(page: Page) {
  await page.getByRole('link', { name: 'Import file to project' }).click()
  await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
    name: 'a11y-dataset.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('name,age\nAda,36\nGrace,45\n'),
  })
  await expect(page.getByRole('heading', { name: 'Table preview' })).toBeVisible()
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
}

async function expectNoSeriousViolations(page: Page, state: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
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

for (const theme of THEMES) {
  test.describe(`project accessibility in the ${theme} theme`, () => {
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

    test('projects list empty state has no serious violations', async ({ page }) => {
      await openProjects(page)
      await expect(page.getByText('No projects yet.')).toBeVisible()
      await expectNoSeriousViolations(page, `projects list empty (${theme})`)
    })

    test('projects list populated state has no serious violations', async ({ page }) => {
      await createProject(page, 'Accessible list project')
      await page.getByRole('link', { name: '← All projects' }).click()
      await expect(page.getByRole('link', { name: 'Accessible list project' })).toBeVisible()
      await expectNoSeriousViolations(page, `projects list populated (${theme})`)
    })

    test('projects list storage-error state has no serious violations', async ({ page }) => {
      await page.addInitScript(() => {
        IDBFactory.prototype.open = function () {
          throw new DOMException('Blocked by browser policy', 'SecurityError')
        }
      })
      await page.goto(at('/projects'))
      await expect(page.getByRole('alert')).toContainText('Project storage is unavailable')
      await expectNoSeriousViolations(page, `projects list error (${theme})`)
    })

    test('project overview empty state has no serious violations', async ({ page }) => {
      await createProject(page, 'Accessible empty overview')
      await expect(page.getByText('No datasets in this project yet.')).toBeVisible()
      await expectNoSeriousViolations(page, `project overview empty (${theme})`)
    })

    test('project overview populated state has no serious violations', async ({ page }) => {
      const projectId = await createProject(page, 'Accessible populated overview')
      await importIntoProject(page)
      await page.goto(at(`/projects/${projectId}`))
      await expect(page.getByText('a11y-dataset.csv', { exact: true })).toBeVisible()
      await expectNoSeriousViolations(page, `project overview populated (${theme})`)
    })

    test('project overview missing-project error has no serious violations', async ({ page }) => {
      await page.goto(at('/projects/missing-project'))
      await expect(page.getByRole('alert')).toContainText('This project could not be found.')
      await expect(page.getByRole('link', { name: 'Return to projects' })).toBeVisible()
      await expectNoSeriousViolations(page, `project overview error (${theme})`)
    })
  })
}
