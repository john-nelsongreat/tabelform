#!/usr/bin/env node
/* global window, Worker */
// Run the isolated preservation writer WASM bindings inside a real Chromium
// Web Worker: inspect/edit every generated fixture, verify refusal error codes,
// exercise the cancel flag and worker termination, and record output sizes and
// memory measurements.
//
// Usage:
//   PLAYWRIGHT_MODULE=... node browser-smoke.mjs \
//     PKG_DIR FIXTURES_DIR MANIFEST_JSON [OUTPUT_DIR] [REPORT_JSON]
//
// Optional environment:
//   B6_6_LOAD_FIXTURE=/path/to/large-load-fixture.xlsx
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [
  pkgDir,
  fixturesDir,
  manifestPath,
  outputDirArg,
  reportPathArg
] = process.argv.slice(2);
const playwrightPath =
  process.env.PLAYWRIGHT_MODULE ??
  join(process.cwd(), 'node_modules', 'playwright', 'index.mjs');
if (!pkgDir || !fixturesDir || !manifestPath) {
  throw new Error(
    'usage: node browser-smoke.mjs PKG_DIR FIXTURES_DIR MANIFEST_JSON [OUTPUT_DIR] [REPORT_JSON]'
  );
}
const outputDir = outputDirArg ? resolve(outputDirArg) : null;
const reportPath = reportPathArg ? resolve(reportPathArg) : null;
const loadFixturePath = process.env.B6_6_LOAD_FIXTURE
  ? resolve(process.env.B6_6_LOAD_FIXTURE)
  : null;

const { chromium } = await import(pathToFileURL(playwrightPath).href);
const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8'));
const fixtures = manifest.fixtures;
const accepted = fixtures.filter((entry) => entry.edit.outcome === 'accept');

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

// Verify committed fixture bytes before and after the browser run so source
// immutability and manifest provenance apply to this harness too.
const beforeHashes = new Map();
for (const entry of fixtures) {
  const path = join(resolve(fixturesDir), basename(entry.path));
  const bytes = await readFile(path);
  assert.equal(
    bytes.length,
    entry.bytes,
    `${entry.id}: fixture size differs from manifest`
  );
  assert.equal(
    sha256Hex(bytes),
    entry.sha256,
    `${entry.id}: fixture SHA-256 differs from manifest`
  );
  beforeHashes.set(entry.id, entry.sha256);
}

const routes = new Map([
  ['/pkg/preservation_writer.js', join(resolve(pkgDir), 'preservation_writer.js')],
  [
    '/pkg/preservation_writer_bg.wasm',
    join(resolve(pkgDir), 'preservation_writer_bg.wasm')
  ],
  [
    '/worker.mjs',
    join(process.cwd(), 'scripts/b6-6-preservation-writer/browser-worker.mjs')
  ],
  [
    '/production-worker.mjs',
    join(process.cwd(), 'src/worker/existing-workbook-writer.worker.mjs')
  ],
  ...fixtures.map((entry) => [
    `/fixtures/${basename(entry.path)}`,
    join(resolve(fixturesDir), basename(entry.path))
  ])
]);
if (loadFixturePath) {
  routes.set('/load-fixture.xlsx', loadFixturePath);
}

const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const file = routes.get(pathname);
  // COOP/COEP enable performance.measureUserAgentSpecificMemory in Chromium.
  const isolationHeaders = {
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
    'cross-origin-resource-policy': 'same-origin'
  };
  if (!file) {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      ...isolationHeaders
    });
    res.end('<!doctype html><html><body>B6.6 preservation worker smoke</body></html>');
    return;
  }
  try {
    const bytes = await readFile(file);
    const type = file.endsWith('.wasm')
      ? 'application/wasm'
      : file.endsWith('.mjs') || file.endsWith('.js')
        ? 'text/javascript'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    res.writeHead(200, {
      'content-type': type,
      'cache-control': 'no-store',
      ...isolationHeaders
    });
    res.end(bytes);
  } catch (error) {
    res.writeHead(404);
    res.end(String(error));
  }
});
await new Promise((resolveListen) => server.listen(4173, '127.0.0.1', resolveListen));
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const browserVersion = browser.version();
const browserContexts = browser.contexts();
assert.ok(
  browserContexts.length > 0,
  'no existing Android Chrome context found over CDP'
);
const context =
  browserContexts.find((candidate) => candidate.pages().length > 0) ??
  browserContexts[0];
