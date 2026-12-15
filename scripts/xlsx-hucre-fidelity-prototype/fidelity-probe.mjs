#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { writeXlsxStreamSheets } from 'hucre';

const outputDir = process.env.XLSX_FIDELITY_OUT || '/tmp/tabelform-hucre-fidelity';
mkdirSync(outputDir, { recursive: true });
const outputPath = join(outputDir, 'hucre-fidelity.xlsx');

async function* typedRows() {
  yield [
    'alpha & <beta> "quoted"',
    true,
    123.45,
    new Date('2026-06-15T12:30:00.000Z'),
    { value: 7.25, style: { font: { bold: true }, numFmt: '0.00' } },
    { value: 3, formula: '1+2' },
    { richText: [
      { text: 'Bold', font: { bold: true } },
      { text: ' and normal' }
    ] },
    ' leading and trailing '
  ];
  yield [
    'Unicode: Καλημέρα — 日本語 — العربية — 😀',
    false,
    -0.25,
    new Date('1900-03-01T00:00:00.000Z'),
    { value: 'styled text', style: { font: { italic: true } } },
    { value: 6, formula: '2*3' },
    { richText: [
      { text: 'Second ', font: { italic: true } },
      { text: 'run' }
    ] },
    'A&B < C > D'
  ];
}

async function* date1904Rows() {
  yield [new Date('2026-01-02T00:00:00.000Z'), '1904 date-system marker'];
}

async function* validSheets() {
  yield {
    name: 'Typed Values',
    columns: [
      { header: 'Text' },
      { header: 'Boolean' },
      { header: 'Number' },
      { header: 'Date' },
      { header: 'Styled' },
      { header: 'Formula' },
      { header: 'Rich Text' },
      { header: 'Whitespace and XML' }
    ],
    rows: typedRows(),
    freezePane: { rows: 1 },
    autoFilter: { range: 'A1:H3' }
  };
  yield {
    name: 'Date System',
    columns: [{ header: 'Date' }, { header: 'Note' }],
    rows: date1904Rows()
  };
}

async function consume(stream) {
  return await new Response(stream).arrayBuffer();
}

async function expectStreamFailure(label, stream) {
  let failed = false;
  try {
    await consume(stream);
  } catch {
    failed = true;
  }
  assert.equal(failed, true, label + ' should reject the output stream');
}

assert.throws(
  () => writeXlsxStreamSheets([]),
  /at least one sheet/i,
  'empty sheet list must be rejected'
);
assert.throws(
  () => writeXlsxStreamSheets([
    { name: 'Duplicate', rows: [] },
    { name: 'duplicate', rows: [] }
  ]),
  /duplicate sheet name/i,
  'case-insensitive duplicate sheet names must be rejected'
);
assert.throws(
  () => writeXlsxStreamSheets([{ name: 'Bad/Name', rows: [] }]),
  /sheet name/i,
  'invalid worksheet names must be rejected'
);

async function* duplicateLazySheets() {
  yield { name: 'Lazy', rows: [] };
  yield { name: 'lazy', rows: [] };
}
await expectStreamFailure(
  'lazy duplicate sheet names',
  writeXlsxStreamSheets(duplicateLazySheets())
);

async function* throwingRows() {
  yield ['first row'];
  throw new Error('intentional row-source failure');
}
await expectStreamFailure(
  'row-source failure',
  writeXlsxStreamSheets([{ name: 'Failure', rows: throwingRows() }])
);

async function* throwingSheetSource() {
  yield { name: 'First', rows: [['ok']] };
  throw new Error('intentional sheet-source failure');
}
await expectStreamFailure(
  'sheet-source failure',
  writeXlsxStreamSheets(throwingSheetSource())
);

const output = await consume(writeXlsxStreamSheets(validSheets(), {
  dateSystem: '1904',
  inlineStrings: true,
  compress: true,
  zip64: true
}));
await import('node:fs/promises').then(({ writeFile }) => writeFile(outputPath, new Uint8Array(output)));

console.log(JSON.stringify({
  candidate: 'hucre@1.4.0',
  outputPath,
  outputBytes: output.byteLength,
  checks: {
    emptySheetListRejected: true,
    caseInsensitiveDuplicateRejected: true,
    invalidSheetNameRejected: true,
    lazyDuplicateRejected: true,
    rowSourceFailurePropagated: true,
    sheetSourceFailurePropagated: true,
    typedWorkbookStreamed: true
  }
}, null, 2));
