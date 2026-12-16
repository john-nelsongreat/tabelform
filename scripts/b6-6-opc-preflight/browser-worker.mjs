/* global self */
import init, { preflight_xlsx } from '/pkg/tabelform_opc_preflight.js';

let initialized = false;
self.addEventListener('message', ({ data }) => {
  if (data?.name === '__init__') return;
  if (!initialized) {
    self.postMessage({ name: data?.name, valid: false, error: 'WASM preflight has not initialized' });
    return;
  }
  try {
    const result = preflight_xlsx(new Uint8Array(data.bytes));
    self.postMessage({ name: data.name, valid: true, result });
  } catch (error) {
    self.postMessage({ name: data.name, valid: false, error: String(error?.message || error) });
  }
});

try {
  await init();
  initialized = true;
  self.postMessage({ name: '__ready__', ready: true });
} catch (error) {
  self.postMessage({
    name: '__ready__',
    ready: false,
    error: String(error?.stack || error?.message || error)
  });
}
