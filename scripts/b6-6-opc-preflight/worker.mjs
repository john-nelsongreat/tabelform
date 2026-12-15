import { parentPort, workerData } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = join(workerData.pkgDir, 'tabelform_opc_preflight.js');
const wasmPath = join(workerData.pkgDir, 'tabelform_opc_preflight_bg.wasm');
const wasmModule = await import(pathToFileURL(modulePath).href);
await wasmModule.default(new Uint8Array(readFileSync(wasmPath)));

parentPort.on('message', ({ name, bytes }) => {
  try {
    const result = wasmModule.preflight_xlsx(new Uint8Array(bytes));
    parentPort.postMessage({ name, valid: true, result });
  } catch (error) {
    parentPort.postMessage({ name, valid: false, error: String(error?.message || error) });
  }
});
