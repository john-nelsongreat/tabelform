/* global self */
import { validateXlsxArchiveContent } from '/src/core/excel/validate.ts';
import init, { patch_text_cell } from '/prototype-wasm/tabelform_xlsx_hybrid_prototype.js';

await init();
self.postMessage({ name: '__ready__', ready: true });

self.addEventListener('message', ({ data }) => {
  const { name, fileName, bytes } = data;
  const input = new Uint8Array(bytes);
  const validation = validateXlsxArchiveContent({ fileName, bytes: input });
  if (!validation.ok) {
    self.postMessage({
      name,
      ok: false,
      preflightOk: false,
      patchCalled: false,
      errors: validation.errors
    });
    return;
  }

  try {
    const output = patch_text_cell(input, 'Data', 'A1', 'browser worker verified');
    const transferable = output.buffer.slice(
      output.byteOffset,
      output.byteOffset + output.byteLength
    );
    self.postMessage({
      name,
      ok: true,
      preflightOk: true,
      patchCalled: true,
      warnings: validation.warnings,
      output: transferable
    }, [transferable]);
  } catch (error) {
    self.postMessage({
      name,
      ok: false,
      preflightOk: true,
      patchCalled: true,
      errors: [{ code: 'writer-refused', message: String(error?.message || error) }]
    });
  }
});
