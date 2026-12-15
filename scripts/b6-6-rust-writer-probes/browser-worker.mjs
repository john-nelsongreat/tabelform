/* global self */
import initPreflight, { preflight_xlsx } from '/preflight/tabelform_opc_preflight.js';
import initSheetpatch, { sheetpatch_set_text } from '/writer/wasm-sheetpatch/sheetpatch.js';

await initPreflight();
await initSheetpatch();
self.postMessage({ name: '__ready__', ready: true });

self.onmessage = async (event) => {
  const { name, bytes } = event.data;
  try {
    const input = new Uint8Array(bytes);
    const preflight = JSON.parse(preflight_xlsx(input));
    let output;
    let writer;
    if (preflight.zip64) {
      const api = await import('/writer/wasm-rxls/rxls.js');
      await api.default();
      output = api.rxls_set_text(input, 'Data', 1, 1, 'TABELFORM_B66_EDITED_CELL_20261215');
      writer = 'rxls-zip64-fallback';
    } else {
      output = sheetpatch_set_text(input, 'Data', 'B2', 'TABELFORM_B66_EDITED_CELL_20261215');
      writer = 'sheetpatch-byte-preserving';
    }
    const result = output instanceof Uint8Array ? output : new Uint8Array(output);
    self.postMessage({
      name,
      valid: true,
      preflight,
      writer,
      durationMs: performance.now() - event.data.startedAt,
      output: result.buffer
    }, [result.buffer]);
  } catch (error) {
    self.postMessage({
      name,
      valid: false,
      error: String(error?.message || error)
    });
  }
};
