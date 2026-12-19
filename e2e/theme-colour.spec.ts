import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

/**
 * T9: the theme contract, measured in the browser.
 *
 * Unit tests cannot cover this file's claims: the Vitest config runs with `css: false`, so a
 * component test never resolves a colour. Everything here is read back from Chromium through
 * `getComputedStyle`, and every expected value is resolved through a probe element rather than
 * compared as a hex string, so a token that is declared but never reaches an element still fails.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CSS_SOURCE = readFileSync(join(ROOT, 'src', 'index.css'), 'utf8')

/** The key owned by src/ui/theme/useTheme.ts and mirrored by the anti-flash script in index.html. */
const THEME_KEY = 'tabelform:theme:v1'

const THEMES = ['light', 'dark'] as const
type Theme = (typeof THEMES)[number]

type CssProperty = 'color' | 'background-color' | 'border-top-color' | 'outline-color'
type Colour = { r: number; g: number; b: number }

const SKIP_LINK = 'a[href="#main"]'
const DATA_TABLE = 'section[aria-labelledby="data-heading"] table tbody tr'
const RECIPE_SEED_ID = 'recipe-e2e-theme-colour'
const RECIPE_SEED_NAME = 'Theme recipe'

/** Every `--cs-*` name mentioned anywhere in the stylesheet, sorted for a stable census. */
function referencedTokenNames(): string[] {
  const names = new Set<string>()
  for (const match of CSS_SOURCE.matchAll(/--cs-[a-z0-9-]+/g)) {
    const name = match[0]
    if (name !== undefined) names.add(name)
  }
  return [...names].sort()
}

function themeBlock(theme: Theme): string {
  const marker = `:root[data-theme="${theme}"] {`
  const start = CSS_SOURCE.indexOf(marker)
  if (start === -1) throw new Error(`src/index.css has no "${marker}" block`)
  const open = start + marker.length - 1
  const close = CSS_SOURCE.indexOf('}', open)
  if (close === -1) throw new Error(`unterminated "${marker}" block in src/index.css`)
  return CSS_SOURCE.slice(open + 1, close)
}

/** The literal declarations of a theme block, as authored. This is the oracle for the browser. */
function declaredColours(theme: Theme): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of themeBlock(theme).split('\n')) {
    const match = /^\s*(--cs-[a-z0-9-]+)\s*:\s*(\S+)\s*;$/.exec(line)
    const name = match?.[1]
    const value = match?.[2]
    if (name !== undefined && value !== undefined) out.set(name, value)
  }
  return out
}

/** The D7 density block: one declaration shared by both themes, read the same way as a colour block. */
function staticBlock(): string {
  const marker = '@theme static {'
  const start = CSS_SOURCE.indexOf(marker)
  if (start === -1) throw new Error('src/index.css has no "@theme static" block')
  const open = start + marker.length - 1
  const close = CSS_SOURCE.indexOf('}', open)
  if (close === -1) throw new Error('unterminated "@theme static" block in src/index.css')
  return CSS_SOURCE.slice(open + 1, close)
}

function declaredSizes(): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of staticBlock().split('\n')) {
    const match = /^\s*(--cs-[a-z0-9-]+)\s*:\s*(\S+)\s*;$/.exec(line)
    const name = match?.[1]
    const value = match?.[2]
    if (name !== undefined && value !== undefined) out.set(name, value)
  }
  return out
}

const TOKEN_NAMES = referencedTokenNames()
const DECLARATIONS: Record<Theme, Map<string, string>> = {
  light: declaredColours('light'),
  dark: declaredColours('dark'),
}

/**
 * Density is theme-independent by decision (D7), so these seven names are declared once in the
 * `@theme static` block rather than twice in the colour blocks. They are their own population with
 * their own resolution test, which keeps the colour census over every other `--cs-*` name intact.
 */
