#!/usr/bin/env node
// Browser adapter dependency resolution is verified by the isolated Vite workflow job.
/* global window */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';

const [distDir, writerDir, preflightDir] = process.argv.slice(2);
const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!distDir || !writerDir || !preflightDir || !playwrightPath) {
  throw new Error('usage: PLAYWRIGHT_MODULE=... node browser-smoke.mjs DIST WRITER_ARTIFACT PREFLIGHT_ARTIFACT');
}
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const fixtures = new Map([
  ['valid', join(writerDir, 'feature-rich-opaque.xlsx')],
  ['zip64', join(preflightDir, 'zip64.xlsx')],
  ['crc', join(preflightDir, 'crc.xlsx')],
  ['duplicate', join(preflightDir, 'duplicate.xlsx')],
  ['duplicate-critical', join(preflightDir, 'duplicate-critical.xlsx')],
  ['traversal', join(preflightDir, 'traversal.xlsx')],
  ['oversized', join(preflightDir, 'oversized.xlsx')],
]);
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const relative = pathname === '/' ? 'index.html' : normalize(pathname.replace(/^\/+/, ''));
  const file = join(distDir, relative);
  try {
    const bytes = await readFile(file);
    const type = file.endsWith('.js') || file.endsWith('.ts') ? 'text/javascript'
      : file.endsWith('.css') ? 'text/css'
      : file.endsWith('.html') ? 'text/html; charset=utf-8'
      : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(bytes);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + address.port + '/');
  const results = [];
  for (const [name, path] of fixtures) {
    const bytes = new Uint8Array(await readFile(path));
    const response = await page.evaluate(async ({ name, values }) => {
      const run = (window).runIronsheet;
      if (typeof run !== 'function') throw new Error('Ironsheet worker bridge not ready');
      const result = await run(name, new Uint8Array(values));
      return result.output instanceof ArrayBuffer
        ? { ...result, output: Array.from(new Uint8Array(result.output)) }
        : result;
    }, { name, values: Array.from(bytes) });
    const { output, ...summary } = response;
    results.push(summary);
    if (output) {
      const outputBytes = Buffer.from(output);
      const outPath = join(writerDir, 'browser-ironsheet-' + name + '-roundtrip.xlsx');
      await writeFile(outPath, outputBytes);
      summary.outputPath = outPath;
      summary.outputBytes = outputBytes.byteLength;
    }
    if (name === 'valid') assert.equal(response.valid, true, response.error || 'valid fixture refused');
    if (name === 'crc' && response.valid === true) {
      // Preserve the security failure as candidate evidence instead of aborting
      // the whole comparison harness. A parser that accepts a CRC-corrupt ZIP
      // is rejected for any production use; this is not a waived security gate.
      summary.securityGate = 'FAIL';
      summary.candidateDisposition = 'REJECT';
      summary.securityFinding = 'CRC-corrupted ZIP entry was accepted by inspectWorkbookArchiveFromBlob';
    } else if (['crc', 'duplicate', 'duplicate-critical', 'traversal', 'oversized'].includes(name)) {
      assert.equal(response.valid, false, name + ' hostile fixture was not refused');
      summary.securityGate = 'PASS';
    }
  }
  const securityFindings = results.filter(result => result.securityGate === 'FAIL');
  console.log(JSON.stringify({
    status: 'completed',
    browser: 'chromium',
    worker: true,
    candidateDisposition: securityFindings.length ? 'REJECT' : 'ELIGIBLE_FOR_FURTHER_REVIEW',
    securityFindings,
    results,
  }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
