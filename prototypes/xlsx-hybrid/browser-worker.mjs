/* global self */
import init, { patch_text_cell } from '/pkg/tabelform_xlsx_hybrid_prototype.js';

await init();
self.postMessage({ name: '__ready__', ready: true });

self.addEventListener('message', ({ data }) => {
  const { name, bytes } = data;
  try {
    const output = patch_text_cell(new Uint8Array(bytes), 'Data', 'A1', 'browser worker verified');
    const transferable = output.buffer.slice(
      output.byteOffset,
      output.byteOffset + output.byteLength
    );
    self.postMessage({ name, ok: true, output: transferable }, [transferable]);
  } catch (error) {
    self.postMessage({
      name,
      ok: false,
      error: String(error?.message || error)
    });
  }
});
