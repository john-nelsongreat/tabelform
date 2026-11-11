#!/usr/bin/env node
// P13b: generates the harmless CSV cases with the real export code and writes a manifest.
// Usage: node scripts/spreadsheet-verification/build-cases.mjs
// The guard runs over every cell before anything is written; a violation aborts the run.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createExportFile } from '../../src/core/export/result.ts'
import { serializeCsvWithStats } from '../../src/core/export/serialize.ts'
import {
  CASES,
  allCells,
  expectedFileGrid,
  expectedMitigatedCount,
  toDataset,
} from './cases.mjs'
import { isHarmlessPayload } from './guard.mjs'

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const OUT_DIR = join(ROOT, '.cache', 'spreadsheet-verification')

const encoder = new TextEncoder()

function guardViolations() {
  const violations = []
  for (const testCase of CASES) {
    const fileGrid = expectedFileGrid(testCase)
    const cells = [
      ...allCells(testCase),
      ...fileGrid.headers,
      ...fileGrid.rows.flat(),
    ]
    for (const value of cells) {
      if (!isHarmlessPayload(value)) {
        violations.push({ caseId: testCase.id, value })
      }
    }
  }
  return violations
}

function expectedBytesFor(text, bom) {
  const encoded = encoder.encode(text)
  if (!bom) return encoded
  const bytes = new Uint8Array(encoded.byteLength + 3)
  bytes.set([0xef, 0xbb, 0xbf], 0)
  bytes.set(encoded, 3)
  return bytes
}

function main() {
  const violations = guardViolations()
  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(
        `GUARD VIOLATION in ${violation.caseId}: ${JSON.stringify(violation.value)}`,
      )
    }
    console.error(`aborted: ${violations.length} cell(s) failed the payload guard; nothing was written`)
    process.exit(1)
  }

  const built = []
  for (const testCase of CASES) {
    const dataset = toDataset(testCase)
    const { text, mitigatedCount } = serializeCsvWithStats(dataset, testCase.options)
    const expectedCount = expectedMitigatedCount(testCase)
    if (mitigatedCount !== expectedCount) {
      console.error(
        `${testCase.id}: serializeCsvWithStats mitigated ${mitigatedCount}, the documented rule predicts ${expectedCount}`,
      )
      process.exit(1)
    }

    const file = createExportFile(dataset, undefined, testCase.options)
    if (!file.ok) {
      console.error(`${testCase.id}: createExportFile failed`)
      process.exit(1)
    }
    if (file.mitigatedCount !== mitigatedCount) {
      console.error(`${testCase.id}: createExportFile and serializeCsvWithStats disagree on mitigatedCount`)
      process.exit(1)
    }

    const expectedBytes = expectedBytesFor(text, testCase.options.bom)
    if (file.byteLength !== expectedBytes.byteLength) {
      console.error(`${testCase.id}: byte length ${file.byteLength}, expected ${expectedBytes.byteLength}`)
      process.exit(1)
    }
    for (let index = 0; index < expectedBytes.byteLength; index += 1) {
      if (file.bytes[index] !== expectedBytes[index]) {
        console.error(`${testCase.id}: byte ${index} differs from the serialized text`)
        process.exit(1)
      }
    }

    const fileGrid = expectedFileGrid(testCase)
    built.push({
      testCase,
      file,
      fileGrid,
      mitigatedCount,
      sha256: createHash('sha256').update(file.bytes).digest('hex'),
    })
  }

  mkdirSync(OUT_DIR, { recursive: true })
  const manifestCases = []
  for (const entry of built) {
    const { testCase, file, fileGrid, mitigatedCount, sha256 } = entry
    writeFileSync(join(OUT_DIR, testCase.fileName), file.bytes)
    manifestCases.push({
      id: testCase.id,
      fileName: testCase.fileName,
      purpose: testCase.purpose,
      options: testCase.options,
      headers: testCase.headers,
      rows: testCase.rows,
      expectedFileCells: fileGrid,
      expectedMitigatedCount: expectedMitigatedCount(testCase),
      mitigatedCount,
      byteLength: file.byteLength,
      sha256,
    })
    console.log(
      `${testCase.fileName}: ${file.byteLength} bytes, ${testCase.rows.length} data rows, ` +
        `${mitigatedCount} mitigated, sha256 ${sha256.slice(0, 12)}…`,
    )
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    source: {
      serializer: 'src/core/export/serialize.ts (serializeCsvWithStats)',
      fileBuilder: 'src/core/export/result.ts (createExportFile)',
    },
    expectedCellsNote:
      'headers/rows are the authored dataset; expectedFileCells re-apply the documented apostrophe rule from docs/BEHAVIOR.md section 19 and are not read from the serializer output',
    cases: manifestCases,
  }
  const manifestPath = join(OUT_DIR, 'manifest.json')
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`manifest: ${manifestPath}`)
}

main()
