import { safeWriteXlsxStreamSheets } from '../hucre-safe-adapter.mjs';

self.addEventListener('message', async (event: MessageEvent<{ caseName: string; length: number }>) => {
  const { caseName, length } = event.data;
  try {
    const value = 'M'.repeat(length);
    const stream = safeWriteXlsxStreamSheets([{
      name: 'Cell Limit',
      columns: [{ header: 'Text' }],
      rows: [[value]]
    }], { zip64: true, inlineStrings: true });
    const buffer = await new Response(stream).arrayBuffer();
    self.postMessage({ caseName, ok: true, buffer }, [buffer]);
  } catch (error) {
    self.postMessage({
      caseName,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
});
