import { expect, test, type Page } from '@playwright/test'
import { at } from '../mount-path'

async function openProjects(page: Page) {
  await page.goto(at('/projects'))
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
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
})