#!/usr/bin/env node
import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { SheetWriter } from '@xlsxflow/core';

const rows = Number(process.env.XLSX_STRESS_ROWS || 500_000);
const outputDir = process.env.XLSX_STRESS_OUT || '/tmp/tabelform-writer-stress';
mkdirSync(outputDir, { recursive: true });

async function* dataRows() {
  yield ['ID', 'Account', 'Customer', 'Region', 'Amount', 'Active'];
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

const writer = new SheetWriter({ sharedStrings: false });
writer.addSheet('Data', dataRows(), { freezePanes: { row: 1 } });
writer.addSheet('Audit', [['Message'], ['500k-row stress run']]);

const outputPath = join(outputDir, 'xlsxflow-500k.xlsx');
const started = performance.now();
await pipeline(Readable.fromWeb(writer.write()), createWriteStream(outputPath));
console.log(JSON.stringify({
  candidate: '@xlsxflow/core@1.2.1',
  rows,
  outputBytes: statSync(outputPath).size,
  elapsedMs: performance.now() - started,
  memory: process.memoryUsage(),
  outputPath
}, null, 2));
