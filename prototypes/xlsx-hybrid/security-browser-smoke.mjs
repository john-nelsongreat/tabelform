#!/usr/bin/env node
/* global Worker */
import assert from 'node:assert/strict';
import { createServer as createViteServer } from 'vite';
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';

const [outputPath] = process.argv.slice(2);
const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!outputPath || !playwrightPath) {
  throw new Error('usage: PLAYWRIGHT_MODULE=... node security-browser-smoke.mjs OUTPUT.xlsx');
}
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const vite = await createViteServer({
  configFile: false,
  root: process.cwd(),
  appType: 'custom',
  optimizeDeps: { include: ['fflate'] },
  server: { host: '127.0.0.1', port: 0, strictPort: false }
});
await vite.listen();
const address = vite.httpServer.address();
if (!address || typeof address === 'string') throw new Error('Vite did not expose a TCP address');
const baseUrl = 'http://127.0.0.1:' + address.port;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.on('console', message => console.log('BROWSER_CONSOLE', message.type(), message.text()));
  page.on('pageerror', error => console.log('BROWSER_PAGE_ERROR', error.stack || error.message));
  page.on('requestfailed', request => console.log('BROWSER_REQUEST_FAILED', request.url(), request.failure()?.errorText));
  await page.goto(baseUrl + '/security-harness.html');
  const results = await page.evaluate(async () => {
    const worker = new Worker('/security-worker.mjs', { type: 'module' });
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
        reject(new Error(JSON.stringify({ message: event.message, filename: event.filename, lineno: event.lineno, colno: event.colno })));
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
      if (!ready.ready) throw new Error('Security preflight Worker did not initialize');
      const cases = [
        { name: 'valid', fileName: 'valid.xlsx', preflight: true, patch: true },
        { name: 'duplicate', fileName: 'duplicate.xlsx', preflight: false, patch: false, code: 'duplicate-package-part' },
        { name: 'traversal', fileName: 'traversal.xlsx', preflight: false, patch: false, code: 'unsafe-package-path' },
        { name: 'corrupt-crc', fileName: 'corrupt-crc.xlsx', preflight: false, patch: false, code: 'corrupt-archive' },
        { name: 'high-ratio', fileName: 'high-ratio.xlsx', preflight: false, patch: false, code: 'compression-ratio-limit' },
        { name: 'macro', fileName: 'macro.xlsm', preflight: false, patch: false, code: 'macro-enabled-not-yet-supported' },
        { name: 'dtd', fileName: 'dtd.xlsx', preflight: false, patch: false, code: 'workbook-metadata-invalid' },
        { name: 'unsupported-compression', fileName: 'unsupported-compression.xlsx', preflight: false, patch: false, code: 'unsupported-compression' },
        { name: 'zip64', fileName: 'zip64.xlsx', preflight: false, patch: false, code: 'unsupported-archive' },
        { name: 'too-many-entries', fileName: 'too-many-entries.xlsx', preflight: false, patch: false, code: 'too-many-entries' },
        { name: 'local-method-mismatch', fileName: 'local-method-mismatch.xlsx', preflight: false, patch: false, code: 'corrupt-archive' },
        { name: 'local-crc-mismatch', fileName: 'local-crc-mismatch.xlsx', preflight: false, patch: false, code: 'corrupt-archive' },
        { name: 'local-size-mismatch', fileName: 'local-size-mismatch.xlsx', preflight: false, patch: false, code: 'corrupt-archive' },
        { name: 'local-name-mismatch', fileName: 'local-name-mismatch.xlsx', preflight: false, patch: false, code: 'corrupt-archive' },
        { name: 'duplicate-local-offset', fileName: 'duplicate-local-offset.xlsx', preflight: false, patch: false, code: 'corrupt-archive' },
        { name: 'eocd-count-mismatch', fileName: 'eocd-count-mismatch.xlsx', preflight: false, patch: false, code: 'corrupt-archive' },
        { name: 'entry-size-limit', fileName: 'entry-size-limit.xlsx', preflight: false, patch: false, code: 'entry-size-limit' },
        { name: 'aggregate-size-limit', fileName: 'aggregate-size-limit.xlsx', preflight: false, patch: false, code: 'expanded-size-limit' },
        { name: 'descriptor-entry-underreported', fileName: 'descriptor-entry-underreported.xlsx', preflight: false, patch: false, code: 'entry-size-limit' },
        { name: 'descriptor-aggregate-underreported', fileName: 'descriptor-aggregate-underreported.xlsx', preflight: false, patch: false, code: 'expanded-size-limit' },
        { name: 'dtd-utf16le', fileName: 'dtd-utf16le.xlsx', preflight: false, patch: false, code: 'workbook-metadata-invalid' },
        { name: 'dtd-utf16be', fileName: 'dtd-utf16be.xlsx', preflight: false, patch: false, code: 'workbook-metadata-invalid' },
        { name: 'dtd-lowercase', fileName: 'dtd-lowercase.xlsx', preflight: false, patch: false, code: 'workbook-metadata-invalid' },
        { name: 'dtd-chunk-boundary', fileName: 'dtd-chunk-boundary.xlsx', preflight: false, patch: false, code: 'workbook-metadata-invalid' },
        { name: 'encoded-traversal', fileName: 'encoded-traversal.xlsx', preflight: false, patch: false, code: 'unsafe-package-path' },
        { name: 'encoded-backslash', fileName: 'encoded-backslash.xlsx', preflight: false, patch: false, code: 'unsafe-package-path' },
        { name: 'encoded-absolute', fileName: 'encoded-absolute.xlsx', preflight: false, patch: false, code: 'unsafe-package-path' },
        { name: 'encoded-null', fileName: 'encoded-null.xlsx', preflight: false, patch: false, code: 'unsafe-package-path' },
        { name: 'double-encoded-traversal', fileName: 'double-encoded-traversal.xlsx', preflight: false, patch: false, code: 'unsafe-package-path' },
        { name: 'encoded-drive', fileName: 'encoded-drive.xlsx', preflight: false, patch: false, code: 'unsafe-package-path' },
        { name: 'encoded-scheme', fileName: 'encoded-scheme.xlsx', preflight: false, patch: false, code: 'unsafe-package-path' }
      ];
      const results = [];
      for (const test of cases) {
        const response = await fetch('/prototype-fixtures/' + test.name + (test.name === 'macro' ? '.xlsm' : '.xlsx'));
        if (!response.ok) throw new Error('Could not fetch fixture: ' + test.name);
        const source = new Uint8Array(await response.arrayBuffer());
        const original = source.slice();
        const pending = waitFor(test.name);
        worker.postMessage({ name: test.name, fileName: test.fileName, bytes: source.slice().buffer });
        const result = await pending;
        if (result.preflightOk !== test.preflight || result.patchCalled !== test.patch) {
          throw new Error(test.name + ': preflight/patch boundary mismatch: ' + JSON.stringify(result));
        }
        if (source.some((byte, index) => byte !== original[index])) {
          throw new Error(test.name + ': caller-owned input bytes were modified');
        }
        if (test.code && !result.errors?.some(error => error.code === test.code)) {
          throw new Error(test.name + ': expected preflight error ' + test.code + ', got ' + JSON.stringify(result.errors));
        }
        results.push({
          name: test.name,
          preflightOk: result.preflightOk,
          patchCalled: result.patchCalled,
          errorCodes: (result.errors || []).map(error => error.code),
          output: result.output ? Array.from(new Uint8Array(result.output)) : null
        });
      }
      return results;
    } finally {
      worker.terminate();
    }
  });
  const valid = results.find(item => item.name === 'valid');
  assert.ok(valid?.preflightOk && valid.patchCalled && valid.output, 'valid XLSX must pass preflight and reach the writer');
  for (const item of results.filter(item => item.name !== 'valid')) {
    assert.equal(item.preflightOk, false, item.name + ' must be rejected by production preflight');
    assert.equal(item.patchCalled, false, item.name + ' must never reach SheetPatch');
  }
  await writeFile(outputPath, Buffer.from(valid.output));
  console.log(JSON.stringify({
    status: 'pass',
    browser: 'chromium',
    execution: 'dedicated module Worker',
    preflight: 'src/core/excel/validate.ts::validateXlsxArchiveContent',
    cases: results.map(item => {
      const summary = { ...item };
      delete summary.output;
      return summary;
    }),
    outputBytes: valid.output.length
  }, null, 2));
} finally {
  await browser.close();
  await vite.close();
}