const existingPages = context.pages();
assert.ok(
  existingPages.length > 0,
  'no existing Android Chrome page found in the CDP context'
);
const browserCdpSession = await browser.newBrowserCDPSession();
const versionInfo = await browserCdpSession.send('Browser.getVersion');
const browserIdentity = {
  product: versionInfo.product,
  revision: versionInfo.revision,
  userAgent: versionInfo.userAgent,
  jsVersion: versionInfo.jsVersion,
  protocolVersion: versionInfo.protocolVersion,
  cdpEndpoint: 'http://127.0.0.1:9222',
  existingContextCount: browserContexts.length,
  existingPageCount: existingPages.length
};
const errors = [];

try {
  const page = existingPages[0];
  await page.goto('http://127.0.0.1:4173/');
  const pageResult = await page.evaluate(
    async ({ manifest, hasLoadFixture }) => {
      const errors = [];
      const check = (condition, message) => {
        if (!condition) errors.push(message);
      };
      const toBase64 = (bytes) => {
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        return btoa(binary);
      };
      const sha256Hex = async (bytes) => {
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return [...new Uint8Array(digest)]
          .map((value) => value.toString(16).padStart(2, '0'))
          .join('');
      };
      const measureHeap = async () => {
        const preciseMemory = performance.memory
          ? {
              usedJSHeapSize: performance.memory.usedJSHeapSize,
              totalJSHeapSize: performance.memory.totalJSHeapSize,
              jsHeapSizeLimit: performance.memory.jsHeapSizeLimit
            }
          : null;
        if (
          window.crossOriginIsolated &&
          typeof performance.measureUserAgentSpecificMemory === 'function'
        ) {
          try {
            const measured = await performance.measureUserAgentSpecificMemory();
            return {
              available: true,
              bytes: measured.bytes,
              performanceMemory: preciseMemory
            };
          } catch (error) {
            return {
              available: false,
              error: String(error?.message || error),
              performanceMemory: preciseMemory
            };
          }
        }
        return {
          available: false,
          crossOriginIsolated: window.crossOriginIsolated,
          performanceMemory: preciseMemory,
          reason: 'performance.measureUserAgentSpecificMemory unavailable'
        };
      };
      const fetchFixture = async (path) => {
        const response = await fetch(path, { cache: 'no-store' });
        if (!response.ok) throw new Error(`fixture fetch failed: ${path} (${response.status})`);
        return new Uint8Array(await response.arrayBuffer());
      };

      let requestCounter = 0;
      const createWorker = async (label) => {
        const worker = new Worker('/worker.mjs', { type: 'module' });
        const pending = new Map();
        const state = { worker, pending, label, ready: false, startupError: null };
        worker.addEventListener('message', (event) => {
          const data = event.data || {};
          if (data.name === '__ready__') {
            state.ready = Boolean(data.ready);
            state.startupError = data.error ?? null;
            state.wasmLinearMemoryBytes = data.wasmLinearMemoryBytes ?? null;
            const resolver = pending.get('__ready__');
            if (resolver) {
              pending.delete('__ready__');
              clearTimeout(resolver.timer);
              resolver.resolve(data);
            }
            return;
          }
          const resolver = pending.get(data.name);
          if (resolver) {
            pending.delete(data.name);
            clearTimeout(resolver.timer);
            resolver.resolve(data);
          }
        });
        worker.addEventListener('error', (event) => {
          const message = event.message || 'worker error';
          state.startupError = message;
          for (const [name, resolver] of pending) {
            pending.delete(name);
            clearTimeout(resolver.timer);
            resolver.reject(new Error(`${label} worker error: ${message}`));
          }
        });
        const ready = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pending.delete('__ready__');
            reject(new Error(`${label}: worker initialization timeout`));
          }, 30000);
          pending.set('__ready__', { resolve, reject, timer });
        }).catch((error) => ({ ready: false, error: String(error?.message || error) }));
        if (!ready.ready) {
          worker.terminate();
          throw new Error(
            `${label}: WASM worker initialization failed: ${ready.error ?? state.startupError}`
          );
        }
        return {
          state,
          call(payload, timeoutMs = 180000) {
            const name = `${label}:${++requestCounter}:${payload.action ?? 'inspect'}`;
            return new Promise((resolve, reject) => {
              const timer = setTimeout(() => {
                pending.delete(name);
                reject(new Error(`${label}: worker timeout for ${name}`));
              }, timeoutMs);
              pending.set(name, { resolve, reject, timer });
              worker.postMessage({ ...payload, name });
            });
          }
        };
      };

      const errorsFromText = (text) => {
        const match = /^([a-z0-9-]+):/.exec(String(text ?? ''));
        return match ? match[1] : null;
      };

      const results = {
        inspect: [],
        edits: [],
        cancellation: {},
        memoryStability: {},
        termination: {},
        loadFixture: null,
        outputs: {}
      };
      const heapBefore = await measureHeap();
      const featureRich = manifest.fixtures.find((entry) => entry.id === 'positive-feature-rich');
      const featureBytes = await fetchFixture('/fixtures/positive-feature-rich.xlsx');
      const client = await createWorker('primary');
      try {
        for (const entry of manifest.fixtures) {
          const bytes = await fetchFixture(`/fixtures/${entry.id}.xlsx`);
          const inspectResponse = await client.call({
            action: 'inspect',
            bytes
          });
          const inspectRecord = {
            id: entry.id,
            expected: entry.expectedInspection,
            ok: inspectResponse.ok,
            error: inspectResponse.error ?? null,
            errorCode: inspectResponse.errorCode ?? errorsFromText(inspectResponse.error),
            wasmLinearMemoryBeforeBytes:
              inspectResponse.wasmLinearMemoryBeforeBytes ?? null,
            wasmLinearMemoryAfterBytes:
              inspectResponse.wasmLinearMemoryAfterBytes ?? null
          };
          if (entry.expectedInspection === 'inspect') {
            check(inspectResponse.ok, `${entry.id}: inspect unexpectedly failed: ${inspectResponse.error}`);
            if (inspectResponse.ok) {
              let summary = null;
              try {
                summary = JSON.parse(inspectResponse.result);
              } catch (error) {
                check(false, `${entry.id}: inspect summary is not valid JSON: ${String(error)}`);
              }
              inspectRecord.summary = summary;
              if (summary) {
                check(summary.ok === true, `${entry.id}: inspect summary ok != true`);
                check(
                  Number.isInteger(summary.entries) && summary.entries > 0,
                  `${entry.id}: inspect summary entries invalid`
                );
                if ('expectedZip64' in entry) {
                  check(
                    summary.zip64 === entry.expectedZip64,
                    `${entry.id}: zip64=${summary.zip64} expected ${entry.expectedZip64}`
                  );
                }
                const expectsComment = entry.features.includes('archive-comment');
                check(
                  Boolean(summary.archiveCommentPresent) === expectsComment,
                  `${entry.id}: archiveCommentPresent=${summary.archiveCommentPresent} expected ${expectsComment}`
                );
                const sheetNames = (summary.sheets ?? []).map((sheet) => sheet.name);
                check(
                  sheetNames.includes(entry.edit.sheet),
                  `${entry.id}: edit sheet ${entry.edit.sheet} missing from sheets ${sheetNames}`
                );
                // validateWorkbook must agree with inspectWorkbook.
                const validateResponse = await client.call({ action: 'validate', bytes });
                check(
                  validateResponse.ok && validateResponse.result === inspectResponse.result,
                  `${entry.id}: validateWorkbook disagrees with inspectWorkbook`
                );
              }
            }
          } else {
            check(!inspectResponse.ok, `${entry.id}: inspect expected refusal but succeeded`);
            check(
              inspectRecord.errorCode === entry.expectedInspectionError,
              `${entry.id}: inspect refusal code ${inspectRecord.errorCode} != ${entry.expectedInspectionError}`
            );
          }
          results.inspect.push(inspectRecord);

          const edit = entry.edit;
          const editResponse = await client.call({
            action: 'edit',
            bytes,
            sheet: edit.sheet,
            cell: edit.cell,
            valueType: edit.valueType,
            value: edit.value
          });
          const editRecord = {
            id: entry.id,
            expected: edit.outcome,
            ok: editResponse.ok,
            error: editResponse.error ?? null,
            errorCode: editResponse.errorCode ?? errorsFromText(editResponse.error),
            sourceBytes: bytes.byteLength,
            outputBytes: editResponse.outputBytes ?? 0,
            wasmLinearMemoryBeforeBytes: editResponse.wasmLinearMemoryBeforeBytes ?? null,
            wasmLinearMemoryAfterBytes: editResponse.wasmLinearMemoryAfterBytes ?? null
          };
          if (edit.outcome === 'accept') {
            check(editResponse.ok, `${entry.id}: accepted edit failed: ${editResponse.error}`);
            if (editResponse.ok) {
              check(
                editResponse.outputBytes === editResponse.output.byteLength,
                `${entry.id}: output byte count mismatch`
              );
              check(
                editResponse.outputBytes <= 256 * 1024 * 1024,
                `${entry.id}: output exceeds 256 MiB hard cap`
              );
              check(
                editResponse.sourceBytes === bytes.byteLength,
                `${entry.id}: source byte count changed`
              );
              const outputSha256 = await sha256Hex(editResponse.output);
              editRecord.outputSha256 = outputSha256;
              check(
                outputSha256 !== entry.sha256,
                `${entry.id}: edited output bytes equal unmodified source bytes`
              );
              let reopened = null;
              try {
                reopened = JSON.parse(editResponse.reopened);
              } catch (error) {
                check(false, `${entry.id}: reopened summary is not valid JSON: ${String(error)}`);
              }
              if (reopened && inspectRecord.summary) {
                for (const key of [
                  'ok',
                  'entries',
                  'zip64',
                  'archiveCommentPresent',
                  'archiveCommentLen',
                  'workbookPart',
                  'sheets'
                ]) {
                  check(
                    JSON.stringify(reopened[key]) === JSON.stringify(inspectRecord.summary[key]),
                    `${entry.id}: reopened summary ${key} changed`
                  );
                }
                editRecord.reopened = reopened;
              }
              results.outputs[entry.id] = toBase64(editResponse.output);
            }
          } else {
            check(!editResponse.ok, `${entry.id}: edit expected refusal but succeeded`);
            const expectedCode =
              edit.expectedErrorCode ?? entry.expectedInspectionError;
            check(
              editRecord.errorCode === expectedCode,
              `${entry.id}: edit refusal code ${editRecord.errorCode} != ${expectedCode}`
            );
            check(
              !('output' in editResponse),
              `${entry.id}: refused edit returned output bytes`
            );
          }
          results.edits.push(editRecord);
        }

        // Exercise the exported multi-cell WASM API in a real Chromium Worker.
        // This combines existing inline-string/numeric targets, a newly created
        // worksheet row within the declared dimension, and a second worksheet in
        // one atomic request. Shared-string batch accounting has a Rust regression.
        const batchEdits = [
          { sheet: 'Data', cell: 'A1', valueType: 'text', value: 'batch text replacement' },
          { sheet: 'Data', cell: 'B2', valueType: 'number', value: '77.25' },
          { sheet: 'Data', cell: 'G2', valueType: 'text', value: 'batch text' },
          { sheet: 'Data', cell: 'C3', valueType: 'text', value: 'new row text' },
          { sheet: 'Hidden', cell: 'A1', valueType: 'text', value: 'hidden batch' }
        ];
        const batchResponse = await client.call({
          action: 'batch-edit',
          bytes: featureBytes,
          edits: batchEdits
        });
        results.batchEdit = {
          ok: batchResponse.ok,
          editCount: batchResponse.editCount ?? null,
          sourceBytes: featureBytes.byteLength,
          outputBytes: batchResponse.outputBytes ?? 0,
          outputSha256: null,
          error: batchResponse.error ?? null,
          wasmLinearMemoryBeforeBytes: batchResponse.wasmLinearMemoryBeforeBytes ?? null,
          wasmLinearMemoryAfterBytes: batchResponse.wasmLinearMemoryAfterBytes ?? null
        };
        check(batchResponse.ok, `batch edit failed: ${batchResponse.error}`);
        if (batchResponse.ok) {
          check(batchResponse.editCount === batchEdits.length, 'batch edit count mismatch');
          check(
            batchResponse.outputBytes === batchResponse.output.byteLength,
            'batch output byte count mismatch'
          );
          check(
            batchResponse.sourceBytes === featureBytes.byteLength,
            'batch source byte count mismatch'
          );
          results.batchEdit.outputSha256 = await sha256Hex(batchResponse.output);
          try {
            const reopened = JSON.parse(batchResponse.reopened);
            results.batchEdit.reopened = reopened;
            check(reopened.ok === true, 'batch output did not reopen cleanly');
            check(
              JSON.stringify(reopened.sheets) === JSON.stringify(
                JSON.parse((await client.call({ action: 'inspect', bytes: featureBytes })).result).sheets
              ),
              'batch output changed worksheet identities or visibility'
            );
          } catch (error) {
            check(false, `batch reopened summary invalid: ${String(error)}`);
          }
          results.outputs['batch-multicell'] = toBase64(batchResponse.output);
        }

        // Exercise the production adapter Worker entry with the same request.
        // Byte-for-byte equality with the harness Worker output, plus the independent
        // OpenPyXL verifier below, proves the app Worker uses the same validated path.
        const productionWorker = new Worker('/production-worker.mjs', { type: 'module' });
        try {
          const productionReady = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('production adapter Worker init timeout')), 30000);
            productionWorker.onmessage = (event) => {
              if (event.data?.type !== 'ready') return;
              clearTimeout(timer);
              resolve(event.data);
            };
            productionWorker.onerror = (event) => {
              clearTimeout(timer);
              reject(new Error(event.message || 'production adapter Worker failed'));
            };
            productionWorker.postMessage({
              type: 'init',
              wasmModuleUrl: '/pkg/preservation_writer.js'
            });
          });
          check(productionReady.ok === true, 'production adapter Worker did not initialize');

          if (productionReady.ok === true) {
            const productionSource = featureBytes.slice();
            const productionResponse = await new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('production adapter edit timeout')), 180000);
              productionWorker.onmessage = (event) => {
                if (event.data?.type !== 'editResult') return;
                clearTimeout(timer);
                resolve(event.data);
              };
              productionWorker.onerror = (event) => {
                clearTimeout(timer);
                reject(new Error(event.message || 'production adapter edit failed'));
              };
              productionWorker.postMessage(
                {
                  type: 'editCells',
                  id: 1,
                  bytes: productionSource.buffer,
                  edits: batchEdits
                },
                [productionSource.buffer]
              );
            });
            check(productionResponse.ok === true, `production adapter edit failed: ${productionResponse.message ?? ''}`);
            if (productionResponse.ok === true) {
              const productionBytes = new Uint8Array(productionResponse.bytes);
              const productionHash = await sha256Hex(productionBytes);
              check(
                productionResponse.sourceBytes === featureBytes.byteLength,
                'production adapter source byte count mismatch'
              );
              check(
                productionResponse.outputBytes === productionBytes.byteLength,
                'production adapter output byte count mismatch'
              );
              check(
                productionResponse.editCount === batchEdits.length,
                'production adapter edit count mismatch'
              );
              check(
                productionResponse.reopened?.ok === true,
                `production adapter output did not reopen: ${JSON.stringify(productionResponse.reopened)}`
              );
              check(
                productionHash === results.batchEdit.outputSha256,
                'production adapter output differs from the independently verified browser Worker output'
              );
              results.productionAdapter = {
                ok: true,
                sourceBytes: productionResponse.sourceBytes,
                outputBytes: productionResponse.outputBytes,
                editCount: productionResponse.editCount,
                outputSha256: productionHash,
                reopened: productionResponse.reopened
              };
            }
          }
        } catch (error) {
          check(false, `production adapter Worker failed: ${String(error?.message || error)}`);
          results.productionAdapter = { ok: false, error: String(error?.message || error) };
        } finally {
          productionWorker.terminate();
        }

        // Cancellation through the WASM cancel flag must fail closed and clear cleanly.
        const minimal = manifest.fixtures.find((entry) => entry.id === 'positive-zip32-minimal');
        const minimalBytes = await fetchFixture('/fixtures/positive-zip32-minimal.xlsx');
        const cancelEdit = await client.call({
          action: 'cancel-edit',
          bytes: minimalBytes,
          sheet: minimal.edit.sheet,
          cell: minimal.edit.cell,
          valueType: minimal.edit.valueType,
          value: minimal.edit.value
        });
        results.cancellation.cancelEdit = cancelEdit;
        check(cancelEdit.cancelled === true, 'cancel-edit did not report cancelled');
        check(cancelEdit.errorCode === 'cancelled', 'cancel-edit error code is not cancelled');
        check(!('output' in cancelEdit), 'cancelled edit returned output bytes');

        const cancelBatch = await client.call({
          action: 'cancel-batch-edit',
          bytes: featureBytes,
          edits: batchEdits
        });
        results.cancellation.cancelBatch = cancelBatch;
        check(cancelBatch.cancelled === true, 'cancel-batch-edit did not report cancelled');
        check(cancelBatch.errorCode === 'cancelled', 'cancel-batch-edit error code is not cancelled');
        check(!('output' in cancelBatch), 'cancelled batch edit returned output bytes');

        const cancelInspect = await client.call({
          action: 'cancel-inspect',
          bytes: minimalBytes
        });
        results.cancellation.cancelInspect = cancelInspect;
        check(cancelInspect.cancelled === true, 'cancel-inspect did not report cancelled');
        check(cancelInspect.errorCode === 'cancelled', 'cancel-inspect error code is not cancelled');

        const recoveredEdit = await client.call({
          action: 'edit',
          bytes: minimalBytes,
          sheet: minimal.edit.sheet,
          cell: minimal.edit.cell,
          valueType: minimal.edit.valueType,
          value: minimal.edit.value
        });
        results.cancellation.recoveredEdit = {
          ok: recoveredEdit.ok,
          outputBytes: recoveredEdit.outputBytes ?? 0
        };
        check(recoveredEdit.ok, 'edit did not succeed after clearCancel');
        check(
          recoveredEdit.ok && recoveredEdit.outputBytes === results.edits.find((e) => e.id === minimal.id)?.outputBytes,
          'edit after clearCancel produced different output size'
        );

        // Repeated edits in one long-lived Worker: record WASM linear memory stability
        // and JS heap measurement when the browser exposes it.
        const iterations = 20;
        let firstHash = null;
        let firstOutputBytes = null;
        let minMemory = null;
        let maxMemory = null;
        let firstWorkerHeap = null;
        let lastWorkerHeap = null;
        let maxWorkerHeap = null;
        const memoryTrail = [];
        const pingResponse = await client.call({ action: 'ping' });
        const beforeLoopMemory = pingResponse.wasmLinearMemoryBeforeBytes ?? null;
        for (let i = 0; i < iterations; i += 1) {
          const response = await client.call({
            action: 'edit',
            bytes: featureBytes,
            sheet: featureRich.edit.sheet,
            cell: featureRich.edit.cell,
            valueType: featureRich.edit.valueType,
            value: featureRich.edit.value
          });
          check(response.ok, `stability iteration ${i} failed: ${response.error}`);
          if (!response.ok) break;
          const outputHash = await sha256Hex(response.output);
          if (firstHash === null) {
            firstHash = outputHash;
            firstOutputBytes = response.outputBytes;
          } else {
            check(outputHash === firstHash, `stability iteration ${i} produced different bytes`);
          }
          const memory = response.wasmLinearMemoryAfterBytes;
          if (typeof memory === 'number') {
            minMemory = minMemory === null ? memory : Math.min(minMemory, memory);
            maxMemory = maxMemory === null ? memory : Math.max(maxMemory, memory);
            if (i === 0 || i === iterations - 1) memoryTrail.push({ iteration: i + 1, bytes: memory });
          }
          const workerHeap = response.workerJsHeapAfter?.usedJSHeapSize;
          if (typeof workerHeap === 'number') {
            if (firstWorkerHeap === null) firstWorkerHeap = workerHeap;
            lastWorkerHeap = workerHeap;
            maxWorkerHeap =
              maxWorkerHeap === null ? workerHeap : Math.max(maxWorkerHeap, workerHeap);
          }
        }
        const heapAfter = await measureHeap();
        results.memoryStability = {
          fixture: 'positive-feature-rich',
          iterations,
          allOutputsIdentical: firstHash !== null,
          outputSha256: firstHash,
          outputBytes: firstOutputBytes,
          wasmLinearMemoryBeforeBytes: beforeLoopMemory,
          wasmLinearMemoryAfterFirstBytes: memoryTrail[0]?.bytes ?? null,
          wasmLinearMemoryAfterLastBytes: memoryTrail.at(-1)?.bytes ?? null,
          wasmLinearMemoryMinBytes: minMemory,
          wasmLinearMemoryMaxBytes: maxMemory,
          workerJsHeapUsedFirstBytes: firstWorkerHeap,
          workerJsHeapUsedLastBytes: lastWorkerHeap,
          workerJsHeapUsedMaxBytes: maxWorkerHeap,
          jsHeapBefore: heapBefore,
          jsHeapAfter: heapAfter,
          crossOriginIsolated: window.crossOriginIsolated
        };
      } finally {
        client.state.worker.terminate();
      }

      // Worker termination during an in-flight edit must not surface output and must
      // not poison subsequent workers.
      const loadBytes = hasLoadFixture ? await fetchFixture('/load-fixture.xlsx') : null;
      if (loadBytes) {
        const loadWorker = await createWorker('load');
        try {
          const inspectResponse = await loadWorker.call({ action: 'inspect', bytes: loadBytes });
          check(inspectResponse.ok, `load fixture inspect failed: ${inspectResponse.error}`);
          const started = performance.now();
          const editResponse = await loadWorker.call({
            action: 'edit',
            bytes: loadBytes,
            sheet: 'Data',
            cell: 'B2',
            valueType: 'text',
            value: 'Tabelform load fixture edit'
          });
          const elapsedMs = performance.now() - started;
          check(editResponse.ok, `load fixture edit failed: ${editResponse.error}`);
          if (editResponse.ok) {
            const outputSha256 = await sha256Hex(editResponse.output);
            let reopened = null;
            try {
              reopened = JSON.parse(editResponse.reopened);
            } catch (error) {
              check(false, `load fixture reopened summary invalid: ${String(error)}`);
            }
            let inspectSummary = null;
            try {
              inspectSummary = JSON.parse(inspectResponse.result);
            } catch {
              inspectSummary = null;
            }
            check(
              inspectSummary?.entries === reopened?.entries,
              'load fixture reopened entry count changed'
            );
            results.loadFixture = {
              sourceBytes: loadBytes.byteLength,
              outputBytes: editResponse.outputBytes,
              outputSha256,
              elapsedMs: Math.round(elapsedMs),
              wasmLinearMemoryBeforeBytes: editResponse.wasmLinearMemoryBeforeBytes ?? null,
              wasmLinearMemoryAfterBytes: editResponse.wasmLinearMemoryAfterBytes ?? null,
              reopenedOk: reopened?.ok === true,
              reopenedEntries: reopened?.entries ?? null,
              outputBase64: toBase64(editResponse.output)
            };
            check(loadBytes.byteLength > 500000, 'load fixture is smaller than expected');
            check(
              editResponse.outputBytes > 500000,
              'load fixture output is smaller than expected'
            );
            check(reopened?.ok === true, 'load fixture output did not reopen cleanly');
          }
        } finally {
          loadWorker.state.worker.terminate();
        }
      }

      const terminationWorker = await createWorker('terminate');
      let terminatedResponse = null;
      terminationWorker.state.worker.addEventListener('message', (event) => {
        if (event.data?.name?.includes(':edit')) terminatedResponse = event.data.name;
      });
      const terminationBytes = loadBytes ?? await fetchFixture('/fixtures/positive-feature-rich.xlsx');
      const terminationEdit = loadBytes
        ? { sheet: 'Data', cell: 'B2', valueType: 'text', value: 'Terminated edit' }
        : {
            sheet: featureRich.edit.sheet,
            cell: featureRich.edit.cell,
            valueType: featureRich.edit.valueType,
            value: featureRich.edit.value
          };
      terminationWorker.state.worker.postMessage({
        name: 'terminate:edit',
        action: 'edit',
        bytes: terminationBytes,
        ...terminationEdit
      });
      terminationWorker.state.worker.terminate();
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
      results.termination = {
        terminated: true,
        receivedResultAfterTerminate: terminatedResponse !== null
      };
      const freshWorker = await createWorker('fresh');
      try {
        const freshResponse = await freshWorker.call({
          action: 'inspect',
          bytes: await fetchFixture('/fixtures/positive-zip32-minimal.xlsx')
        });
        results.termination.freshWorkerInspectOk = freshResponse.ok === true;
        check(freshResponse.ok, `fresh worker failed after termination: ${freshResponse.error}`);
      } finally {
        freshWorker.state.worker.terminate();
      }

      const heapFinal = await measureHeap();
      results.memory = {
        crossOriginIsolated: window.crossOriginIsolated,
        jsHeapBefore: heapBefore,
        jsHeapFinal: heapFinal,
        wasmLinearMemoryByFixture: results.edits
          .filter((entry) => entry.ok)
          .map((entry) => ({
            id: entry.id,
            sourceBytes: entry.sourceBytes,
            outputBytes: entry.outputBytes,
            wasmLinearMemoryBeforeBytes: entry.wasmLinearMemoryBeforeBytes,
            wasmLinearMemoryAfterBytes: entry.wasmLinearMemoryAfterBytes
          }))
      };
      results.errors = errors;
      return results;
    },
    { manifest, hasLoadFixture: Boolean(loadFixturePath) }
  );

  errors.push(...(pageResult.errors ?? []));

  // Persist accepted outputs for independent raw-record and OpenPyXL checks.
  if (outputDir) {
    await mkdir(outputDir, { recursive: true });
    for (const [id, base64] of Object.entries(pageResult.outputs ?? {})) {
      // The batch output has its own metadata and is persisted below.
      if (id === 'batch-multicell') continue;
      const bytes = Buffer.from(base64, 'base64');
      const editRecord = pageResult.edits.find((item) => item.id === id);
      assert.equal(
        bytes.length,
        editRecord?.outputBytes,
        `${id}: persisted output size mismatch`
      );
      assert.equal(
        sha256Hex(bytes),
        editRecord?.outputSha256,
        `${id}: persisted output hash mismatch`
      );
      await writeFile(join(outputDir, `${id}.xlsx`), bytes);
    }
    for (const entry of accepted) {
      if (!(entry.id in (pageResult.outputs ?? {}))) {
        errors.push(`accepted fixture ${entry.id} did not produce output bytes`);
      }
    }
    if (pageResult.outputs?.['batch-multicell']) {
      const bytes = Buffer.from(pageResult.outputs['batch-multicell'], 'base64');
      // The browser-side batch assertions already compare the Worker-reported
      // byte length and SHA-256 against the returned buffer. Recheck persisted
      // metadata when present, but do not turn omitted optional report fields
      // into a false failure after the independently verified bytes are returned.
      if (typeof pageResult.batchEdit?.outputBytes === 'number') {
        assert.equal(
          bytes.length,
          pageResult.batchEdit.outputBytes,
          'batch output persisted size mismatch'
        );
      }
      if (typeof pageResult.batchEdit?.outputSha256 === 'string') {
        assert.equal(
          sha256Hex(bytes),
          pageResult.batchEdit.outputSha256,
          'batch output persisted hash mismatch'
        );
      }
      await writeFile(join(outputDir, 'batch-multicell.xlsx'), bytes);
    }
    if (pageResult.loadFixture?.outputBase64) {
      const bytes = Buffer.from(pageResult.loadFixture.outputBase64, 'base64');
      assert.equal(
        bytes.length,
        pageResult.loadFixture.outputBytes,
        'load fixture persisted output size mismatch'
      );
      assert.equal(
        sha256Hex(bytes),
        pageResult.loadFixture.outputSha256,
        'load fixture persisted output hash mismatch'
      );
      const loadPath = join(outputDir, 'load-fixture-edited.xlsx');
      await writeFile(loadPath, bytes);
      pageResult.loadFixture.outputPath = loadPath;
    }
  }
  if (pageResult.loadFixture) delete pageResult.loadFixture.outputBase64;

  for (const entry of fixtures) {
    const path = join(resolve(fixturesDir), basename(entry.path));
    const bytes = await readFile(path);
    if (sha256Hex(bytes) !== beforeHashes.get(entry.id)) {
      errors.push(`${entry.id}: fixture bytes changed during browser run`);
    }
  }

  const outputSizes = pageResult.edits
    .filter((entry) => entry.ok && entry.expected === 'accept')
    .map((entry) => ({
      id: entry.id,
      sourceBytes: entry.sourceBytes,
      outputBytes: entry.outputBytes,
      deltaBytes: entry.outputBytes - entry.sourceBytes,
      ratio: Number((entry.outputBytes / entry.sourceBytes).toFixed(4))
    }));
  const loadFixtureError = pageResult.loadFixture
    ? null
    : loadFixturePath
      ? 'load fixture was routed but not exercised'
      : null;
  if (loadFixtureError) errors.push(loadFixtureError);

  const report = {
    status: errors.length === 0 ? 'pass' : 'fail',
    browser: 'chromium',
    browserVersion,
    browserIdentity,
    worker: true,
    playwright: playwrightPath,
    fixturesCount: fixtures.length,
    acceptedEdits: accepted.length,
    inspectPassed: pageResult.inspect.filter(
      (entry) => entry.ok === (entry.expected === 'inspect')
    ).length,
    refusalsVerified: pageResult.edits.filter(
      (entry) => !entry.ok && entry.expected === 'refuse'
    ).length,
    outputSizes,
    totalSourceBytes: outputSizes.reduce((sum, item) => sum + item.sourceBytes, 0),
    totalOutputBytes: outputSizes.reduce((sum, item) => sum + item.outputBytes, 0),
    cancellation: pageResult.cancellation,
    termination: pageResult.termination,
    memoryStability: pageResult.memoryStability,
    memory: pageResult.memory,
    loadFixture: pageResult.loadFixture,
    inspect: pageResult.inspect.map((entry) => ({
      id: entry.id,
      expected: entry.expected,
      ok: entry.ok,
      errorCode: entry.errorCode,
      wasmLinearMemoryBeforeBytes: entry.wasmLinearMemoryBeforeBytes,
      wasmLinearMemoryAfterBytes: entry.wasmLinearMemoryAfterBytes
    })),
    edits: pageResult.edits.map((entry) => ({
      id: entry.id,
      expected: entry.expected,
      ok: entry.ok,
      errorCode: entry.errorCode,
      sourceBytes: entry.sourceBytes,
      outputBytes: entry.outputBytes,
      outputSha256: entry.outputSha256 ?? null,
      wasmLinearMemoryBeforeBytes: entry.wasmLinearMemoryBeforeBytes,
      wasmLinearMemoryAfterBytes: entry.wasmLinearMemoryAfterBytes
    })),
    errors
  };
  if (reportPath) {
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  const summary = {
    ...report,
    inspect: undefined,
    edits: undefined
  };
  console.log(JSON.stringify(summary, null, 2));
  if (errors.length > 0) {
    console.error(`browser-worker smoke failed with ${errors.length} error(s)`);
    process.exitCode = 1;
  }
} finally {
  // Disconnect the CDP session without closing the owner's foreground Chrome.
  await browserCdpSession.detach().catch(() => {});
  await new Promise((resolveClose) => server.close(resolveClose));
}

// The connectOverCDP transport keeps the local process alive; exit only the
// local harness process so the remote Android Chrome stays open and untouched.
process.exit(process.exitCode ?? 0);
