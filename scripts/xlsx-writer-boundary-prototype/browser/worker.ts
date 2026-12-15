import { safeWriteXlsxStreamSheets } from '../hucre-safe-adapter.mjs';

async function readStream(stream: ReadableStream<Uint8Array>): Promise<ArrayBuffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      chunks.push(result.value);
      length += result.value.byteLength;
    }
  } catch (error) {
    try { await reader.cancel(error); } catch {}
    throw error;
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output.buffer;
}

self.addEventListener('message', async (event: MessageEvent<{ caseName: string; length: number }>) => {
  const { caseName, length } = event.data;
  try {
    const value = 'M'.repeat(length);
    const stream = safeWriteXlsxStreamSheets([{
      name: 'Cell Limit',
      columns: [{ header: 'Text' }],
      rows: [[value]]
    }], { zip64: true, inlineStrings: true });
    const buffer = await readStream(stream);
    self.postMessage({ caseName, ok: true, buffer }, [buffer]);
  } catch (error) {
    self.postMessage({
      caseName,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
});
