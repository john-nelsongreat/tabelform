#!/usr/bin/env node
import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { writeXlsxStreamSheets } from 'hucre';

const rows = Number(process.env.XLSX_STRESS_ROWS || 500_000);
const outputDir = process.env.XLSX_STRESS_OUT || '/tmp/tabelform-writer-stress';
mkdirSync(outputDir, { recursive: true });

async function* dataRows() {
  for (let id = 1; id <= rows; id += 1) {
    yield [
      id,
      'ACCT-' + String(id).padStart(7, '0'),
      'Unique customer label ' + id,
      'Region-' + (id % 97),
      (id % 100_000) / 100,
      id % 2 === 0
    ];
  }
}

const outputPath = join(outputDir, 'hucre-500k.xlsx');
const started = performance.now();
const stream = writeXlsxStreamSheets([
  {
    name: 'Data',
    columns: [
      { header: 'ID' },
      { header: 'Account' },
      { header: 'Customer' },
      { header: 'Region' },
      { header: 'Amount' },
      { header: 'Active' }
    ],
    rows: dataRows(),
    freezePane: { rows: 1 },
    autoFilter: { range: 'A1:F' + (rows + 1) }
  },
  {
    name: 'Audit',
    columns: [{ header: 'Message' }],
    rows: [['500k-row stress run']]
  }
], { zip64: true, inlineStrings: true, compress: true });

await pipeline(Readable.fromWeb(stream), createWriteStream(outputPath));
console.log(JSON.stringify({
  candidate: 'hucre@1.4.0',
  rows,
  outputBytes: statSync(outputPath).size,
  elapsedMs: performance.now() - started,
  memory: process.memoryUsage(),
  outputPath
}, null, 2));
