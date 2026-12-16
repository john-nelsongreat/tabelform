import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';

const [pkgDir, fixtureDir, securityDir] = process.argv.slice(2);
if (!pkgDir || !fixtureDir || !securityDir) {
  throw new Error('usage: node smoke.mjs PKG_DIR FIXTURE_DIR SECURITY_DIR');
}
const cases = [
  { name: 'valid', path: fixtureDir + '/feature-rich-opaque.xlsx', expected: true },
  { name: 'zip64', path: securityDir + '/zip64.xlsx', expected: true },
  { name: 'crc', path: securityDir + '/crc.xlsx', expected: false },
  { name: 'duplicate', path: securityDir + '/duplicate.xlsx', expected: false },
  { name: 'duplicate-critical', path: securityDir + '/duplicate-critical.xlsx', expected: false },
  { name: 'traversal', path: securityDir + '/traversal.xlsx', expected: false },
  { name: 'oversized', path: securityDir + '/oversized.xlsx', expected: false },
  { name: 'zip64-eocd-flood', path: securityDir + '/zip64-eocd-flood.xlsx', expected: false }
];
const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
  workerData: { pkgDir }
});
const results = [];
try {
  for (const test of cases) {
    const bytes = new Uint8Array(readFileSync(test.path));
    const result = await new Promise((resolve, reject) => {
      const onError = error => { worker.off('message', onMessage); reject(error); };
      const onMessage = message => {
        if (message.name !== test.name) return;
        worker.off('error', onError);
        resolve(message);
      };
      worker.once('error', onError);
      worker.on('message', onMessage);
      worker.postMessage({ name: test.name, bytes }, [bytes.buffer]);
    });
    assert.equal(result.valid, test.expected, test.name + ': ' + (result.error || result.result));
    if (result.valid) {
      const report = JSON.parse(result.result);
      assert.equal(report.zip64, test.name === 'zip64', test.name + ': ZIP64 classification mismatch');
    }
    results.push(result);
  }
} finally {
  await worker.terminate();
}
console.log(JSON.stringify({ status: 'pass', worker: true, results }, null, 2));
