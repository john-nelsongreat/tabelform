#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const playwrightPath = process.env.PLAYWRIGHT_MODULE
if (!playwrightPath) throw new Error('PLAYWRIGHT_MODULE is required')

const { chromium } = await import(playwrightPath)
const outputPath = resolve(process.argv[2] || '/tmp/tabelform-worker-export.xlsx')
const largeOutputPath = resolve(process.argv[3] || '/tmp/tabelform-worker-export-500k.xlsx')
mkdirSync(dirname(outputPath), { recursive: true })

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
try {
  const page = await browser.newPage({ acceptDownloads: true })
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto('http://127.0.0.1:4176', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Generate small XLSX in compute Worker' }).click()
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

  await page.getByRole('button', { name: 'Generate 500,000-row XLSX in compute Worker' }).click()
  await page.waitForFunction('window.__xlsxStressResult !== undefined', null, { timeout: 180_000 })
  const stress = await page.evaluate('window.__xlsxStressResult')
  assert.equal(stress.status, 'pass', stress.message || '500k-row XLSX Worker probe failed')
  assert.equal(stress.rowCount, 500_000)
  assert.equal(stress.columnCount, 6)
  assert.ok(stress.outputBytes > 0 && stress.outputBytes <= 256 * 1024 * 1024)
  const [largeDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.locator('#large-download-link').click(),
  ])
  await largeDownload.saveAs(largeOutputPath)
  assert.equal(statSync(largeOutputPath).size, stress.outputBytes)
  assert.equal(pageErrors.length, 0, pageErrors.join('\n'))
  console.log(JSON.stringify({
    status: 'pass',
    runtime: 'Chromium compute Worker',
    small: { outputBytes: result.outputBytes, outputPath, rowsVerified: result.rows.length },
    stress: { rowCount: stress.rowCount, columnCount: stress.columnCount, sheetCount: stress.sheetCount, outputBytes: stress.outputBytes, outputPath: largeOutputPath },
  }, null, 2))
} finally {
  await browser.close()
}
