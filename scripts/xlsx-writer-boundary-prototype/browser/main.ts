declare global {
  interface Window {
    __boundaryResults?: Record<string, { ok: boolean; error?: string; outputBytes?: number }>;
  }
}

const status = document.querySelector<HTMLParagraphElement>('#status');
const link = document.querySelector<HTMLAnchorElement>('#valid-download');
if (!status || !link) throw new Error('Boundary test controls are missing');

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const results: Record<string, { ok: boolean; error?: string; outputBytes?: number }> = {};

worker.addEventListener('message', (event: MessageEvent) => {
  const result = event.data as {
    caseName: string;
    ok: boolean;
    buffer?: ArrayBuffer;
    error?: string;
  };
  if (result.ok && result.buffer) {
    const blob = new Blob([result.buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    link.href = URL.createObjectURL(blob);
    link.hidden = false;
    results[result.caseName] = { ok: true, outputBytes: result.buffer.byteLength };
  } else {
    results[result.caseName] = { ok: false, error: result.error };
  }
  if (results.valid && results.oversized) {
    status.textContent = 'Boundary tests completed';
    window.__boundaryResults = results;
  }
});

worker.postMessage({ caseName: 'valid', length: 32_767 });
worker.postMessage({ caseName: 'oversized', length: 32_768 });
