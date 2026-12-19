#!/usr/bin/env node
// Reports import-core timing on the 100,000-row synthetic file. Not a test, no assertions:
// Node timings only approximate how long a browser main thread would block.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { buildDataset } from '../src/core/import/dataset.ts'
import { decodeBytes } from '../src/core/import/decode.ts'
import { detectDelimiter, parseCsv } from '../src/core/import/parse.ts'
import { LARGE_FIXTURE_PATH, generateLargeCsv } from './gen-large-fixture.mjs'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))
const bytes = Buffer.from(generateLargeCsv(), 'utf8')
mkdirSync(join(ROOT, '.cache'), { recursive: true })
writeFileSync(LARGE_FIXTURE_PATH, bytes)
console.log(`fixture: ${relative(ROOT, LARGE_FIXTURE_PATH)} (${bytes.length} bytes)`)

const timed = (label, run) => {
  const start = performance.now()
  const value = run()
  const ms = performance.now() - start
  console.log(`${label}: ${ms.toFixed(1)} ms`)
  return value
}

const decoded = timed('decode', () => decodeBytes(bytes, 'utf-8'))
const resolution = timed('detect delimiter', () => detectDelimiter(decoded.text))
const parsed = timed('parse (Papa)', () => parseCsv(decoded.text, resolution.delimiter))
const built = timed('build dataset', () => buildDataset(parsed.records, 1))

console.log(`delimiter: ${JSON.stringify(resolution.delimiter)} (${resolution.source})`)
console.log(`records: ${parsed.records.length}, data rows: ${built.dataset.rows.length}`)
console.log(`issues: ${decoded.warnings.length + parsed.errors.length + built.warnings.length}`)
