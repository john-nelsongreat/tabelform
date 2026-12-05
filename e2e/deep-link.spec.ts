import { expect, test, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at, MOUNT_PATH } from '../mount-path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FALLBACK_FILE = join(ROOT, 'dist', '404.html')
const FALLBACK_KEY = 'tabelform:deep-link:v1'
const MOUNT = `${MOUNT_PATH}/`

function readFallback(): string {
  if (!existsSync(FALLBACK_FILE)) {
    throw new Error('dist/404.html is missing — the build did not ship the static-host fallback.')
  }
  return readFileSync(FALLBACK_FILE, 'utf8')
}

// `vite preview` rewrites unknown paths to index.html by itself, so nothing in this suite would
// exercise the path GitHub Pages actually takes. The handler answers a deep path with the built
// dist/404.html bytes at status 404 — what john-nelsongreat.github.io/tabelform/<route> returns —
// and lets the mount point and its bundles reach the real server.
async function serveLikeStaticHost(page: Page): Promise<void> {
  const fallback = readFallback()
  await page.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === MOUNT || pathname === MOUNT_PATH || pathname.startsWith(`${MOUNT_PATH}/assets/`)) {
      return route.fallback()
    }
    return route.fulfill({ status: 404, contentType: 'text/html; charset=utf-8', body: fallback })
  })
}

test('the shipped fallback and the app hand off on the same key', () => {
  const fallback = readFallback()
  const entry = readFileSync(join(ROOT, 'src', 'main.tsx'), 'utf8')
  expect(fallback).toContain(`'${FALLBACK_KEY}'`)
  expect(fallback).toContain(`var MOUNT = '${MOUNT}'`)
  expect(entry).toContain(`'${FALLBACK_KEY}'`)
})

test('a deep link served as 404 lands on the requested route with its query and hash', async ({ page }) => {
  await serveLikeStaticHost(page)
  await page.goto(at('/recipes?tab=history#saved'))

  await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible()
  await expect(page).toHaveURL(`${MOUNT}recipes?tab=history#saved`)
})

test('the restored route is consumed so a later visit to the mount point stays there', async ({ page }) => {
  await serveLikeStaticHost(page)
  await page.goto(at('/recipes'))
  await expect(page.getByRole('heading', { level: 1, name: 'Recipes' })).toBeVisible()

  await expect
    .poll(() => page.evaluate((key) => window.sessionStorage.getItem(key), FALLBACK_KEY))
    .toBeNull()

  await page.goto(at('/'))
  await expect(page.getByRole('heading', { level: 1, name: 'Tabelform' })).toBeVisible()
  await expect(page).toHaveURL(MOUNT)
})

test('an unknown deep route reaches the app-not-found view through the fallback', async ({ page }) => {
  await serveLikeStaticHost(page)
  await page.goto(at('/no-such-page'))

  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()
  await expect(page).toHaveURL(`${MOUNT}no-such-page`)
})
