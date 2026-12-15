/* global self, Worker */
import init, { preflight_xlsx } from '/pkg/tabelform_opc_preflight.js';

await init();

self.addEventListener('message', ({ data }) => {
  try {
    const result = preflight_xlsx(new Uint8Array(data.bytes));
    self.postMessage({ name: data.name, valid: true, result });
  } catch (error) {
    self.postMessage({ name: data.name, valid: false, error: String(error?.message || error) });
  }
});
