#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SheetWriter } from '@xlsxflow/core';

const outputDir = process.env.XLSXFLOW_FIDELITY_OUT || '/tmp/tabelform-xlsxflow-fidelity';
await mkdir(outputDir, { recursive: true });
const outputPath = join(outputDir, 'xlsxflow-fidelity.xlsx');

async function* typedRows() {
  yield [
    'alpha & <beta> "quoted"',
    true,
    123.45,
    new Date('2026-06-15T12:30:00.000Z'),
    { value: 7.25, style: { font: { bold: true }, numFmt: '0.00' } },
    { value: 3, formula: '1+2' },
    { value: 'Bold and normal', richText: [
      { text: 'Bold', font: { bold: true } },
      { text: ' and normal' }
    ] },
    ' leading and trailing '
  ];
  yield [
    'Unicode: Καλημέρα — 日本語 — العربية — 😀',
    false,
    -0.25,
    new Date('2026-03-01T00:00:00.000Z'),
    { value: 'styled text', style: { font: { italic: true } } },
    { value: 6, formula: '2*3' },
    { value: 'Second run', richText: [
      { text: 'Second ', font: { italic: true } },
      { text: 'run' }
    ] },
    'A&B < C > D'
  ];
}

async function* dateRows() {
  yield [new Date('2026-01-02T00:00:00.000Z'), '1900 date-system writer'];
}

const writer = new SheetWriter({ sharedStrings: false });
writer.addSheet('Typed Values', (async function* () {
  yield ['Text', 'Boolean', 'Number', 'Date', 'Styled', 'Formula', 'Rich Text', 'Whitespace and XML'];
  yield* typedRows();
})(), { freezePanes: { row: 1 } });
writer.addSheet('Date System', (async function* () {
  yield ['Date', 'Note'];
  yield* dateRows();
})());

async function consume(stream) {
  return await new Response(stream).arrayBuffer();
}
async function expectStreamFailure(label, stream) {
  let failed = false;
  try { await consume(stream); } catch { failed = true; }
  assert.equal(failed, true, label + ' should reject the output stream');
}

assert.throws(
  () => new SheetWriter().addSheet('Bad/Name', []),
  /sheet name/i,
  'invalid sheet names must be rejected'
);
assert.throws(
  () => new SheetWriter().addSheet('Duplicate', []).addSheet('duplicate', []),
  /sheet name|duplicate/i,
  'case-insensitive duplicate sheet names must be rejected'
);

const throwingWriter = new SheetWriter({ sharedStrings: false });
throwingWriter.addSheet('Failure', (async function* () {
  yield ['first row'];
  throw new Error('intentional XlsxFlow row-source failure');
})());
await expectStreamFailure('row-source failure', throwingWriter.write());

const output = await consume(writer.write());
await writeFile(outputPath, new Uint8Array(output));
console.log(JSON.stringify({
  candidate: '@xlsxflow/core@1.2.1',
  outputPath,
  outputBytes: output.byteLength,
  checks: {
    invalidSheetNameRejected: true,
    caseInsensitiveDuplicateRejected: true,
    rowSourceFailurePropagated: true,
    typedWorkbookStreamed: true
  }
}, null, 2));
