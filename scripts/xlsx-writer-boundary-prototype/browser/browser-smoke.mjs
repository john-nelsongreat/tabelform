#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!playwrightPath) throw new Error('PLAYWRIGHT_MODULE is required');
const { chromium } = await import(playwrightPath);
const outputPath = resolve(process.argv[2] || '/tmp/tabelform-hucre-browser-guard/hucre-valid-max-cell.xlsx');
mkdirSync(dirname(outputPath), { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ acceptDownloads: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:4175', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__boundaryResults !== undefined, null, { timeout: 60_000 });
  const results = await page.evaluate(() => window.__boundaryResults);
  assert.equal(results.valid.ok, true);
  assert.equal(results.oversized.ok, false);
  assert.match(results.oversized.error, /32768 characters.*32767/i);
  assert.equal(await page.locator('a[download]').count(), 1, 'only the valid workbook may be offered');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#valid-download').click()
  ]);
  await download.saveAs(outputPath);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(JSON.stringify({
    runtime: 'Chromium module Worker',
    valid32767Accepted: results.valid.ok,
    validOutputBytes: results.valid.outputBytes,
    oversized32768Refused: !results.oversized.ok,
    refusal: results.oversized.error,
    onlyValidOutputOffered: true,
    outputPath
  }, null, 2));
} finally {
  await browser.close();
}
