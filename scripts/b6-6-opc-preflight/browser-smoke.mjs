#!/usr/bin/env node
// CRC-32 is independently recomputed over expanded entry bytes in the WASM preflight.
/* global Worker */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [pkgDir, writerDir, preflightDir] = process.argv.slice(2);
const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!pkgDir || !writerDir || !preflightDir || !playwrightPath) {
  throw new Error('usage: PLAYWRIGHT_MODULE=... node browser-smoke.mjs PKG_DIR WRITER_ARTIFACT_DIR PREFLIGHT_ARTIFACT_DIR');
}
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const routes = new Map([
  ['/pkg/tabelform_opc_preflight.js', join(pkgDir, 'tabelform_opc_preflight.js')],
  ['/pkg/tabelform_opc_preflight_bg.wasm', join(pkgDir, 'tabelform_opc_preflight_bg.wasm')],
  ['/worker.mjs', join(process.cwd(), 'scripts/b6-6-opc-preflight/browser-worker.mjs')],
  ['/fixtures/valid.xlsx', join(writerDir, 'feature-rich-opaque.xlsx')],
  ['/fixtures/zip64.xlsx', join(preflightDir, 'zip64.xlsx')],
  ['/fixtures/crc.xlsx', join(preflightDir, 'crc.xlsx')],
  ['/fixtures/duplicate.xlsx', join(preflightDir, 'duplicate.xlsx')],
  ['/fixtures/duplicate-critical.xlsx', join(preflightDir, 'duplicate-critical.xlsx')],
  ['/fixtures/traversal.xlsx', join(preflightDir, 'traversal.xlsx')],
  ['/fixtures/oversized.xlsx', join(preflightDir, 'oversized.xlsx')],
  ['/fixtures/zip64-eocd-flood.xlsx', join(preflightDir, 'zip64-eocd-flood.xlsx')]
]);
const server = createServer(async (req, res) => {
  const file = routes.get(new URL(req.url, 'http://localhost').pathname);
  if (!file) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body>OPC preflight worker smoke</body></html>');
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
  const results = await page.evaluate(async () => {
    const cases = [
      { name: 'valid', path: '/fixtures/valid.xlsx', expected: true },
      { name: 'zip64', path: '/fixtures/zip64.xlsx', expected: true },
      { name: 'crc', path: '/fixtures/crc.xlsx', expected: false },
      { name: 'duplicate', path: '/fixtures/duplicate.xlsx', expected: false },
      { name: 'duplicate-critical', path: '/fixtures/duplicate-critical.xlsx', expected: false },
      { name: 'traversal', path: '/fixtures/traversal.xlsx', expected: false },
      { name: 'oversized', path: '/fixtures/oversized.xlsx', expected: false },
      { name: 'zip64-eocd-flood', path: '/fixtures/zip64-eocd-flood.xlsx', expected: false }
    ];
    const worker = new Worker('/worker.mjs', { type: 'module' });
    const results = [];
    const waitForMessage = (name, timeoutMs = 30000) => new Promise((resolve, reject) => {
      const finish = (callback, value) => {
        clearTimeout(timer);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        callback(value);
      };
      const timer = setTimeout(() => finish(reject, new Error('worker response timeout for ' + name)), timeoutMs);
      const onError = event => finish(reject, new Error(event.message || 'worker error'));
      const onMessage = event => {
        if (event.data.name === name) finish(resolve, event.data);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
    });
    try {
      const ready = await waitForMessage('__ready__');
      if (!ready.ready) throw new Error('WASM worker initialization failed: ' + ready.error);
      for (const test of cases) {
        const bytes = await (await fetch(test.path)).arrayBuffer();
        const response = waitForMessage(test.name);
        worker.postMessage({ name: test.name, bytes }, [bytes]);
        const result = await response;
        results.push({ ...result, expected: test.expected });
      }
    } finally {
      worker.terminate();
    }
    return results;
  });
  for (const result of results) {
    assert.equal(result.valid, result.expected, result.name + ': ' + (result.error || result.result));
    if (result.valid) {
      const report = JSON.parse(result.result);
      assert.equal(report.zip64, result.name === 'zip64', result.name + ': ZIP64 classification mismatch');
    }
  }
  console.log(JSON.stringify({ status: 'pass', browser: 'chromium', worker: true, results }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
