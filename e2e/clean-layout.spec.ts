import { expect, test, type Page } from '@playwright/test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const fixture = (name: string): string => join(FIXTURE_DIR, 'fixtures', name)

const NUMERIC_STACK = 'ui-monospace'
const PROSE_STACK = 'ui-sans-serif'

/**
 * Resolves a custom property the way the page does, through a probe element, and returns the
 * `rgb()` string the browser would paint. Comparing two browser values instead of hand-parsing
 * the token matters here: the build minifies `#ffffff` down to `#fff`, so a hex parser written
 * against the source notation goes red on a correct page.
 */
function resolveColourOnPage(page: Page, property: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.setProperty('background-color', `var(${name})`)
    document.body.append(probe)
    const resolved = getComputedStyle(probe).backgroundColor
    probe.remove()
    return resolved
  }, property)
}

/**
 * A used track list is `Npx` per column, which is the proof the `fr` split actually laid out.
 * Parsed strictly: a token that is not pixels throws instead of becoming NaN, because a NaN
 * comparison only ever fails — it never explains itself.
 */
function trackWidths(tracks: string): number[] {
  return tracks
    .trim()
    .split(/\s+/)
    .map((token) => {
      const match = /^([\d.]+)px$/.exec(token)
      if (match?.[1] === undefined) throw new Error(`grid track "${token}" is not resolved to px`)
      return Number.parseFloat(match[1])
    })
}

async function openSampleWorkspace(page: Page): Promise<void> {
  await page.goto(at('/import?unified=1'))
  await page.getByRole('button', { name: 'Try the sample file' }).click()
  await page.getByRole('region', { name: 'Import summary' }).filter({ hasText: '30 records' }).waitFor()
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await page.getByRole('heading', { level: 1, name: 'Cleaning workspace' }).waitFor()
}

async function openFixtureWorkspace(page: Page, file: string, records: string): Promise<void> {
  await page.goto(at('/clean'))
  await page.getByRole('button', { name: 'Import' }).click()
  await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(fixture(file))
  await page.getByRole('region', { name: 'Import summary' }).filter({ hasText: records }).waitFor()
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await page.getByRole('heading', { level: 1, name: 'Cleaning workspace' }).waitFor()
}

function region(page: Page, name: string) {
  return page.getByRole('region', { name })
}

/** The grid host is the direct parent of the data panel; `styles.tracks` is only set once the
 *  wide variant applies, which is what separates the two layouts. */
function hostStyles(page: Page) {
  return region(page, 'Data table').evaluate((el) => {
    const host = el.parentElement as HTMLElement
    const controls = host.querySelector('[aria-label="Cleaning controls"]') as HTMLElement
    return {
      display: getComputedStyle(host).display,
      gap: getComputedStyle(host).gap,
      tracks: getComputedStyle(host).gridTemplateColumns,
      tableOverflowY: getComputedStyle(el).overflowY,
      tableMaxHeight: getComputedStyle(el).maxHeight,
      controlOverflowY: getComputedStyle(controls).overflowY,
      controlMaxHeight: getComputedStyle(controls).maxHeight,
    }
  })
}

async function scrollTo(page: Page, name: string, top: number): Promise<number> {
  return region(page, name).evaluate(
    (el, value) => {
      el.scrollTop = value
      return el.scrollTop
    },
    top,
  )
}

