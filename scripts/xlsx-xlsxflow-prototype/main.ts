import './style.css';

declare global {
  interface Window {
    __xlsxflowResult?: {
      rows: number;
      outputBytes: number;
      elapsedMs: number;
      zip64: boolean;
    };
  }
}

const button = document.querySelector<HTMLButtonElement>('#generate');
const status = document.querySelector<HTMLParagraphElement>('#status');
const link = document.querySelector<HTMLAnchorElement>('#download-link');
const metrics = document.querySelector<HTMLPreElement>('#metrics');

if (!button || !status || !link || !metrics) {
  throw new Error('Prototype page controls are missing');
}

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

button.addEventListener('click', () => {
  button.disabled = true;
  link.hidden = true;
  status.textContent = 'Generating workbook in Worker...';
  metrics.textContent = '';
  worker.postMessage({ rows: 100_000 });
});

worker.addEventListener('message', (event: MessageEvent) => {
  const result = event.data as {
    buffer?: ArrayBuffer;
    rows?: number;
    outputBytes?: number;
    elapsedMs?: number;
    zip64?: boolean;
    error?: string;
  };
  if (result.error || !result.buffer) {
    status.textContent = 'Worker failed: ' + (result.error || 'no workbook bytes returned');
    button.disabled = false;
    return;
  }
  const success = result as {
    buffer: ArrayBuffer;
    rows: number;
    outputBytes: number;
    elapsedMs: number;
    zip64: boolean;
  };
  const blob = new Blob([success.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  link.href = URL.createObjectURL(blob);
  link.hidden = false;
  status.textContent = 'Workbook ready';
  metrics.textContent = JSON.stringify({
    rows: success.rows,
    outputBytes: success.outputBytes,
    elapsedMs: success.elapsedMs,
    zip64: success.zip64
  }, null, 2);
  window.__xlsxflowResult = {
    rows: success.rows,
    outputBytes: success.outputBytes,
    elapsedMs: success.elapsedMs,
    zip64: success.zip64
  };
  button.disabled = false;
});

worker.addEventListener('error', (event) => {
  status.textContent = 'Worker failed: ' + event.message;
  button.disabled = false;
});
