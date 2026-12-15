#!/usr/bin/env node
/* global Worker */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [preflightPkg, writerDir, preflightDir] = process.argv.slice(2);
const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!preflightPkg || !writerDir || !preflightDir || !playwrightPath) {
  throw new Error('usage: PLAYWRIGHT_MODULE=... node browser-smoke.mjs PREFLIGHT_PKG WRITER_ARTIFACT PREFLIGHT_ARTIFACT');
}
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const rustDir = join(writerDir, 'rust');
const routes = new Map([
  ['/preflight/tabelform_opc_preflight.js', join(preflightPkg, 'tabelform_opc_preflight.js')],
  ['/preflight/tabelform_opc_preflight_bg.wasm', join(preflightPkg, 'tabelform_opc_preflight_bg.wasm')],
  ['/writer/wasm-sheetpatch/sheetpatch.js', join(rustDir, 'wasm-sheetpatch/sheetpatch.js')],
  ['/writer/wasm-sheetpatch/sheetpatch_bg.wasm', join(rustDir, 'wasm-sheetpatch/sheetpatch_bg.wasm')],
  ['/writer/wasm-rxls/rxls.js', join(rustDir, 'wasm-rxls/rxls.js')],
  ['/writer/wasm-rxls/rxls_bg.wasm', join(rustDir, 'wasm-rxls_bg.wasm')],
  ['/writer-worker.mjs', join(process.cwd(), 'scripts/b6-6-rust-writer-probes/browser-worker.mjs')],
  ['/fixtures/valid.xlsx', join(writerDir, 'security', 'feature-rich-opaque-no-mc.xlsx')],
  ['/fixtures/unsupported-markup.xlsx', join(writerDir, 'feature-rich-opaque.xlsx')],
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
    res.end('<!doctype html><html><body>Tabelform B6.6 writer worker smoke</body></html>');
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
      { name: 'valid', path: '/fixtures/valid.xlsx', expected: true, writer: 'sheetpatch-byte-preserving' },
      { name: 'zip64', path: '/fixtures/zip64.xlsx', expected: true, writer: 'rxls-zip64-fallback' },
      { name: 'crc', path: '/fixtures/crc.xlsx', expected: false },
      { name: 'duplicate', path: '/fixtures/duplicate.xlsx', expected: false },
      { name: 'duplicate-critical', path: '/fixtures/duplicate-critical.xlsx', expected: false },
      { name: 'traversal', path: '/fixtures/traversal.xlsx', expected: false },
      { name: 'oversized', path: '/fixtures/oversized.xlsx', expected: false },
      { name: 'zip64-eocd-flood', path: '/fixtures/zip64-eocd-flood.xlsx', expected: false }
    ];
    const worker = new Worker('/writer-worker.mjs', { type: 'module' });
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
      if (!ready.ready) throw new Error('writer WASM worker initialization failed');
      for (const test of cases) {
        const bytes = await (await fetch(test.path)).arrayBuffer();
        const response = waitForMessage(test.name);
        worker.postMessage({ name: test.name, bytes, startedAt: performance.now() }, [bytes]);
        const result = await response;
        if (result.valid !== test.expected) {
          throw new Error(test.name + ': ' + (result.error || 'unexpected validity'));
        }
        if (test.writer && result.writer !== test.writer) {
          throw new Error(test.name + ': wrong writer route ' + result.writer);
        }
        if (result.valid && result.output) {
          const output = new Uint8Array(result.output);
          results.push({ ...result, output: Array.from(output) });
        } else {
          results.push(result);
        }
      }
    } finally {
      worker.terminate();
    }
    return results;
  });
  await mkdir(writerDir, { recursive: true });
  for (const result of results) {
    if (result.name === 'valid') {
      await writeFile(join(writerDir, 'browser-sheetpatch-roundtrip.xlsx'), Buffer.from(result.output));
    }
    if (result.name === 'zip64') {
      await writeFile(join(writerDir, 'browser-rxls-zip64-roundtrip.xlsx'), Buffer.from(result.output));
    }
  }
  const summary = results.map(result => Object.fromEntries(
    Object.entries(result).filter(([key]) => key !== 'output')
  ));
  assert.equal(summary.find(x => x.name === 'valid')?.writer, 'sheetpatch-patch');
  assert.equal(summary.find(x => x.name === 'zip64')?.writer, 'rxls-zip64-fallback');
  console.log(JSON.stringify({
    status: 'pass',
    browser: 'chromium',
    worker: true,
    routes: summary,
    sheetpatchWasmBytes: (await readFile(join(rustDir, 'wasm-sheetpatch/sheetpatch_bg.wasm'))).byteLength,
    rxlsWasmBytes: (await readFile(join(rustDir, 'wasm-rxls/rxls_bg.wasm'))).byteLength,
    preflightWasmBytes: (await readFile(join(preflightPkg, 'tabelform_opc_preflight_bg.wasm'))).byteLength
  }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
