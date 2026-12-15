#!/usr/bin/env node
/* global Worker */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [pkgDir, fixtureDir, outputPath] = process.argv.slice(2);
const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!pkgDir || !fixtureDir || !outputPath || !playwrightPath) {
  throw new Error('usage: PLAYWRIGHT_MODULE=... node browser-smoke.mjs PKG_DIR FIXTURE_DIR OUTPUT.xlsx');
}
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const routes = new Map([
  ['/pkg/tabelform_xlsx_hybrid_prototype.js', join(pkgDir, 'tabelform_xlsx_hybrid_prototype.js')],
  ['/pkg/tabelform_xlsx_hybrid_prototype_bg.wasm', join(pkgDir, 'tabelform_xlsx_hybrid_prototype_bg.wasm')],
  ['/worker.mjs', join(process.cwd(), 'prototypes/xlsx-hybrid/browser-worker.mjs')],
  ['/fixtures/valid.xlsx', join(fixtureDir, 'valid.xlsx')],
  ['/fixtures/formula.xlsx', join(fixtureDir, 'formula.xlsx')],
  ['/fixtures/unsupported.xlsx', join(fixtureDir, 'unsupported.xlsx')]
]);
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const file = routes.get(pathname);
  if (!file) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body>Tabelform XLSX browser Worker prototype</body></html>');
    return;
  }
  try {
    const bytes = await readFile(file);
    const type = file.endsWith('.wasm') ? 'application/wasm'
      : file.endsWith('.mjs') || file.endsWith('.js') ? 'text/javascript'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(bytes);
  } catch (error) {
    res.writeHead(404);
    res.end(String(error));
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + address.port + '/');
  const result = await page.evaluate(async () => {
    const worker = new Worker('/worker.mjs', { type: 'module' });
    const waitFor = (name, timeoutMs = 30000) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Worker response timed out: ' + name));
      }, timeoutMs);
      const onMessage = event => {
        if (event.data.name !== name) return;
        cleanup();
        resolve(event.data);
      };
      const onError = event => {
        cleanup();
        reject(new Error(event.message || 'Worker error'));
      };
      const cleanup = () => {
        clearTimeout(timer);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
    });
    try {
      const ready = await waitFor('__ready__');
      if (!ready.ready) throw new Error('WASM Worker did not initialize');
      const cases = [
        { name: 'valid', expected: true },
        { name: 'formula', expected: false },
        { name: 'unsupported', expected: false }
      ];
      const results = [];
      for (const test of cases) {
        const fetched = await fetch('/fixtures/' + test.name + '.xlsx');
        if (!fetched.ok) throw new Error('Could not fetch fixture: ' + test.name);
        const source = new Uint8Array(await fetched.arrayBuffer());
        const sourceBefore = source.slice();
        const response = waitFor(test.name);
        worker.postMessage({ name: test.name, bytes: source.slice().buffer });
        const output = await response;
        if (output.ok !== test.expected) {
          throw new Error(test.name + ': ' + (output.error || 'unexpected Worker result'));
        }
        if (source.some((byte, index) => byte !== sourceBefore[index])) {
          throw new Error(test.name + ': caller-owned source bytes were modified');
        }
        results.push({
          name: test.name,
          ok: output.ok,
          error: output.error || null,
          output: output.output ? Array.from(new Uint8Array(output.output)) : null
        });
      }
      return results;
    } finally {
      worker.terminate();
    }
  });
  const valid = result.find(item => item.name === 'valid');
  assert.ok(valid?.ok, 'valid workbook must be patched in a real browser Worker');
  assert.equal(result.find(item => item.name === 'formula')?.ok, false);
  assert.equal(result.find(item => item.name === 'unsupported')?.ok, false);
  await writeFile(outputPath, Buffer.from(valid.output));
  console.log(JSON.stringify({
    status: 'pass',
    browser: 'chromium',
    execution: 'dedicated module Worker',
    cases: result.map(item => {
      const summary = { ...item };
      delete summary.output;
      return summary;
    }),
    outputBytes: valid.output.length
  }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
