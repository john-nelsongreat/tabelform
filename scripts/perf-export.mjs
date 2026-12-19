#!/usr/bin/env node
// Reports export-core timing on the 100,000-row synthetic file. Not a test, no assertions:
// Node timings only approximate how long a browser main thread would block.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { createExportFile, createExportSummary } from '../src/core/export/result.ts'
import { serializeCsvWithStats } from '../src/core/export/serialize.ts'
import { importCsv } from '../src/core/import/import-csv.ts'
import { applyOperations } from '../src/core/operations/applyOperations.ts'
import { LARGE_FIXTURE_PATH, generateLargeCsv } from './gen-large-fixture.mjs'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))

function loadFixture() {
  try {
    return readFileSync(LARGE_FIXTURE_PATH)
  } catch {
    const generated = Buffer.from(generateLargeCsv(), 'utf8')
    mkdirSync(join(ROOT, '.cache'), { recursive: true })
    writeFileSync(LARGE_FIXTURE_PATH, generated)
    return generated
  }
}

const bytes = loadFixture()
console.log(`fixture: ${relative(ROOT, LARGE_FIXTURE_PATH)} (${bytes.length} bytes)`)

const timed = (label, run) => {
  const start = performance.now()
  const value = run()
  const ms = performance.now() - start
  console.log(`${label}: ${ms.toFixed(1)} ms`)
  return value
}

const imported = timed('import (importCsv)', () => importCsv(bytes))
if (!imported.ok) {
  console.error(`import failed: ${imported.errors.map((error) => error.message).join('; ')}`)
  process.exit(1)
}
const dataset = imported.dataset
console.log(`data rows: ${dataset.rows.length}, columns: ${dataset.columns.length}`)

const trimAll = { type: 'trim', scope: { kind: 'all' } }
const removeEmptyRows = { type: 'removeEmptyRows' }
const applied = timed('apply operations (trim all, remove empty rows)', () =>
  applyOperations(dataset, [trimAll, removeEmptyRows]),
)
if (!applied.ok) {
  console.error(`apply failed: ${applied.errors.map((error) => error.message).join('; ')}`)
  process.exit(1)
}

const summary = timed('formula detection + export summary', () =>
  createExportSummary(applied.dataset, applied.rowSources),
)
console.log(
  `formula summary: ${summary.formula.flaggedCellCount} flagged cells, ` +
    `${summary.formula.flaggedHeaderCount} flagged headers, ${summary.formula.examples.length} examples`,
)

const plain = timed('serialize CSV (default: UTF-8, CRLF, no BOM)', () =>
  serializeCsvWithStats(applied.dataset, {
    bom: false,
    newline: 'crlf',
    mitigateFormulaLike: false,
  }),
)
console.log(`output bytes: ${Buffer.byteLength(plain.text, 'utf8')}, mitigated cells: ${plain.mitigatedCount}`)

const mitigated = timed('serialize CSV (formula mitigation on)', () =>
  serializeCsvWithStats(applied.dataset, {
    bom: false,
    newline: 'crlf',
    mitigateFormulaLike: true,
  }),
)
console.log(`output bytes: ${Buffer.byteLength(mitigated.text, 'utf8')}, mitigated cells: ${mitigated.mitigatedCount}`)

const file = timed('export file (serialize + encode + summary)', () =>
  createExportFile(applied.dataset, applied.rowSources, {
    bom: false,
    newline: 'crlf',
    mitigateFormulaLike: false,
  }),
)
console.log(
  `file: ${file.byteLength} bytes, rows ${file.rowCount}, columns ${file.columnCount}, ` +
    `mitigated ${file.mitigatedCount}`,
)
