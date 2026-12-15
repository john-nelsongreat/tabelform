#!/usr/bin/env node
import assert from 'node:assert/strict';
import { SheetWriter } from '@xlsxflow/core';

const rows = 1_048_577;
async function* values() {
  for (let id = 1; id <= rows; id += 1) yield [id];
}

const writer = new SheetWriter({ sharedStrings: false });
writer.addSheet('Data', values());
let error = null;
try {
  await new Response(writer.write()).arrayBuffer();
} catch (caught) {
  error = caught instanceof Error ? caught.message : String(caught);
}
assert.ok(error, 'XlsxFlow must refuse a worksheet beyond Excel row 1,048,576');
assert.match(error, /Row 1048577 is past Excel's last row/i);
console.log(JSON.stringify({
  candidate: '@xlsxflow/core@1.2.1',
  rowsAttempted: rows,
  status: 'pass',
  refusal: error
}, null, 2));