test.describe('cleaning workspace layout at the wide breakpoint', () => {
  test('stacks in DOM order at 1199 px and splits 65/35 at 1200 px', async ({ page }) => {
    await page.setViewportSize({ width: 1199, height: 900 })
    await openSampleWorkspace(page)

    await expect.poll(() => hostStyles(page)).toMatchObject({ display: 'flex', tracks: 'none' })
    const narrowData = await region(page, 'Data table').boundingBox()
    const narrowControls = await region(page, 'Cleaning controls').boundingBox()

    // Stacked, in the order the panels already had: controls first, table underneath.
    expect(narrowControls!.x).toBeCloseTo(narrowData!.x, 0)
    expect(Math.abs(narrowControls!.width - narrowData!.width)).toBeLessThan(1)
    expect(narrowControls!.y + narrowControls!.height).toBeLessThanOrEqual(narrowData!.y)

    await page.setViewportSize({ width: 1200, height: 900 })
    await expect.poll(async () => (await hostStyles(page)).display).toBe('grid')
    const wideData = await region(page, 'Data table').boundingBox()
    const wideControls = await region(page, 'Cleaning controls').boundingBox()
    const styles = await hostStyles(page)
    expect(styles.display).toBe('grid')
    expect(styles.gap).toBe('24px')

    // Side by side, table on the left, and the two tracks carry the 65/35 split.
    expect(wideData!.y).toBeCloseTo(wideControls!.y, 0)
    expect(wideData!.x).toBeLessThan(wideControls!.x)
    expect(Math.abs(wideData!.width / wideControls!.width - 65 / 35)).toBeLessThan(0.01)
    const tracks = trackWidths(styles.tracks)
    expect(tracks).toHaveLength(2)
    expect(Math.abs(tracks[0]! - wideData!.width)).toBeLessThan(1)
    expect(Math.abs(tracks[1]! - wideControls!.width)).toBeLessThan(1)

    // Each panel owns its own scrollport instead of growing the page.
    expect(styles.tableOverflowY).toBe('auto')
    expect(styles.controlOverflowY).toBe('auto')
    expect(styles.tableMaxHeight).not.toBe('none')
    expect(styles.controlMaxHeight).not.toBe('none')

    // A grid track, not a fixed prose measure: the table keeps growing with the viewport.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => (await region(page, 'Data table').boundingBox())?.width ?? 0).toBeGreaterThan(
      wideData!.width,
    )
    const fullData = await region(page, 'Data table').boundingBox()
    expect(fullData!.width).toBeGreaterThan(wideData!.width)
    expect(fullData!.width).toBeGreaterThan(672)
  })

  test('the two panels scroll independently', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openSampleWorkspace(page)

    const controls = region(page, 'Cleaning controls')
    const table = region(page, 'Imported data rows')
    expect(await controls.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100)
    expect(await table.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100)

    expect(await scrollTo(page, 'Cleaning controls', 240)).toBe(240)
    expect(await region(page, 'Data table').evaluate((el) => el.scrollTop)).toBe(0)
    expect(await table.evaluate((el) => el.scrollTop)).toBe(0)

    expect(await scrollTo(page, 'Imported data rows', 200)).toBe(200)
    expect(await controls.evaluate((el) => el.scrollTop)).toBe(240)
    expect(await region(page, 'Cleaning controls').evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(
      await region(page, 'Data table').evaluate((el) => el.getBoundingClientRect().top),
      0,
    )
  })

  test('the table header stays pinned while its rows scroll past it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openSampleWorkspace(page)

    const table = region(page, 'Imported data rows')
    const head = table.locator('thead th').first()
    const headStyle = await head.evaluate((el) => {
      const style = getComputedStyle(el)
      return { position: style.position, top: style.top, background: style.backgroundColor }
    })
    expect(headStyle.position).toBe('sticky')
    expect(headStyle.top).toBe('0px')
    // An opaque header is what stops rows showing through the pinned cells.
    expect(headStyle.background).not.toBe('rgba(0, 0, 0, 0)')

    expect(await scrollTo(page, 'Imported data rows', 120)).toBe(120)
    const at120 = await head.evaluate((el) => ({
      headGap: el.getBoundingClientRect().top - (el.closest('[role="region"]') as HTMLElement).getBoundingClientRect().top,
      firstRow: (el.closest('table')!.querySelector('tbody td') as HTMLElement).getBoundingClientRect().top - el.getBoundingClientRect().top,
    }))
    // Only the 1 px region border separates the pinned header from the top of its scrollport.
    expect(Math.abs(at120.headGap - 1)).toBeLessThanOrEqual(1)
    // The first row has scrolled up behind the header instead of carrying it along.
    expect(at120.firstRow).toBeLessThan(0)

    const before = (await head.boundingBox())!.y
    expect(await scrollTo(page, 'Imported data rows', 400)).toBe(400)
    const after = (await head.boundingBox())!.y
    expect(Math.abs(before - after)).toBeLessThan(1)
    const firstRowTop = await table.evaluate((el) => (el.querySelector('tbody td') as HTMLElement).getBoundingClientRect().top)
    expect(firstRowTop).toBeLessThan(after - 100)
  })
})

