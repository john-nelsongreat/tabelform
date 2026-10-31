#!/usr/bin/env node
// Reports cleaning-operation timing on the 100,000-row synthetic file. Not a test, no
// assertions: Node timings only approximate how long a browser main thread would block.
import { performance } from 'node:perf_hooks'
import { buildDataset } from '../src/core/import/dataset.ts'
import { decodeBytes } from '../src/core/import/decode.ts'
import { detectDelimiter, parseCsv } from '../src/core/import/parse.ts'
import { applyOperations, previewStep } from '../src/core/operations/applyOperations.ts'
import { generateLargeCsv } from './gen-large-fixture.mjs'

const bytes = Buffer.from(generateLargeCsv(), 'utf8')
const decoded = decodeBytes(bytes, 'utf-8')
const resolution = detectDelimiter(decoded.text)
const parsed = parseCsv(decoded.text, resolution.delimiter)
const { dataset } = buildDataset(parsed.records, 1)

const trimAll = { type: 'trim', scope: { kind: 'all' } }
const removeEmptyRows = { type: 'removeEmptyRows' }

/** Every cell gets outer spaces, so a trim has to rewrite all of them. */
const padded = {
  columns: dataset.columns,
  rows: dataset.rows.map((row) => row.map((cell) => `  ${cell}  `)),
}

/** Every tenth row is whitespace-only and gets removed; the other rows stay clean. */
const sparse = {
  columns: dataset.columns,
  rows: dataset.rows.map((row, index) =>
    index % 10 === 0 ? row.map(() => '   ') : row,
  ),
}

/** Every tenth source row is repeated once: 110,000 rows with 10,000 exact duplicates. */
const duplicated = {
  columns: dataset.columns,
  rows: dataset.rows.flatMap((row, index) => (index % 10 === 9 ? [row, row] : [row])),
}

/** All 600,000 cells are exactly empty, so a fill rewrites every one of them. */
const allMissing = {
  columns: dataset.columns,
  rows: dataset.rows.map((row) => row.map(() => '')),
}

const allColumnRefs = dataset.columns.map(({ name, occurrence }) => ({ name, occurrence }))

const removeDuplicates = (keep) => ({
  type: 'removeDuplicates',
  keys: { kind: 'all' },
  keep,
  caseSensitive: true,
  compareAfterTrim: false,
})

const fillAllMissing = {
  type: 'handleMissingValues',
  action: { kind: 'fill', columns: allColumnRefs, value: 'unknown' },
}

const timed = (label, run) => {
  const start = performance.now()
  const value = run()
  const ms = performance.now() - start
  console.log(`${label}: ${ms.toFixed(1)} ms`)
  return value
}

function describe(label, result) {
  if (!result.ok) {
    console.log(`${label}: FAILED (${result.errors.length} errors)`)
    return
  }
  const last = result.steps[result.steps.length - 1]
  console.log(
    `${label}: rows ${last?.rowsIn ?? dataset.rows.length} -> ${last?.rowsOut ?? dataset.rows.length}, ` +
      `values changed ${last?.valuesChanged ?? 0}, rows removed ${last?.rowsRemoved ?? 0}, ` +
      `cumulative ${result.cumulative.valuesChanged} changed / ${result.cumulative.rowsRemoved} removed`,
  )
}

console.log(`data rows: ${dataset.rows.length}, columns: ${dataset.columns.length}`)

const cleanTrim = timed('trim all (clean data)', () => applyOperations(dataset, [trimAll]))
describe('trim all (clean data)', cleanTrim)

const paddedTrim = timed('trim all (600,000 padded cells)', () => applyOperations(padded, [trimAll]))
describe('trim all (600,000 padded cells)', paddedTrim)

const sparseRemove = timed('remove empty rows (10,000 whitespace-only rows)', () =>
  applyOperations(sparse, [removeEmptyRows]),
)
describe('remove empty rows (10,000 whitespace-only rows)', sparseRemove)

const chained = timed('trim all then remove empty rows', () =>
  applyOperations(sparse, [trimAll, removeEmptyRows]),
)
describe('trim all then remove empty rows', chained)

const dedupeFirst = timed('remove duplicates, all columns, keep first (110,000 rows)', () =>
  applyOperations(duplicated, [removeDuplicates('first')]),
)
describe('remove duplicates, all columns, keep first (110,000 rows)', dedupeFirst)

const dedupeLast = timed('remove duplicates, all columns, keep last (110,000 rows)', () =>
  applyOperations(duplicated, [removeDuplicates('last')]),
)
describe('remove duplicates, all columns, keep last (110,000 rows)', dedupeLast)

const filled = timed('fill all columns (600,000 empty cells)', () =>
  applyOperations(allMissing, [fillAllMissing]),
)
describe('fill all columns (600,000 empty cells)', filled)

const preview = timed('preview remove empty rows after trim all', () =>
  previewStep(padded, [trimAll], removeEmptyRows),
)
console.log(
  preview.ok
    ? `preview report: values changed ${preview.step.valuesChanged}, rows removed ${preview.step.rowsRemoved}`
    : `preview report: FAILED (${preview.errors.length} errors)`,
)
