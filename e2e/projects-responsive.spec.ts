import { expect, test, type Page } from '@playwright/test'
import { at } from '../mount-path'

async function openProjects(page: Page) {
  await page.goto(at('/projects'))
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
}

async function expectNoSidewaysScroll(page: Page, state: string) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(
    scrollWidth,
    `${state} scrolls sideways (${scrollWidth} > ${clientWidth})`,
  ).toBeLessThanOrEqual(clientWidth)
}

test.describe('projects page responsive layout', () => {
  test('does not scroll horizontally at mobile small (320x568)', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await openProjects(page)
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
  })

  test('does not scroll horizontally at mobile medium (375x667)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await openProjects(page)
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
  })

  test('does not scroll horizontally at tablet (768x1024)', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await openProjects(page)
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
  })

  test('does not scroll horizontally at desktop small (1024x768)', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await openProjects(page)
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
  })

  test('does not scroll horizontally at desktop large (1440x900)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openProjects(page)
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
  })

  test('creates a project at mobile small (320x568)', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await openProjects(page)
    await page.getByLabel('Project name').fill('Responsive project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Responsive project' })).toBeVisible()
  })

  test('creates a project at desktop small (1024x768)', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await openProjects(page)
    await page.getByLabel('Project name').fill('Responsive project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Responsive project' })).toBeVisible()
  })

  test('creates a project at desktop large (1440x900)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openProjects(page)
    await page.getByLabel('Project name').fill('Responsive project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Responsive project' })).toBeVisible()
  })

  test('project page is responsive at all breakpoints', async ({ page }) => {
    const viewports = [
      { width: 320, height: 568 },
      { width: 375, height: 667 },
      { width: 640, height: 960 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
    ]
    for (const { width, height } of viewports) {
      await page.setViewportSize({ width, height })
      await openProjects(page)
      await page.getByLabel('Project name').fill('Responsive overview project')
      await page.getByRole('button', { name: 'Create project' }).click()
      await expect(page.getByRole('heading', { name: 'Responsive overview project' })).toBeVisible()

      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
      await expect(page.getByRole('heading', { name: 'Responsive overview project' })).toBeVisible()
    }
  })

  test('projects list and overview states fit every required breakpoint', async ({ page }) => {
    const viewports = [
      { width: 320, height: 568 },
      { width: 375, height: 667 },
      { width: 640, height: 960 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
    ]

    await page.setViewportSize({ width: 1440, height: 900 })
    await openProjects(page)
    await page.getByLabel('Project name').fill('Breakpoint coverage project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Breakpoint coverage project' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1] ?? ''
    expect(projectId).not.toBe('')

    // Empty overview.
    for (const { width, height } of viewports) {
      await page.setViewportSize({ width, height })
      await page.goto(at(`/projects/${projectId}`))
      await expect(page.getByText('No datasets in this project yet.')).toBeVisible()
      await expectNoSidewaysScroll(page, `empty overview at ${width}`)
    }

    // Populated overview.
    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'responsive-dataset.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,age\nAda,36\nGrace,45\n'),
    })
    await expect(page.getByRole('heading', { name: 'Table preview' })).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    for (const { width, height } of viewports) {
      await page.setViewportSize({ width, height })
      await page.goto(at(`/projects/${projectId}`))
      await expect(page.getByText('responsive-dataset.csv', { exact: true })).toBeVisible()
      await expectNoSidewaysScroll(page, `populated overview at ${width}`)
    }

    // Populated list.
    for (const { width, height } of viewports) {
      await page.setViewportSize({ width, height })
      await page.goto(at('/projects'))
      await expect(page.getByRole('link', { name: 'Breakpoint coverage project' })).toBeVisible()
      await expectNoSidewaysScroll(page, `populated list at ${width}`)
    }

    // Missing-project error state.
    for (const { width, height } of viewports) {
      await page.setViewportSize({ width, height })
      await page.goto(at('/projects/missing-project'))
      await expect(page.getByRole('alert')).toContainText('This project could not be found.')
      await expectNoSidewaysScroll(page, `overview error at ${width}`)
    }
  })
})