// @vitest-environment node

import { describe, expect, it } from 'vitest'

import sampleCsv from '../../src/assets/sample-customers.csv?raw'
import { createExportSummary } from '../../src/core/export/result'
import { importCsv } from '../../src/core/import/import-csv'

// Every expectation below is derived by inspecting the bundled CSV text, not from running
// the import or the export core on it. The counts are hand-counted from the file content.
const EXPECTED_RECORD_COUNT = 30
const EXPECTED_COLUMN_COUNT = 6
const EXPECTED_NON_ASCII_CELLS = 8
const EXPECTED_BLANK_RECORDS = 2
const EXPECTED_FORMULA_LIKE_CELLS = 3
// 0-based indexes of the two rows that repeat row 1: an exact copy and a case variant.
const EXACT_DUPLICATE_INDEX = 14
const CASE_VARIANT_INDEX = 15

function importSample() {
  const result = importCsv(new TextEncoder().encode(sampleCsv), {})
  if (!result.ok) {
    throw new Error(`the sample must import cleanly: ${result.errors.map((error) => error.message).join('; ')}`)
  }
  return result
}

describe('bundled sample customers file', () => {
  it('imports with the detected comma delimiter, no errors and no warnings', () => {
    const result = importSample()

    expect(result.detected.delimiter).toBe(',')
    expect(result.detected.delimiterSource).toBe('detected')
    expect(result.warnings).toEqual([])
    expect(result.ignoredRecords).toEqual([])
  })

  it('contains 30 records with 6 columns, no record wider than the header', () => {
    const result = importSample()

    expect(result.dataset.columns).toHaveLength(EXPECTED_COLUMN_COUNT)
    expect(result.dataset.rows).toHaveLength(EXPECTED_RECORD_COUNT)
    for (const row of result.dataset.rows) {
      expect(row).toHaveLength(EXPECTED_COLUMN_COUNT)
    }
  })

  it('uses only example.com, example.org and example.net style emails', () => {
    const result = importSample()
    const emailColumn = 2
    const emails = result.dataset.rows
      .map((row) => row[emailColumn] ?? '')
      .filter((cell) => cell !== '')

    expect(emails.length).toBeGreaterThan(20)
    for (const email of emails) {
      expect(email).toMatch(/@example\.(com|org|net)$/i)
    }
    // Missing values are part of the sample: some rows have no email.
    expect(
      result.dataset.rows.filter((row) => (row[emailColumn] ?? '') === '').length,
    ).toBeGreaterThan(0)
  })

  it('uses only obviously fake phone numbers and includes missing phones', () => {
    const result = importSample()
    const phoneColumn = 3
    const phones = result.dataset.rows
      .map((row) => row[phoneColumn] ?? '')
      .filter((cell) => cell !== '')

    expect(phones.length).toBeGreaterThan(10)
    for (const phone of phones) {
      expect(phone).toMatch(/^0800 000 00\d{2}$/)
    }
    expect(
      result.dataset.rows.filter((row) => (row[phoneColumn] ?? '') === '').length,
    ).toBeGreaterThan(0)
  })

  it('keeps leading-zero identifiers as text', () => {
    const result = importSample()
    const idColumn = 0
    const ids = result.dataset.rows
      .map((row) => row[idColumn] ?? '')
      .filter((cell) => cell !== '')

    expect(ids.length).toBe(EXPECTED_RECORD_COUNT - EXPECTED_BLANK_RECORDS)
    for (const id of ids) {
      expect(id).toMatch(/^0\d{4}$/)
    }
  })

  it('contains a quoted comma field and cells with leading and trailing spaces', () => {
    const result = importSample()
    const rows = result.dataset.rows

    expect(rows.some((row) => row[4] === 'Port Harcourt, Rivers')).toBe(true)
    expect(rows.some((row) => row[1] === ' Àdùkẹ́ ')).toBe(true)
    expect(rows.some((row) => row[1] === '  Tunde  ')).toBe(true)
    expect(rows.some((row) => row[4] === ' Lagos ')).toBe(true)
  })

  it('contains exactly two completely blank records', () => {
    const result = importSample()
    const blank = result.dataset.rows.filter((row) => row.every((cell) => cell === ''))

    expect(blank).toHaveLength(EXPECTED_BLANK_RECORDS)
  })

  it('contains an exact duplicate pair and a case-variant pair', () => {
    const result = importSample()
    const rows = result.dataset.rows
    const first = rows[0]
    const variant = rows[CASE_VARIANT_INDEX]
    if (first === undefined) throw new Error('no first record')
    if (variant === undefined) throw new Error('no case-variant record')

    expect(rows[EXACT_DUPLICATE_INDEX]).toEqual(first)
    expect(variant).not.toEqual(first)
    expect(variant.map((cell) => cell.toLowerCase())).toEqual(
      first.map((cell) => cell.toLowerCase()),
    )
  })

  it('flags exactly the three harmless formula-like notes and no header', () => {
    const result = importSample()
    const summary = createExportSummary(result.dataset)

    expect(summary.formula.flaggedCellCount).toBe(EXPECTED_FORMULA_LIKE_CELLS)
    expect(summary.formula.flaggedHeaderCount).toBe(0)
    expect(summary.formula.examples.map((example) => example.value).sort()).toEqual(
      ['+1+1', '=1+1', '@SUM(1,2)'].sort(),
    )
  })

  it('contains 8 non-ASCII cells and no non-ASCII header', () => {
    const result = importSample()
    const summary = createExportSummary(result.dataset)

    expect(summary.nonAsciiCellCount).toBe(EXPECTED_NON_ASCII_CELLS)
  })
})