const SIZE_TOKEN_NAMES: readonly string[] = [
  '--cs-row-height-compact',
  '--cs-row-height-normal',
  '--cs-cell-pad-x',
  '--cs-cell-pad-y',
  '--cs-control-h-compact',
  '--cs-control-h-normal',
  '--cs-gap-panel',
]
const SIZES = declaredSizes()
const COLOUR_TOKEN_NAMES = TOKEN_NAMES.filter((name) => !SIZE_TOKEN_NAMES.includes(name))

function parseRgb(serialised: string): Colour {
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(serialised.trim())
  const channels = match?.slice(1, 4).map(Number) ?? []
  if (channels.length !== 3 || channels.some((value) => !Number.isFinite(value))) {
    throw new Error(`browser did not serialise "${serialised}" as rgb()`)
  }
  const [r = -1, g = -1, b = -1] = channels
  return { r, g, b }
}

/**
 * The production bundle minifies colours, so a `#ffffff` declaration is served as `#fff`.
 * Expanding the shorthand is semantics-preserving, which keeps an equality test exact.
 */
function normaliseHex(value: string): string {
  const trimmed = value.trim().toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(trimmed)
  const [r, g, b] = [short?.[1], short?.[2], short?.[3]]
  if (r === undefined || g === undefined || b === undefined) return trimmed
  return `#${r}${r}${g}${g}${b}${b}`
}

function hexToRgb(hex: string): Colour {
  const digits = /^#([0-9a-f]{6})$/i.exec(normaliseHex(hex))?.[1]
  if (digits === undefined) throw new Error(`src/index.css token value is not a 6-digit hex: ${hex}`)
  return {
    r: Number.parseInt(digits.slice(0, 2), 16),
    g: Number.parseInt(digits.slice(2, 4), 16),
    b: Number.parseInt(digits.slice(4, 6), 16),
  }
}

function channelLuminance(channel: number): number {
  const scaled = channel / 255
  return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
}

function luminance(colour: Colour): number {
  return (
    0.2126 * channelLuminance(colour.r) +
    0.7152 * channelLuminance(colour.g) +
    0.0722 * channelLuminance(colour.b)
  )
}

/** WCAG 2.1 relative-luminance ratio, 1..21, from two browser-resolved colours. */
function contrastRatio(a: Colour, b: Colour): number {
  const lighter = Math.max(luminance(a), luminance(b))
  const darker = Math.min(luminance(a), luminance(b))
  return (lighter + 0.05) / (darker + 0.05)
}

function sameColour(a: Colour, b: Colour): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b
}

/** Resolves each requested token through a throwaway element, so no colour is matched as text. */
async function probeColours(
  page: Page,
  requests: { token: string; property: CssProperty }[],
): Promise<Map<string, Colour>> {
  const serialised = await page.evaluate((entries) => {
    const probe = document.createElement('div')
    probe.style.position = 'fixed'
    probe.style.top = '-9999px'
    probe.style.left = '-9999px'
    document.body.appendChild(probe)
    const out: Record<string, string> = {}
    for (const entry of entries) {
      probe.style.setProperty(entry.property, `var(${entry.token})`)
      out[`${entry.token}|${entry.property}`] = getComputedStyle(probe).getPropertyValue(
        entry.property,
      )
    }
    probe.remove()
    return out
  }, requests)

  const resolved = new Map<string, Colour>()
  for (const [key, value] of Object.entries(serialised)) {
    resolved.set(key, parseRgb(value))
  }
  return resolved
}

function probeKey(token: string, property: CssProperty): string {
  return `${token}|${property}`
}

async function readElementColour(
  locator: Locator,
  property: CssProperty,
): Promise<Colour> {
  const serialised = await locator.evaluate(
    (element, prop) => getComputedStyle(element).getPropertyValue(prop),
    property,
  )
  return parseRgb(serialised)
}

async function openThemed(page: Page, theme: Theme, route = '/'): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value)
    },
    [THEME_KEY, theme] as const,
  )
  await page.goto(at(route))
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
}

type RouteKey = 'shell' | 'clean' | 'recipes'

