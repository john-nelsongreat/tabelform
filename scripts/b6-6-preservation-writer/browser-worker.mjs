/* global self */
// Web Worker bridge for the isolated B6.6 preservation writer WASM module.
//
// Messages are plain objects: { name, action, bytes?, sheet?, cell?, valueType?, value? }.
// Responses always echo `name`. Successful inspect/validate responses carry a JSON
// summary string; a successful edit returns the output bytes (transferred) plus the
// reopened JSON summary produced by running the binding's inspectWorkbook on the output.
import init, {
  clearCancel,
  inspectWorkbook,
  preserveEditCell,
  preserveEditCells,
  requestCancel,
  validateWorkbook
} from '/pkg/preservation_writer.js';

let wasmExports = null;
let initialized = false;

function memoryBytes() {
  const buffer = wasmExports?.memory?.buffer;
  return buffer ? buffer.byteLength : null;
}

function errorText(error) {
  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message);
  }
  return String(error);
}

function errorCode(text) {
  const match = /^([a-z0-9-]+):/.exec(text);
  return match ? match[1] : null;
}

function jsHeap() {
  const memory = self.performance?.memory;
  if (!memory) return null;
  return {
    usedJSHeapSize: memory.usedJSHeapSize,
    totalJSHeapSize: memory.totalJSHeapSize,
    jsHeapSizeLimit: memory.jsHeapSizeLimit
  };
}

function baseResponse(data, extra = {}) {
  return {
    name: data.name,
    action: data.action ?? 'inspect',
    wasmLinearMemoryBeforeBytes: memoryBytes(),
    workerJsHeapBefore: jsHeap(),
    ...extra
  };
}

async function handle(data) {
  const action = data.action ?? 'inspect';
  const before = memoryBytes();
  const input = new Uint8Array(data.bytes ?? new ArrayBuffer(0));
  try {
    if (action === 'ping') {
      return baseResponse(data, { ok: true });
    }
    if (action === 'inspect' || action === 'validate') {
      const fn = action === 'validate' ? validateWorkbook : inspectWorkbook;
      const result = fn(input);
      return baseResponse(data, {
        ok: true,
        result,
        wasmLinearMemoryBeforeBytes: before,
        wasmLinearMemoryAfterBytes: memoryBytes()
      });
    }
    if (action === 'edit') {
      const output = preserveEditCell(
        input,
        data.sheet,
        data.cell,
        data.valueType,
        data.value
      );
      const reopened = inspectWorkbook(output);
      return baseResponse(data, {
        ok: true,
        output,
        outputBytes: output.byteLength,
        sourceBytes: input.byteLength,
        reopened,
        wasmLinearMemoryBeforeBytes: before,
        wasmLinearMemoryAfterBytes: memoryBytes(),
        workerJsHeapAfter: jsHeap()
      });
    }
    if (action === 'batch-edit') {
      const edits = Array.isArray(data.edits) ? data.edits : [];
      const output = preserveEditCells(
        input,
        edits.map((edit) => edit.sheet),
        edits.map((edit) => edit.cell),
        edits.map((edit) => edit.valueType),
        edits.map((edit) => edit.value)
      );
      const reopened = inspectWorkbook(output);
      return baseResponse(data, {
        ok: true,
        output,
        outputBytes: output.byteLength,
        sourceBytes: input.byteLength,
        editCount: edits.length,
        reopened,
        wasmLinearMemoryBeforeBytes: before,
        wasmLinearMemoryAfterBytes: memoryBytes(),
        workerJsHeapAfter: jsHeap()
      });
    }
    if (action === 'cancel-edit' || action === 'cancel-batch-edit' || action === 'cancel-inspect') {
      requestCancel();
      try {
        if (action === 'cancel-edit') {
          preserveEditCell(input, data.sheet, data.cell, data.valueType, data.value);
        } else if (action === 'cancel-batch-edit') {
          const edits = Array.isArray(data.edits) ? data.edits : [];
          preserveEditCells(
            input,
            edits.map((edit) => edit.sheet),
            edits.map((edit) => edit.cell),
            edits.map((edit) => edit.valueType),
            edits.map((edit) => edit.value)
          );
        } else {
          inspectWorkbook(input);
        }
        return baseResponse(data, {
          ok: false,
          cancelled: false,
          error: `cancelled operation unexpectedly succeeded (${action})`,
          wasmLinearMemoryBeforeBytes: before,
          wasmLinearMemoryAfterBytes: memoryBytes()
        });
      } catch (error) {
        const message = errorText(error);
        return baseResponse(data, {
          ok: false,
          cancelled: message.startsWith('cancelled:'),
          errorCode: errorCode(message),
          error: message,
          wasmLinearMemoryBeforeBytes: before,
          wasmLinearMemoryAfterBytes: memoryBytes()
        });
      } finally {
        clearCancel();
      }
    }
    return baseResponse(data, { ok: false, error: `unknown action: ${action}` });
  } catch (error) {
    const message = errorText(error);
    return baseResponse(data, {
      ok: false,
      errorCode: errorCode(message),
      error: message,
      wasmLinearMemoryBeforeBytes: before,
      wasmLinearMemoryAfterBytes: memoryBytes()
    });
  }
}

self.addEventListener('message', async ({ data }) => {
  if (!data || typeof data !== 'object') return;
  if (data.name === '__init__') return;
  if (!initialized) {
    self.postMessage({
      name: data.name,
      action: data.action ?? 'inspect',
      ok: false,
      error: 'WASM preservation writer has not initialized'
    });
    return;
  }
  const response = await handle(data);
  if (response.output) {
    const transfer = [response.output.buffer];
    self.postMessage(response, transfer);
  } else {
    self.postMessage(response);
  }
});

try {
  wasmExports = (await init()) ?? {};
  initialized = true;
  self.postMessage({
    name: '__ready__',
    ready: true,
    wasmLinearMemoryBytes: memoryBytes()
  });
} catch (error) {
  self.postMessage({
    name: '__ready__',
    ready: false,
    error: errorText(error)
  });
}
