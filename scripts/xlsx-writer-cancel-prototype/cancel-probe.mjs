#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeXlsxStreamSheets } from 'hucre';
import { SheetWriter } from '@xlsxflow/core';

const outputDir = process.env.XLSX_CANCEL_OUT || '/tmp/tabelform-writer-cancel';
mkdirSync(outputDir, { recursive: true });

function createTrackedRows(label, total) {
  const state = { produced: 0, finalized: false };
  async function* rows() {
    try {
      for (let id = 1; id <= total; id += 1) {
        state.produced += 1;
        yield [id, label + '-' + id, 'Payload '.repeat(8)];
      }
    } finally {
      state.finalized = true;
    }
  }
  return { state, rows: rows() };
}

async function cancelAfterRows(candidate, stream, state, total) {
  const reader = stream.getReader();
  let reads = 0;
  try {
    while (state.produced === 0 && reads < 1000) {
      const result = await reader.read();
      if (result.done) throw new Error(candidate + ': stream closed before row source started');
      reads += 1;
    }
    assert.ok(state.produced > 0, candidate + ': source was never pulled');
    await reader.cancel('prototype cancellation after first source rows');
    for (let attempt = 0; attempt < 100 && !state.finalized; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(state.finalized, true, candidate + ': cancellation did not close the row iterator');
    assert.ok(state.produced < total, candidate + ': cancellation did not stop row generation');
    return {
      candidate,
      status: 'pass',
      rowsProducedBeforeCancellation: state.produced,
      totalRowsAvailable: total,
      readCallsBeforeCancellation: reads,
      sourceIteratorFinalized: state.finalized
    };
  } finally {
    try { await reader.releaseLock(); } catch {}
  }
}

const total = 1_000_000;
const hucreRows = createTrackedRows('HUCRE', total);
const hucreStream = writeXlsxStreamSheets([{
  name: 'Data',
  columns: [{ header: 'ID' }, { header: 'Label' }, { header: 'Payload' }],
  rows: hucreRows.rows
}], { zip64: true, inlineStrings: true, compress: true });
const hucreResult = await cancelAfterRows('hucre@1.4.0', hucreStream, hucreRows.state, total);

const xlsxflowRows = createTrackedRows('XLSXFLOW', total);
const xlsxflowWriter = new SheetWriter({ sharedStrings: false });
xlsxflowWriter.addSheet('Data', xlsxflowRows.rows);
const xlsxflowStream = xlsxflowWriter.write();
const xlsxflowResult = await cancelAfterRows('@xlsxflow/core@1.2.1', xlsxflowStream, xlsxflowRows.state, total);

const report = {
  operation: 'cancel-stream-after-source-start',
  totalRowsAvailable: total,
  results: [hucreResult, xlsxflowResult]
};
await writeFile(join(outputDir, 'cancellation-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