test.describe('data grid typography', () => {
  test('numeric columns are right-aligned tabular monospace and mixed columns are not', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openFixtureWorkspace(page, 'inventory-messy.csv', '4 records')

    const cells = await region(page, 'Imported data rows').evaluate((root) =>
      [...root.querySelectorAll('tbody tr')].map((row) =>
        [...row.querySelectorAll('td')].map((cell) => {
          const style = getComputedStyle(cell)
          const comma = style.fontFamily.indexOf(',')
          return {
            align: style.textAlign,
            variant: style.fontVariantNumeric,
            stack: style.fontFamily.slice(0, comma === -1 ? undefined : comma),
          }
        }),
      ),
    )

    // sku mixes digits with "SKU-0001234567890123", so it stays prose and left-aligned; qty has an
    // empty cell, which the rule skips rather than treating as a failure.
    const prose = ['start', 'normal', PROSE_STACK] as const
    const numeric = ['end', 'tabular-nums', NUMERIC_STACK] as const
    for (const row of cells) {
      expect(row.map((cell) => [cell.align, cell.variant, cell.stack])).toStrictEqual([
        [...prose],
        [...prose],
        [...numeric],
        [...numeric],
        [...prose],
      ])
    }
    expect(cells).toHaveLength(4)
  })

  test('rows alternate between the two surface tokens', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openFixtureWorkspace(page, 'inventory-messy.csv', '4 records')

    const backgrounds = await region(page, 'Imported data rows').evaluate((root) =>
      [...root.querySelectorAll('tbody tr')].map((row) => getComputedStyle(row).backgroundColor),
    )
    const surface = await resolveColourOnPage(page, '--cs-surface')
    const muted = await resolveColourOnPage(page, '--cs-surface-muted')
    // The two stripes must be two different tokens, or the assertion below is a tautology.
    expect(surface).not.toBe(muted)

    expect(backgrounds).toHaveLength(4)
    expect(backgrounds).toStrictEqual([surface, muted, surface, muted])
  })

  test('leading zeros, long identifiers and surrounding spaces render exactly as parsed', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openFixtureWorkspace(page, 'leading-zeros-long-ids.csv', '3 records')

    const rows = await region(page, 'Imported data rows').evaluate((root) =>
      [...root.querySelectorAll('tbody tr')].map((row) =>
        [...row.querySelectorAll('td')].map((cell) => cell.textContent),
      ),
    )
    expect(rows).toStrictEqual([
      ['007', '000123', '10'],
      ['012', '000456', '20'],
      ['900719925474099312345', '123456789012345678901234567890', '30'],
    ])

    await page.goto(at('/clean'))
    await page.getByRole('button', { name: 'Import' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('inventory-messy.csv'))
    await page.getByRole('region', { name: 'Import summary' }).filter({ hasText: '4 records' }).waitFor()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await page.getByRole('heading', { level: 1, name: 'Cleaning workspace' }).waitFor()
    const spaced = await region(page, 'Imported data rows')
      .locator('tbody tr')
      .first()
      .locator('td')
      .nth(1)
      .evaluate((cell) => cell.textContent)
    expect(spaced).toBe(' Widget ')
  })
})
