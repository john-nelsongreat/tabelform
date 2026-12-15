#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeXlsxStreamSheets } from 'hucre';
import { safeWriteXlsxStreamSheets } from './hucre-safe-adapter.mjs';
import { SheetWriter } from '@xlsxflow/core';

const out = process.env.XLSX_BOUNDARY_OUT || '/tmp/tabelform-xlsx-boundaries';
await mkdir(out, { recursive: true });

async function consume(stream) {
  return await new Response(stream).arrayBuffer();
}
async function oversizeRefused(candidate, makeStream) {
  try {
    const stream = makeStream();
    await consume(stream);
    return { candidate, refused: false };
  } catch (error) {
    return { candidate, refused: true, error: error instanceof Error ? error.message : String(error) };
  }
}

const maxText = 'M'.repeat(32_767);
const overText = 'X'.repeat(32_768);

const hucreValid = await consume(writeXlsxStreamSheets([{
  name: 'Cell Limit',
  columns: [{ header: 'Text' }],
  rows: [[maxText]]
}], { zip64: true, inlineStrings: true }));
await writeFile(join(out, 'hucre-max-cell.xlsx'), new Uint8Array(hucreValid));

const xlsxflowValidWriter = new SheetWriter({ sharedStrings: false });
xlsxflowValidWriter.addSheet('Cell Limit', [['Text'], [maxText]]);
const xlsxflowValid = await consume(xlsxflowValidWriter.write());
await writeFile(join(out, 'xlsxflow-max-cell.xlsx'), new Uint8Array(xlsxflowValid));

const hucreOversize = await oversizeRefused('hucre@1.4.0 direct library', () => writeXlsxStreamSheets([{
  name: 'Too Long',
  columns: [{ header: 'Text' }],
  rows: [[overText]]
}], { zip64: true, inlineStrings: true }));

const hucreAdapterOversize = await oversizeRefused('Hucre adapter cell guard', () => safeWriteXlsxStreamSheets([{
  name: 'Too Long',
  columns: [{ header: 'Text' }],
  rows: [[overText]]
}], { zip64: true, inlineStrings: true }));

const hucreAdapterRichTextOversize = await oversizeRefused('Hucre adapter rich-text guard', () => safeWriteXlsxStreamSheets([{
  name: 'Rich Text',
  columns: [{ header: 'Text' }],
  rows: [[{ value: '', richText: [{ text: 'R'.repeat(16_384) }, { text: 'R'.repeat(16_384) }] }]]
}], { zip64: true, inlineStrings: true }));

const hucreAdapterHeaderOversize = await oversizeRefused('Hucre adapter header guard', () => safeWriteXlsxStreamSheets([{
  name: 'Long Header',
  columns: [{ header: overText }],
  rows: []
}], { zip64: true, inlineStrings: true }));

const xlsxflowOversize = await oversizeRefused('@xlsxflow/core@1.2.1', () => {
  const writer = new SheetWriter({ sharedStrings: false });
  writer.addSheet('Too Long', [['Text'], [overText]]);
  return writer.write();
});

const rolloverStream = writeXlsxStreamSheets([{
  name: 'Data',
  columns: [{ header: 'ID' }, { header: 'Label' }],
  rows: (async function* () {
    for (let id = 1; id <= 5; id += 1) yield [id, 'Row ' + id];
  })(),
  maxRowsPerSheet: 3
}], { zip64: true, inlineStrings: true });
const rollover = await consume(rolloverStream);
await writeFile(join(out, 'hucre-row-rollover.xlsx'), new Uint8Array(rollover));

const report = {
  excelCellTextLimit: 32_767,
  validMaxLength: 32_767,
  oversizedLength: 32_768,
  hucreOversize,
  hucreAdapterOversize,
  hucreAdapterRichTextOversize,
  hucreAdapterHeaderOversize,
  xlsxflowOversize,
  hucreRollover: {
    outputBytes: rollover.byteLength,
    maxRowsPerSheet: 3,
    expectedSheets: ['Data', 'Data_2', 'Data_3']
  },
  pass: hucreAdapterOversize.refused
    && hucreAdapterRichTextOversize.refused
    && hucreAdapterHeaderOversize.refused
    && xlsxflowOversize.refused
};
await writeFile(join(out, 'boundary-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.pass) process.exitCode = 1;