async function prepare(page: Page, route: RouteKey): Promise<void> {
  if (route === 'shell') return
  if (route === 'clean') {
    await page.goto(at('/import?unified=1'))
    await page.getByRole('button', { name: 'Try the sample file' }).click()
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('30 records')
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Cleaning workspace' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Formula-like values found' })).toBeVisible()
    return
  }
  await page.goto(at('/recipes'))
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
    [RECIPE_SEED_ID, RECIPE_SEED_NAME] as const,
  )
  await page.goto(at('/recipes'))
  await expect(page.getByRole('heading', { level: 2, name: RECIPE_SEED_NAME })).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText(/This cannot be undone\./)).toBeVisible()
}

type Subject = {
  label: string
  category: string
  route: RouteKey
  token: string
  property: CssProperty
  locate: (page: Page) => Locator
  needsFirstTab?: boolean
}

/** The fixed set named by the prompt, plus the token-backed surfaces T2 and T8 introduce. */
const SUBJECTS: readonly Subject[] = [
  {
    label: 'body',
    category: 'page background',
    route: 'shell',
    token: '--cs-background',
    property: 'background-color',
    locate: (page) => page.locator('body'),
  },
  {
    label: 'header',
    category: 'card surface',
    route: 'shell',
    token: '--cs-surface',
    property: 'background-color',
    locate: (page) => page.locator('header'),
  },
  {
    label: SKIP_LINK,
    category: 'primary/brand control fill',
    route: 'shell',
    token: '--cs-brand',
    property: 'background-color',
    locate: (page) => page.locator(SKIP_LINK),
  },
  {
    label: SKIP_LINK,
    category: 'primary/brand control text',
    route: 'shell',
    token: '--cs-on-brand',
    property: 'color',
    locate: (page) => page.locator(SKIP_LINK),
  },
  {
    label: `${SKIP_LINK}:focus-visible`,
    category: 'focus ring',
    route: 'shell',
    token: '--cs-focus',
    property: 'outline-color',
    locate: (page) => page.locator(SKIP_LINK),
    needsFirstTab: true,
  },
  {
    label: 'recipes > Delete',
    category: 'danger text',
    route: 'recipes',
    token: '--cs-danger',
    property: 'color',
    locate: (page) => page.getByRole('button', { name: 'Delete', exact: true }),
  },
  {
    label: 'recipes > delete confirm',
    category: 'danger panel surface',
    route: 'recipes',
    token: '--cs-danger-soft',
    property: 'background-color',
    locate: (page) => page.getByText(/This cannot be undone\./).locator('xpath=..'),
  },
  {
    label: 'clean > formula badge',
    category: 'warning badge text',
    route: 'clean',
    token: '--cs-warning',
    property: 'color',
    locate: (page) => page.locator('section[aria-labelledby="formula-heading"] h3'),
  },
  {
    label: 'clean > formula badge',
    category: 'warning badge fill',
    route: 'clean',
    token: '--cs-warning-soft',
    property: 'background-color',
    locate: (page) => page.locator('section[aria-labelledby="formula-heading"]'),
  },
  {
    label: 'clean > formula badge',
    category: 'warning badge border',
    route: 'clean',
    token: '--cs-warning-border-mid',
    property: 'border-top-color',
    locate: (page) => page.locator('section[aria-labelledby="formula-heading"]'),
  },
]

