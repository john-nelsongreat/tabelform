#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!playwrightPath) throw new Error('PLAYWRIGHT_MODULE is required');
const { chromium } = await import(playwrightPath);
const outputPath = resolve(process.argv[2] || '/tmp/tabelform-hucre-prototype/hucre-browser-output.xlsx');
mkdirSync(dirname(outputPath), { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ acceptDownloads: true });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:4174', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Generate 100,000-row workbook' }).click();
  await page.waitForFunction(() => window.__hucreResult !== undefined, null, { timeout: 180_000 });
  const result = await page.evaluate(() => window.__hucreResult);
  assert.equal(result.rows, 100_000);
  assert.equal(result.zip64, true);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.locator('#download-link').click()
  ]);
  await download.saveAs(outputPath);
  assert.equal(pageErrors.length, 0, pageErrors.join('\n'));
  const outputBytes = statSync(outputPath).size;
  assert.equal(outputBytes, result.outputBytes);
  console.log(JSON.stringify({
    candidate: 'hucre@1.4.0',
    runtime: 'Chromium module Worker',
    status: 'pass',
    rows: result.rows,
    outputBytes,
    elapsedMs: result.elapsedMs,
    zip64: result.zip64,
    outputPath
  }, null, 2));
} finally {
  await browser.close();
}
