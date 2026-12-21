import { expect, test, type Page } from '@playwright/test'
import { at } from '../mount-path'

async function openProjects(page: Page) {
  await page.goto(at('/projects'))
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
}

async function setLightTheme(page: Page) {
  await page.addInitScript(([key, value]) => {
    window.localStorage.setItem(key, value)
  }, ['tabelform:theme:v1', 'light'] as const)
}

async function activeName(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null
    if (element === null || element === document.body) return null
    const aria = element.getAttribute('aria-label')
    if (aria !== null && aria !== '') return aria
    if (
      element instanceof HTMLInputElement
      || element instanceof HTMLTextAreaElement
      || element instanceof HTMLSelectElement
    ) {
      const label = element.labels?.[0]?.textContent?.trim().replace(/\s+/g, ' ')
      return label !== undefined && label !== '' ? label : element.id
    }
    return element.innerText?.trim().replace(/\s+/g, ' ') ?? null
  })
}

async function expectVisibleFocus(page: Page) {
  const focus = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement
    const style = window.getComputedStyle(element)
    return {
      matchesFocusVisible: element.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      boxShadow: style.boxShadow,
    }
  })
  expect(focus.matchesFocusVisible).toBe(true)
  const hasOutline = focus.outlineStyle !== 'none' && Number.parseFloat(focus.outlineWidth) > 0
  const hasShadow = focus.boxShadow !== 'none'
  expect(hasOutline || hasShadow).toBe(true)
}

async function tabTimes(page: Page, count: number): Promise<string[]> {
  const names: string[] = []
  for (let index = 0; index < count; index += 1) {
    await page.keyboard.press('Tab')
    const name = await activeName(page)
    if (name !== null) names.push(name)
  }
  return names
}

async function tabUntil(page: Page, name: string, key: 'Tab' | 'Shift+Tab' = 'Tab', max = 30) {
  for (let index = 0; index < max; index += 1) {
    await page.keyboard.press(key)
    if (await activeName(page) === name) return index + 1
  }
  throw new Error(`Focus never reached "${name}" within ${max} ${key} presses.`)
}

test.describe('projects keyboard operation', () => {
  test('tab order, visible focus, Enter/Space activation, confirm cancel, and no trap', async ({
    page,
  }) => {
    await setLightTheme(page)
    await openProjects(page)

    const sequence = await tabTimes(page, 15)
    expect(sequence).toEqual([
      'Skip to main content',
      'Tabelform',
      'Documentation',
      'Switch to dark theme',
      'Home',
      'Cleaning',
      'Compare',
      'Append',
      'Join',
      'Recipes',
      'Projects',
      'Back to home',
      'Project name',
      'Description (optional)',
      'Show archived',
    ])

    // The next Tab leaves the page (Chromium moves focus to browser chrome and
    // activeElement becomes body) rather than being trapped on the last control.
    await page.keyboard.press('Tab')
    const trapped = await activeName(page)
    expect(trapped === null || trapped === 'Skip to main content').toBe(true)

    // Create a project using only the keyboard.
    await page.reload()
    await tabUntil(page, 'Project name')
    await expectVisibleFocus(page)
    await page.keyboard.type('Keyboard project')
    await page.keyboard.press('Tab')
    expect(await activeName(page)).toBe('Description (optional)')
    await page.keyboard.type('Created without a pointer')
    await page.keyboard.press('Tab')
    expect(await activeName(page)).toBe('Create project')
    await expectVisibleFocus(page)
    await page.keyboard.press('Enter')

    await expect(page.getByRole('heading', { name: 'Keyboard project' })).toBeVisible()
    await expect.poll(() => activeName(page)).toBe('Keyboard project')

    // Forward tab order from the route heading reaches the overview action.
    const overviewOrder = await tabTimes(page, 1)
    expect(overviewOrder).toEqual(['Archive project'])
    await expectVisibleFocus(page)
    await page.keyboard.press('Space')
    await expect(page.getByText('This project is archived.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Restore project' })).toBeFocused()
    await page.keyboard.press('Space')
    await expect(page.getByText('This project is archived.')).toHaveCount(0)

    // Reverse-tab from the restored action to the "All projects" link, then
    // activate it with Enter.
    await tabUntil(page, '← All projects', 'Shift+Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
    await expect.poll(() => activeName(page)).toBe('Projects')

    // Tab from the route heading to the project's Delete action.
    await tabUntil(page, 'Delete')
    await expectVisibleFocus(page)

    let cancelledType = ''
    page.once('dialog', async (dialog) => {
      cancelledType = dialog.type()
      await dialog.dismiss()
    })
    await page.keyboard.press('Enter')
    expect(cancelledType).toBe('confirm')
    await expect(page.getByRole('link', { name: 'Keyboard project' })).toBeVisible()
    expect(await activeName(page)).toBe('Delete')

    let accepted = false
    page.once('dialog', async (dialog) => {
      accepted = true
      await dialog.accept()
    })
    await page.keyboard.press('Enter')
    expect(accepted).toBe(true)
    await expect(page.getByText('No projects yet.')).toBeVisible()
  })

  test('mobile navigation opens, moves focus, closes on Escape and is not a trap', async ({
    page,
  }) => {
    await setLightTheme(page)
    await page.setViewportSize({ width: 375, height: 667 })
    await openProjects(page)

    // Skip link, navigation trigger, brand, documentation, theme.
    await tabTimes(page, 2)
    expect(await activeName(page)).toBe('Open navigation')
    await expectVisibleFocus(page)

    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(() => activeName(page)).toBe('Home')

    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(() => activeName(page)).toBe('Open navigation')

    await page.keyboard.press('Space')
    await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'true')
    // AppShell moves focus to the first navigation link on the next animation frame.
    // Wait for that intentional focus move before testing the subsequent tab sequence.
    await expect.poll(() => activeName(page)).toBe('Home')
    const navOrder = await tabTimes(page, 6)
    expect(navOrder).toEqual(['Cleaning', 'Compare', 'Append', 'Join', 'Recipes', 'Projects'])

    // Tabbing past the last navigation link enters the page content instead of
    // looping inside the open navigation.
    await page.keyboard.press('Tab')
    expect(await activeName(page)).toBe('Back to home')
    await page.keyboard.press('Tab')
    expect(await activeName(page)).toBe('Project name')

    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'false')
    expect(await activeName(page)).toBe('Open navigation')
  })

  test('labels, required validation and storage errors are announced', async ({ page }) => {
    await openProjects(page)
    const name = page.getByLabel('Project name')
    const description = page.getByLabel('Description (optional)')
    await expect(name).toBeVisible()
    await expect(description).toBeVisible()
    await expect(name).toHaveAttribute('required')
    expect(await name.evaluate((element) => (element as HTMLInputElement).checkValidity())).toBe(false)

    // Submitting the empty, disabled form does not create or navigate.
    await name.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
    expect(await activeName(page)).toBe('Project name')

    await page.addInitScript(() => {
      IDBFactory.prototype.open = function () {
        throw new DOMException('Blocked by browser policy', 'SecurityError')
      }
    })
    await page.goto(at('/projects'))
    const alert = page.getByRole('alert').filter({ hasText: 'Project storage is unavailable' })
    await expect(alert).toBeVisible()
    await expect(alert).toHaveAttribute('role', 'alert')
  })
})