/** Text roles against the surfaces those roles actually sit on. 4.5:1 is the WCAG 2.1 AA body floor. */
const TEXT_PAIRS: readonly (readonly [string, string])[] = [
  ['--cs-text-primary', '--cs-background'],
  ['--cs-text-primary', '--cs-surface'],
  ['--cs-text-primary', '--cs-surface-muted'],
  ['--cs-text-primary', '--cs-brand-soft'],
  ['--cs-text-primary', '--cs-selected'],
  ['--cs-text-secondary', '--cs-background'],
  ['--cs-text-secondary', '--cs-surface'],
  ['--cs-text-secondary', '--cs-surface-muted'],
  ['--cs-on-brand', '--cs-brand'],
  ['--cs-on-brand', '--cs-brand-hover'],
  ['--cs-selected-text', '--cs-selected'],
  ['--cs-brand', '--cs-background'],
  ['--cs-brand', '--cs-surface'],
  ['--cs-danger', '--cs-background'],
  ['--cs-danger', '--cs-surface'],
  ['--cs-danger', '--cs-danger-soft'],
  ['--cs-warning', '--cs-surface'],
  ['--cs-warning', '--cs-warning-soft'],
  ['--cs-success', '--cs-surface'],
  ['--cs-success', '--cs-success-soft'],
  ['--cs-info', '--cs-surface'],
  ['--cs-info', '--cs-info-soft'],
  ['--cs-disabled-text', '--cs-disabled-surface'],
]

/** The focus indicator is non-text content, so 3:1 is the applicable floor. */
const FOCUS_PAIRS: readonly string[] = ['--cs-background', '--cs-surface', '--cs-surface-muted']

test.describe('--cs-* token resolution', () => {
  test('the colour and density populations partition every referenced token', () => {
    expect(TOKEN_NAMES.length, 'the token census found nothing in src/index.css').toBeGreaterThan(0)
    expect(
      COLOUR_TOKEN_NAMES.length,
      'the colour census found nothing in src/index.css',
    ).toBeGreaterThan(0)
    expect(
      SIZE_TOKEN_NAMES.filter((name) => !TOKEN_NAMES.includes(name)),
      'a density token is listed but referenced nowhere in src/index.css',
    ).toEqual([])
    expect(
      SIZE_TOKEN_NAMES.filter((name) => DECLARATIONS.light.has(name) || DECLARATIONS.dark.has(name)),
      'a density token is also declared in a colour block, so the split proves nothing',
    ).toEqual([])
    expect(
      SIZE_TOKEN_NAMES.filter((name) => SIZES.get(name) === undefined),
      'a density token is not declared in the @theme static block',
    ).toEqual([])
    expect(
      [...SIZES.keys()].sort(),
      'the @theme static block declares a --cs-* name the spec does not track',
    ).toEqual([...SIZE_TOKEN_NAMES].sort())
    expect(
      TOKEN_NAMES.length - COLOUR_TOKEN_NAMES.length,
      'the two populations do not add up to the full census',
    ).toBe(SIZE_TOKEN_NAMES.length)
  })

  for (const theme of THEMES) {
    test(`every token resolves on <html> and matches its declaration (${theme})`, async ({
      page,
    }) => {
      expect(
        COLOUR_TOKEN_NAMES.length,
        'the colour census found nothing in src/index.css',
      ).toBeGreaterThan(0)
      await openThemed(page, theme)
      const resolved = await page.evaluate((names: string[]) => {
        const styles = getComputedStyle(document.documentElement)
        const out: Record<string, string> = {}
        for (const name of names) out[name] = styles.getPropertyValue(name).trim()
        return out
      }, COLOUR_TOKEN_NAMES)

      for (const name of COLOUR_TOKEN_NAMES) {
        const declared = DECLARATIONS[theme].get(name)
        expect(
          declared,
          `${name} is referenced in src/index.css but not declared in the ${theme} block`,
        ).not.toBeUndefined()
        const value = resolved[name]
        expect(value, `${name} resolves to nothing in the ${theme} theme`).toBeTruthy()
        if (value === undefined || declared === undefined) continue
        expect(
          normaliseHex(value),
          `${name} resolves to "${value}" in ${theme}, not its declaration "${declared}"`,
        ).toBe(normaliseHex(declared))
      }
    })
  }

  for (const theme of THEMES) {
    test(`every density token resolves on <html> to its single declaration (${theme})`, async ({
      page,
    }) => {
      await openThemed(page, theme)
      const resolved = await page.evaluate((names: string[]) => {
        const styles = getComputedStyle(document.documentElement)
        const out: Record<string, string> = {}
        for (const name of names) out[name] = styles.getPropertyValue(name).trim()
        return out
      }, [...SIZE_TOKEN_NAMES])

      for (const name of SIZE_TOKEN_NAMES) {
        const declared = SIZES.get(name)
        expect(declared, `${name} has no @theme static declaration`).toBeTruthy()
        const value = resolved[name]
        expect(value, `${name} resolves to nothing in the ${theme} theme`).toBeTruthy()
        expect(value, `${name} resolves to "${value}" in ${theme}, not its declaration "${declared}"`)
          .toBe(declared)
      }
    })
  }
})

