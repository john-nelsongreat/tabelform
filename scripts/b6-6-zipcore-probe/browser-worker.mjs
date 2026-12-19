/* global self */
import init, {
  zipcore_copy_xlsx,
  zip_crate_copy_xlsx
} from './zipcore_probe.js';

try {
  await init();
  self.postMessage({ name: '__ready__', ready: true });
} catch (error) {
  self.postMessage({ name: '__ready__', ready: false, error: String(error) });
}

self.onmessage = ({ data }) => {
  const started = performance.now();
  try {
    const bytes = new Uint8Array(data.bytes);
    const output = data.engine === 'zipcore'
      ? zipcore_copy_xlsx(bytes)
      : zip_crate_copy_xlsx(bytes);
    self.postMessage({
      name: data.name,
      valid: true,
      elapsedMs: performance.now() - started,
      output
    }, [output.buffer]);
  } catch (error) {
    self.postMessage({
      name: data.name,
      valid: false,
      elapsedMs: performance.now() - started,
      error: String(error)
    });
  }
};
