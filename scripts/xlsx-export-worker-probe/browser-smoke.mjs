#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const playwrightPath = process.env.PLAYWRIGHT_MODULE
if (!playwrightPath) throw new Error('PLAYWRIGHT_MODULE is required')

const { chromium } = await import(playwrightPath)
const outputPath = resolve(process.argv[2] || '/tmp/tabelform-worker-export.xlsx')
mkdirSync(dirname(outputPath), { recursive: true })

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
try {
  const page = await browser.newPage({ acceptDownloads: true })
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto('http://127.0.0.1:4176', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Generate XLSX in compute Worker' }).click()
  await page.waitForFunction('window.__xlsxExportResult !== undefined', null, { timeout: 60_000 })
  const result = await page.evaluate('window.__xlsxExportResult')
  assert.equal(result.status, 'pass', result.message || 'XLSX Worker probe failed')
  assert.equal(result.rows.length, 3)
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.locator('#download-link').click(),
  ])
  await download.saveAs(outputPath)
  assert.equal(statSync(outputPath).size, result.outputBytes)
  assert.equal(pageErrors.length, 0, pageErrors.join('\n'))
  console.log(JSON.stringify({
    status: 'pass',
    runtime: 'Chromium compute Worker',
    outputBytes: result.outputBytes,
    outputPath,
    rowsVerified: result.rows.length,
  }, null, 2))
} finally {
  await browser.close()
}