test.describe('token-backed elements', () => {
  test('each element uses its token value and the themes diverge where declared', async ({
    page,
    context,
  }) => {
    type Measured = { element: Colour; probe: Colour }
    const measured = new Map<Theme, Map<string, Measured>>()
    const printed: string[] = []

    for (const theme of THEMES) {
      const target = theme === 'light' ? page : await context.newPage()
      await openThemed(target, theme)
      const perTheme = new Map<string, Measured>()
      const prepared = new Set<RouteKey>()
      const requests: { token: string; property: CssProperty }[] = []
      for (const subject of SUBJECTS) {
        const key = probeKey(subject.token, subject.property)
        if (!requests.some((request) => probeKey(request.token, request.property) === key)) {
          requests.push({ token: subject.token, property: subject.property })
        }
      }
      const probes = await probeColours(target, requests)

      for (const subject of SUBJECTS) {
        if (!prepared.has(subject.route)) {
          await prepare(target, subject.route)
          prepared.add(subject.route)
        }
        const locator = subject.locate(target)
        if (subject.needsFirstTab === true) {
          await target.keyboard.press('Tab')
          const focusedHref = await target.evaluate(() => {
            const active = document.activeElement
            return active instanceof HTMLAnchorElement ? active.getAttribute('href') : null
          })
          expect(
            focusedHref,
            'the first Tab stop must be the skip link, otherwise :focus-visible cannot be read',
          ).toBe('#main')
        }
        const elementColour = await readElementColour(locator, subject.property)
        const probe = probes.get(probeKey(subject.token, subject.property))
        expect(
          probe,
          `no probe value was read for ${subject.token} on ${subject.property}`,
        ).not.toBeUndefined()
        perTheme.set(subject.category, {
          element: elementColour,
          probe: probe ?? { r: -1, g: -1, b: -1 },
        })
        printed.push(
          `[${theme}] ${subject.category.padEnd(26)} ${subject.property.padEnd(16)} ` +
            `= ${subject.token.padEnd(24)} element rgb(${elementColour.r}, ${elementColour.g}, ${elementColour.b}) ` +
            `probe rgb(${probe?.r ?? -1}, ${probe?.g ?? -1}, ${probe?.b ?? -1})`,
        )
      }
      measured.set(theme, perTheme)
      if (target !== page) await target.close()
    }

    console.log('T9(b) computed colours, resolved through a probe element:')
    console.log(printed.join('\n'))

    for (const subject of SUBJECTS) {
      const light = measured.get('light')?.get(subject.category)
      const dark = measured.get('dark')?.get(subject.category)
      expect(light, `no light measurement for ${subject.category}`).toBeDefined()
      expect(dark, `no dark measurement for ${subject.category}`).toBeDefined()

      for (const [theme, value] of [
        ['light', light],
        ['dark', dark],
      ] as const) {
        if (value === undefined) continue
        expect(
          sameColour(value.element, value.probe),
          `${subject.category} in ${theme} renders rgb(${value.element.r}, ${value.element.g}, ${value.element.b}) ` +
            `but ${subject.token} resolves to rgb(${value.probe.r}, ${value.probe.g}, ${value.probe.b})`,
        ).toBe(true)
        const declared = DECLARATIONS[theme].get(subject.token)
        if (declared !== undefined) {
          expect(
            sameColour(value.probe, hexToRgb(declared)),
            `${subject.token} (${theme}) resolves to rgb(${value.probe.r}, ${value.probe.g}, ${value.probe.b}) ` +
              `instead of its declared ${declared}`,
          ).toBe(true)
        }
      }

      const declaredDiffer =
        DECLARATIONS.light.get(subject.token) !== DECLARATIONS.dark.get(subject.token)
      const renderedDiffer =
        light !== undefined && dark !== undefined && !sameColour(light.element, dark.element)
      expect(
        renderedDiffer,
        `${subject.category}: ${subject.token} declares light ${DECLARATIONS.light.get(subject.token)} / ` +
          `dark ${DECLARATIONS.dark.get(subject.token)}, so the rendered colours must ` +
          `${declaredDiffer ? 'differ' : 'be identical'}`,
      ).toBe(declaredDiffer)
    }
  })

  test('tokens that are declared differently per theme resolve differently', async ({ page }) => {
    const values = new Map<Theme, Record<string, string>>()
    for (const theme of THEMES) {
      await openThemed(page, theme)
      values.set(
        theme,
        await page.evaluate((names: string[]) => {
          const styles = getComputedStyle(document.documentElement)
          const out: Record<string, string> = {}
          for (const name of names) out[name] = styles.getPropertyValue(name).trim()
          return out
        }, TOKEN_NAMES),
      )
    }

    const light = values.get('light') ?? {}
    const dark = values.get('dark') ?? {}
    const identical: string[] = []
    for (const name of TOKEN_NAMES) {
      expect(light[name], `${name} resolves to nothing in the light theme`).toBeTruthy()
      expect(dark[name], `${name} resolves to nothing in the dark theme`).toBeTruthy()
      const declaredDiffer = DECLARATIONS.light.get(name) !== DECLARATIONS.dark.get(name)
      const resolvedDiffer = light[name] !== dark[name]
      if (!declaredDiffer && !resolvedDiffer) identical.push(name)
      expect(
        resolvedDiffer,
        `${name} is declared light ${DECLARATIONS.light.get(name)} / dark ${DECLARATIONS.dark.get(name)} ` +
          `but resolves to light ${light[name]} / dark ${dark[name]}`,
      ).toBe(declaredDiffer)
    }
    console.log(
      `T9(b) tokens whose light and dark declarations are identical (none expected): ` +
        `${identical.length === 0 ? 'none' : identical.join(', ')}`,
    )
  })
})

