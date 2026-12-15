#!/usr/bin/env node
/**
 * B6.6 scratch-only writer probe. Run from an isolated candidate prefix.
 * No package.json or lockfile in Tabelform is changed.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const id = process.env.XLSX_WRITER_CANDIDATE;
const fixture = process.env.XLSX_WRITER_FIXTURE;
const outDir = process.env.XLSX_WRITER_OUT || '/tmp/tabelform-xlsx-writer-research';
if (!id || !fixture) throw new Error('XLSX_WRITER_CANDIDATE and XLSX_WRITER_FIXTURE are required');
mkdirSync(outDir, { recursive: true });
const bytes = new Uint8Array(readFileSync(fixture));
const marker = 'TABELFORM_B66_EDITED_CELL_20261215';
const scenario = process.env.XLSX_WRITER_SCENARIO || 'opaque';
const hash = (v) => createHash('sha256').update(v).digest('hex');
let output;
let readMs = 0;
let editWriteMs;
let before = null;

try {
  const started = performance.now();
  if (id === 'sheetkit') {
    const api = await import('@sheetkit/node');
    const wb = api.Workbook.openBufferSync(bytes);
    readMs = performance.now() - started;
    before = wb.getCellValue('Data', 'B2') ?? null;
    const editStarted = performance.now();
    wb.setCellValue('Data', 'B2', marker);
    output = wb.writeBufferSync();
    editWriteMs = performance.now() - editStarted;
  } else if (id === 'opencalc') {
    const api = await import('@opencalc/engine');
    await api.default();
    const editStarted = performance.now();
    api.session_open(bytes);
    api.session_set_cell(0, 1, 1, marker);
    output = api.session_save_native();
    editWriteMs = performance.now() - editStarted;
    if (!(output instanceof Uint8Array)) output = new Uint8Array(output);
  } else if (id === 'ironsheet') {
    const api = await import('@ironsheet/node');
    const wb = await api.openWorkbook(bytes);
    readMs = performance.now() - started;
    const cell = await wb.readCell('Data', 'B2');
    before = cell?.value ?? null;
    const editStarted = performance.now();
    await wb.patchCell('Data', 'B2', marker);
    output = await wb.write();
    editWriteMs = performance.now() - editStarted;
    const validation = await wb.validate();
    if (validation.summary.errors !== 0) {
      throw new Error('Ironsheet validation failed: ' + JSON.stringify(validation.summary));
    }
  } else if (id === 'office-kit') {
    const io = await import('@office-kit/xlsx/io');
    const wbApi = await import('@office-kit/xlsx/workbook');
    const wsApi = await import('@office-kit/xlsx/worksheet');
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const wb = await io.loadWorkbook(io.fromArrayBuffer(buf));
    readMs = performance.now() - started;
    const ws = wbApi.getSheet(wb, 'Data');
    if (!ws) throw new Error('Data worksheet not found');
    before = wsApi.getCell(ws, 2, 2)?.value ?? null;
    const editStarted = performance.now();
    wsApi.setCell(ws, 2, 2, marker);
    output = await io.workbookToBytes(wb);
    editWriteMs = performance.now() - editStarted;
  } else if (id === 'xlsxflow') {
    const api = await import('@xlsxflow/core');
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const editor = new api.SheetEditor().setCells('Data', { B2: marker });
    const editStarted = performance.now();
    const stream = editor.edit(api.createBlobReader(blob), { maxUncompressedBytes: 256 * 1024 * 1024 });
    output = new Uint8Array(await new Response(stream).arrayBuffer());
    editWriteMs = performance.now() - editStarted;
  } else if (id === 'hucre') {
    const api = await import('hucre');
    const wb = await api.openXlsx(bytes, { maxDecompressedBytes: 512 * 1024 * 1024 });
    readMs = performance.now() - started;
    const sheet = wb.sheets.find((s) => s.name === 'Data');
    if (!sheet) throw new Error('Data worksheet not found');
    before = sheet.rows?.[1]?.[1] ?? null;
    const editStarted = performance.now();
    if (!sheet.rows?.[1]) throw new Error('Data row 2 is missing');
    sheet.rows[1][1] = marker;
    output = await api.saveXlsx(wb);
    editWriteMs = performance.now() - editStarted;
  } else if (id === 'ts-xlsx') {
    const api = await import('@shbernal/ts-xlsx');
    const wb = api.readXlsx(bytes);
    readMs = performance.now() - started;
    const sheet = wb.requireWorksheet('Data');
    const cell = sheet.getCell('B2');
    before = cell.value ?? null;
    const editStarted = performance.now();
    cell.value = marker;
    output = api.writeXlsx(wb);
    editWriteMs = performance.now() - editStarted;
  } else if (id === 'alosha') {
    const { Workbook } = await import('@alosha/xlsx');
    const wb = new Workbook();
    await wb.xlsx.load(bytes);
    readMs = performance.now() - started;
    const ws = wb.getWorksheet('Data');
    if (!ws) throw new Error('Data worksheet not found');
    const cell = ws.getCell('B2');
    before = cell.value ?? null;
    const editStarted = performance.now();
    cell.value = marker;
    output = await wb.xlsx.writeBuffer();
    editWriteMs = performance.now() - editStarted;
  } else if (id === 'xlsx-format') {
    const api = await import('xlsx-format');
    const wb = await api.read(bytes, { type: 'array' });
    readMs = performance.now() - started;
    const ws = wb.Sheets.Data;
    if (!ws) throw new Error('Data worksheet not found');
    before = ws.B2?.v ?? null;
    const editStarted = performance.now();
    ws.B2 = { t: 's', v: marker };
    output = await api.write(wb, { type: 'array', bookType: 'xlsx' });
    editWriteMs = performance.now() - editStarted;
  } else if (id === 'betteroffice') {
    const api = await import('@betteroffice/xlsx');
    await api.initWasm();
    const wb = api.openWorkbook(bytes);
    readMs = performance.now() - started;
    const editStarted = performance.now();
    wb.editCell(0, 1, 1, marker);
    output = wb.save();
    editWriteMs = performance.now() - editStarted;
    wb.dispose();
  } else if (id === 'modern-xlsx') {
    const api = await import('modern-xlsx');
    await api.initWasm();
    const wb = await api.readBuffer(bytes);
    readMs = performance.now() - started;
    const ws = wb.getSheet('Data');
    if (!ws) throw new Error('Data worksheet not found');
    before = ws.cell('B2').value ?? null;
    const editStarted = performance.now();
    ws.cell('B2').value = marker;
    output = await wb.toBuffer();
    editWriteMs = performance.now() - editStarted;
  } else {
    throw new Error('Unknown candidate: ' + id);
  }
  if (!(output instanceof Uint8Array)) output = new Uint8Array(output);
  const outputPath = join(outDir, id + '-' + scenario + '-roundtrip.xlsx');
  writeFileSync(outputPath, output);
  console.log(JSON.stringify({
    candidate: id, status: 'written', sourceBytes: bytes.byteLength, outputBytes: output.byteLength,
    sourceSha256: hash(bytes), outputSha256: hash(output), outputPath,
    readMs: Math.round(readMs * 100) / 100, editWriteMs: Math.round(editWriteMs * 100) / 100,
    memory: {
      rssBytes: process.memoryUsage().rss,
      heapUsedBytes: process.memoryUsage().heapUsed,
      externalBytes: process.memoryUsage().external,
      arrayBuffersBytes: process.memoryUsage().arrayBuffers
    },
    before, expectedCell: marker
  }));
} catch (cause) {
  const error = { name: cause?.name || 'Error', message: String(cause?.message || cause), stack: String(cause?.stack || '').slice(0, 3000) };
  console.log(JSON.stringify({ candidate: id, status: 'error', error, readMs: Math.round(readMs * 100) / 100 }));
  process.exitCode = 1;
}
