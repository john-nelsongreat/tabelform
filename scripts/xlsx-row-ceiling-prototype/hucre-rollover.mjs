#!/usr/bin/env node
import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { writeXlsxStreamSheets } from 'hucre';

const rows = 1_048_577;
const outputDir = process.env.XLSX_ROW_CEILING_OUT || '/tmp/tabelform-row-ceiling';
mkdirSync(outputDir, { recursive: true });

async function* values() {
  for (let id = 1; id <= rows; id += 1) yield [id];
}

const outputPath = join(outputDir, 'hucre-row-ceiling.xlsx');
const started = performance.now();
const stream = writeXlsxStreamSheets([{
  name: 'Data',
  columns: [{ header: 'ID' }],
  rows: values()
}], { zip64: true, inlineStrings: true, compress: true });
await pipeline(Readable.fromWeb(stream), createWriteStream(outputPath));
console.log(JSON.stringify({
  candidate: 'hucre@1.4.0',
  rowsProvided: rows,
  outputBytes: statSync(outputPath).size,
  elapsedMs: performance.now() - started,
  outputPath
}, null, 2));
