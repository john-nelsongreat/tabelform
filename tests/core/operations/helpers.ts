import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { importCsv } from '../../../src/core/import/import-csv'
import type { ApplyOperationsResult, StepReport } from '../../../src/core/operations/types'
import type { Cell, Column, Dataset } from '../../../src/core/types'

export const FIXTURES = resolve(process.cwd(), 'fixtures')

export function importFixtureDataset(file: string): Dataset {
  const result = importCsv(readFileSync(join(FIXTURES, file)))
  if (!result.ok) {
    throw new Error(
      `fixture ${file} did not import: ${result.errors.map((error) => error.code).join(', ')}`,
    )
  }
  return result.dataset
}

/** Freezes every array and object the operations must treat as read-only. */
export function freezeDataset(dataset: Dataset): Dataset {
  for (const column of dataset.columns) Object.freeze(column)
  Object.freeze(dataset.columns)
  for (const row of dataset.rows) Object.freeze(row)
  Object.freeze(dataset.rows)
  return Object.freeze(dataset)
}

export function column(id: string, name: string, occurrence = 1, synthetic = false): Column {
  return { id, name, occurrence, rawHeader: name, synthetic }
}

export function makeDataset(columns: Column[], rows: Cell[][]): Dataset {
  return { columns, rows }
}

export function successfulResult(
  result: ApplyOperationsResult,
): Extract<ApplyOperationsResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(`expected success, got: ${result.errors.map((error) => error.message).join('; ')}`)
  }
  return result
}

export function reportAt(result: ApplyOperationsResult, index: number): StepReport {
  const step = successfulResult(result).steps[index]
  if (step === undefined) throw new Error(`expected a report at step ${index}`)
  return step
}