test.describe('computed contrast', () => {
  for (const theme of THEMES) {
    test(`text and surface pairs reach 4.5:1 (${theme})`, async ({ page }) => {
      await openThemed(page, theme)
      const tokens = [...new Set(TEXT_PAIRS.flat())]
      const probes = await probeColours(
        page,
        tokens.map((token) => ({ token, property: 'color' as CssProperty })),
      )
      const lines: string[] = []
      for (const [foreground, background] of TEXT_PAIRS) {
        const fg = probes.get(probeKey(foreground, 'color'))
        const bg = probes.get(probeKey(background, 'color'))
        expect(fg, `no probe colour for ${foreground}`).toBeDefined()
        expect(bg, `no probe colour for ${background}`).toBeDefined()
        if (fg === undefined || bg === undefined) continue
        const ratio = contrastRatio(fg, bg)
        lines.push(
          `${foreground} on ${background} = ${ratio.toFixed(2)}:1 ` +
            `(rgb(${fg.r}, ${fg.g}, ${fg.b}) on rgb(${bg.r}, ${bg.g}, ${bg.b}))`,
        )
        expect(ratio, `${foreground} on ${background} is only ${ratio.toFixed(2)}:1 in ${theme}`).toBeGreaterThanOrEqual(
          4.5,
        )
      }
      console.log(`T9(c) ${theme} contrast, computed from browser values:`)
      console.log(lines.join('\n'))
    })

    test(`the focus indicator reaches 3:1 against every surface (${theme})`, async ({ page }) => {
      await openThemed(page, theme)
      const probes = await probeColours(page, [
        { token: '--cs-focus', property: 'color' },
        ...FOCUS_PAIRS.map((token) => ({ token, property: 'color' as CssProperty })),
      ])
      const focus = probes.get(probeKey('--cs-focus', 'color'))
      expect(focus, 'no probe colour for --cs-focus').toBeDefined()
      const lines: string[] = []
      for (const surface of FOCUS_PAIRS) {
        const background = probes.get(probeKey(surface, 'color'))
        expect(background, `no probe colour for ${surface}`).toBeDefined()
        if (focus === undefined || background === undefined) continue
        const ratio = contrastRatio(focus, background)
        lines.push(`--cs-focus on ${surface} = ${ratio.toFixed(2)}:1`)
        expect(
          ratio,
          `--cs-focus against ${surface} is only ${ratio.toFixed(2)}:1 in ${theme}`,
        ).toBeGreaterThanOrEqual(3)
      }
      console.log(`T9(c) ${theme} focus-indicator contrast:`)
      console.log(lines.join('\n'))
    })

    test(`zebra rows are token surfaces and their text still reaches 4.5:1 (${theme})`, async ({
      page,
    }) => {
      await openThemed(page, theme, '/import')
      await prepare(page, 'clean')
      const probes = await probeColours(page, [
        { token: '--cs-surface', property: 'background-color' },
        { token: '--cs-surface-muted', property: 'background-color' },
        { token: '--cs-text-primary', property: 'color' },
        { token: '--cs-text-secondary', property: 'color' },
      ])
      const stripeBackgrounds = [
        probes.get(probeKey('--cs-surface', 'background-color')),
        probes.get(probeKey('--cs-surface-muted', 'background-color')),
      ]
      expect(stripeBackgrounds.every((value) => value !== undefined), 'missing stripe tokens').toBe(
        true,
      )
      if (stripeBackgrounds.some((value) => value === undefined)) return

      /**
       * BEHAVIOR section 11 stripes the row, not the cell: a `td` is transparent and shows its
       * `tr` through, so the painted surface is the cell's own background only when it is opaque.
       */
      const rows = await page.evaluate((selector: string) => {
        return Array.from(document.querySelectorAll(selector))
          .map((row) => {
            const cell = row.querySelector('td')
            if (cell === null) return null
            const rowSurface = getComputedStyle(row).backgroundColor
            const cellSurface = getComputedStyle(cell).backgroundColor
            const painted = cellSurface === 'rgba(0, 0, 0, 0)' ? rowSurface : cellSurface
            return { rowSurface, painted, colour: getComputedStyle(cell).color }
          })
          .filter(
            (row): row is { rowSurface: string; painted: string; colour: string } => row !== null,
          )
      }, DATA_TABLE)

      expect(rows.length, 'the data grid rendered no rows to measure').toBeGreaterThan(1)
      const distinct = new Set(rows.map((row) => row.rowSurface))
      expect(
        distinct.size,
        `the grid rows do not alternate surfaces, every row is ${rows[0]?.rowSurface}`,
      ).toBeGreaterThanOrEqual(2)

      const lines: string[] = []
      for (const row of rows) {
        const background = parseRgb(row.painted)
        const colour = parseRgb(row.colour)
        const matchesATokenSurface = stripeBackgrounds.some(
          (value) => value !== undefined && sameColour(background, value),
        )
        expect(
          matchesATokenSurface,
          `a table row surface (${row.painted}) is not a token surface`,
        ).toBe(true)
        const ratio = contrastRatio(colour, background)
        lines.push(`row rgb(${colour.r}, ${colour.g}, ${colour.b}) on ${row.painted} = ${ratio.toFixed(2)}:1`)
        expect(ratio, `table text against its stripe is only ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          4.5,
        )
      }
      console.log(
        `T9(c) ${theme} striped rows (${rows.length} measured, ${distinct.size} row surfaces: ${[
          ...distinct,
        ].join(' / ')}):`,
      )
      console.log(lines.slice(0, 4).join('\n'))
    })
  }
})
