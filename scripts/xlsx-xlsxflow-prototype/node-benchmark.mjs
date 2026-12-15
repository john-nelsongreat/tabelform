#!/usr/bin/env node
import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { SheetWriter } from '@xlsxflow/core';

const rows = Number(process.env.XLSX_WRITER_ROWS || 100_000);
const outputDir = process.env.XLSX_WRITER_OUT || '/tmp/tabelform-xlsxflow-prototype';
mkdirSync(outputDir, { recursive: true });

async function* generateRows() {
  yield [
    { value: 'ID', style: { font: { bold: true } } },
    { value: 'Account', style: { font: { bold: true } } },
    { value: 'Region', style: { font: { bold: true } } },
    { value: 'Units', style: { font: { bold: true } } },
    { value: 'UnitPrice', style: { font: { bold: true } } },
    { value: 'Status', style: { font: { bold: true } } }
  ];
  const regions = ['North', 'South', 'East', 'West'];
  for (let id = 1; id <= rows; id += 1) {
    yield [
      id,
      'ACCT-' + String(id).padStart(6, '0'),
      regions[id % 4],
      id % 1000,
      { value: (id % 100) * 1.17, style: { numFmt: '#,##0.00' } },
      id % 3 ? 'Open' : 'Closed'
    ];
  }
}

const writer = new SheetWriter({ sharedStrings: false });
writer.addSheet('Data', generateRows(), {
  freezePanes: { row: 1 },
  tables: [{
    name: 'AccountTable',
    ref: 'A1:F' + (rows + 1),
    columns: ['ID', 'Account', 'Region', 'Units', 'UnitPrice', 'Status'],
    style: 'TableStyleMedium2'
  }],
  dataValidations: [{
    sqref: 'D2:D' + (rows + 1),
    type: 'whole',
    operator: 'greaterThan',
    formula1: 0
  }]
});
writer.addSheet('Audit', [['Created by XlsxFlow streaming writer']], { state: 'veryHidden' });

const outputPath = join(outputDir, 'xlsxflow-node-output.xlsx');
const started = performance.now();
await pipeline(Readable.fromWeb(writer.write()), createWriteStream(outputPath));
console.log(JSON.stringify({
  candidate: '@xlsxflow/core@1.2.1',
  operation: 'new-workbook-multi-sheet-stream',
  rows,
  outputPath,
  outputBytes: statSync(outputPath).size,
  elapsedMs: performance.now() - started,
  memory: process.memoryUsage()
}, null, 2));
