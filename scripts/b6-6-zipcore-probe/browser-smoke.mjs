#!/usr/bin/env node
/* global Worker */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [writerDir, outputDir] = process.argv.slice(2);
const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!writerDir || !outputDir || !playwrightPath) {
  throw new Error('usage: PLAYWRIGHT_MODULE=... node browser-smoke.mjs WRITER_ARTIFACT_DIR OUTPUT_DIR');
}
const wasmDir = join(writerDir, 'zipcore', 'wasm');
const routes = new Map([
  ['/zipcore/zipcore_probe.js', join(wasmDir, 'zipcore_probe.js')],
  ['/zipcore/zipcore_probe_bg.wasm', join(wasmDir, 'zipcore_probe_bg.wasm')],
  ['/zipcore/worker.mjs', join(process.cwd(), 'scripts/b6-6-zipcore-probe/browser-worker.mjs')],
  ['/fixtures/valid.xlsx', join(writerDir, 'feature-rich-opaque.xlsx')],
  ['/fixtures/zip64.xlsx', join(writerDir, 'security', 'zip64.xlsx')],
  ['/fixtures/extra-field.xlsx', join(writerDir, 'security', 'zip-extra-field.xlsx')],
  ['/fixtures/large.xlsx', join(writerDir, 'zipcore', 'large-100k-source.xlsx')],
  ['/fixtures/crc.xlsx', join(writerDir, 'security', 'crc.xlsx')],
  ['/fixtures/duplicate.xlsx', join(writerDir, 'security', 'duplicate.xlsx')],
  ['/fixtures/duplicate-critical.xlsx', join(writerDir, 'security', 'duplicate-critical.xlsx')],
  ['/fixtures/traversal.xlsx', join(writerDir, 'security', 'traversal.xlsx')],
  ['/fixtures/oversized.xlsx', join(writerDir, 'security', 'oversized.xlsx')],
  ['/fixtures/zip64-eocd-flood.xlsx', join(writerDir, 'security', 'zip64-eocd-flood.xlsx')]
]);
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = routes.get(path);
  if (!file) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body>ZIP package engine browser smoke</body></html>');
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
await mkdir(outputDir, { recursive: true });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + address.port + '/');
  const results = await page.evaluate(async () => {
    const cases = [
      { name: 'valid', path: '/fixtures/valid.xlsx', expected: true, timeoutMs: 30000 },
      { name: 'zip64', path: '/fixtures/zip64.xlsx', expected: true, timeoutMs: 30000 },
      { name: 'extra-field', path: '/fixtures/extra-field.xlsx', expected: true, timeoutMs: 30000 },
      { name: 'large', path: '/fixtures/large.xlsx', expected: true, timeoutMs: 120000 },
      { name: 'crc', path: '/fixtures/crc.xlsx', expected: false, timeoutMs: 30000 },
      { name: 'duplicate', path: '/fixtures/duplicate.xlsx', expected: false, timeoutMs: 30000 },
      { name: 'duplicate-critical', path: '/fixtures/duplicate-critical.xlsx', expected: false, timeoutMs: 30000 },
      { name: 'traversal', path: '/fixtures/traversal.xlsx', expected: false, timeoutMs: 30000 },
      { name: 'oversized', path: '/fixtures/oversized.xlsx', expected: false, timeoutMs: 30000 },
      { name: 'zip64-eocd-flood', path: '/fixtures/zip64-eocd-flood.xlsx', expected: false, timeoutMs: 30000 }
    ];
    const engines = ['zipcore', 'zip-crate'];
    const output = [];
    const toBase64 = bytes => {
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      return btoa(binary);
    };
    for (const engine of engines) {
      const worker = new Worker('/zipcore/worker.mjs', { type: 'module' });
      const waitForMessage = (name, timeoutMs = 30000) => new Promise((resolve, reject) => {
        const finish = (callback, value) => {
          clearTimeout(timer);
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          callback(value);
        };
        const timer = setTimeout(() => finish(reject, new Error('worker response timeout: ' + engine + '/' + name)), timeoutMs);
        const onError = event => finish(reject, new Error(event.message || 'worker error'));
        const onMessage = event => {
          if (event.data.name === name) finish(resolve, event.data);
        };
        worker.addEventListener('message', onMessage);
        worker.addEventListener('error', onError);
      });
      try {
        const ready = await waitForMessage('__ready__');
        if (!ready.ready) throw new Error(engine + ' WASM initialization failed: ' + ready.error);
        for (const test of cases) {
          const bytes = await (await fetch(test.path)).arrayBuffer();
          const response = waitForMessage(test.name, test.timeoutMs);
          worker.postMessage({ name: test.name, engine, bytes }, [bytes]);
          const result = await response;
          if (result.valid !== test.expected) {
            throw new Error(engine + '/' + test.name + ': expected valid=' + test.expected + ', received valid=' + result.valid + ' (' + (result.error || 'unexpected result') + ')')
          };
          output.push({
            engine,
            name: test.name,
            valid: result.valid,
            expected: test.expected,
            elapsedMs: result.elapsedMs,
            error: result.error,
            outputBase64: result.valid ? toBase64(new Uint8Array(result.output)) : undefined
          });
        }
      } finally {
        worker.terminate();
      }
    }
    return output;
  });
  for (const result of results) {
    if (!result.valid) continue;
    const bytes = Buffer.from(result.outputBase64, 'base64');
    const path = join(outputDir, 'browser-' + result.engine + '-' + result.name + '.xlsx');
    await writeFile(path, bytes);
    result.outputBytes = bytes.length;
    result.outputPath = path;
    delete result.outputBase64;
  }
  console.log(JSON.stringify({ status: 'pass', browser: 'chromium', worker: true, results }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
