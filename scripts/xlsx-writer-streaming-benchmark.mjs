#!/usr/bin/env node
/** 100k-row async-iterable new-workbook stream probe for XlsxFlow. */
import { createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SheetWriter } from '@xlsxflow/core';

const rows = Number(process.env.XLSX_WRITER_ROWS || 100_000);
const outDir = process.env.XLSX_WRITER_OUT || '/tmp/tabelform-xlsx-writer-research';
mkdirSync(outDir, { recursive: true });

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
  for (let i = 1; i <= rows; i++) {
    yield [i, 'ACCT-' + String(i).padStart(6, '0'), regions[i % 4], i % 1000,
      { value: (i % 100) * 1.17, style: { numFmt: '#,##0.00' } },
      i % 3 ? 'Open' : 'Closed'];
  }
}

const writer = new SheetWriter({ sharedStrings: false });
writer.addSheet('Data', generateRows(), {
  freezePanes: { row: 1 },
  tables: [{
    name: 'AccountTable', ref: 'A1:F' + (rows + 1),
    columns: ['ID', 'Account', 'Region', 'Units', 'UnitPrice', 'Status'],
    style: 'TableStyleMedium2'
  }],
  dataValidations: [{
    sqref: 'D2:D' + (rows + 1), type: 'whole', operator: 'greaterThan', formula1: 0
  }]
});
writer.addSheet('Audit', [['Created by XlsxFlow streaming writer']], { state: 'veryHidden' });

const outputPath = join(outDir, 'xlsxflow-streamed-' + rows + '.xlsx');
const started = performance.now();
await pipeline(Readable.fromWeb(writer.write()), createWriteStream(outputPath));
console.log(JSON.stringify({
  candidate: 'xlsxflow', rows, outputPath,
  outputBytes: (await import('node:fs')).statSync(outputPath).size,
  elapsedMs: Math.round((performance.now() - started) * 100) / 100,
  memory: {
    rssBytes: process.memoryUsage().rss,
    heapUsedBytes: process.memoryUsage().heapUsed,
    externalBytes: process.memoryUsage().external,
    arrayBuffersBytes: process.memoryUsage().arrayBuffers
  }
}));
