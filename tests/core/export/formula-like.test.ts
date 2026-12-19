// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  isFormulaLike,
  summarizeFormulaLike,
  type FormulaSummary,
} from '../../../src/core/export/formula-like'
import { importCsv } from '../../../src/core/import/import-csv'
import type { Column, Dataset } from '../../../src/core/types'

const FLAGGED = [
  '=1+1',
  '@SUM(A1)',
  '\tfoo',
  '\rfoo',
  "+cmd|' /C calc'!A0",
  '-2+3',
  '+1-1',
  '-A1',
  '=',
  '@',
]

const NOT_FLAGGED = [
  '-12.5',
  '-3',
  '+5',
  '1e5',
  '-1e-3',
  '+234 803 000 0000',
  '+2348030000000',
  '+1 (555) 123-4567',
  '-',
  '+',
  '(012) 345 6789',
  'plain text',
  '',
  ' =1+1',
  'a=b',
]

function columnsFor(...names: string[]): Column[] {
  return names.map((name, index) => ({
    id: `col${index + 1}`,
    name,
    occurrence: 1,
    rawHeader: name,
    synthetic: false,
  }))
}

function datasetFor(columns: Column[], rows: string[][]): Dataset {
  return { columns, rows }
}

describe('isFormulaLike', () => {
  it.each(FLAGGED)('flags %j', (value) => {
    expect(isFormulaLike(value)).toBe(true)
  })

  it.each(NOT_FLAGGED)('does not flag %j', (value) => {
    expect(isFormulaLike(value)).toBe(false)
  })
})

describe('summarizeFormulaLike', () => {
  it('counts flagged values by inspection of the formula-like fixture', () => {
    const result = importCsv(readFileSync(resolve('fixtures/formula-like.csv')))
    if (!result.ok) throw new Error('the fixture must import')

    const summary = summarizeFormulaLike(
      result.dataset.columns.map((column) => column.rawHeader),
      result.dataset.rows,
      result.dataset.columns,
      result.dataset.rows.map((_, index) => index + 1),
    )

    expect(summary).toEqual({
      flaggedCellCount: 2,
      flaggedHeaderCount: 0,
      flaggedColumnIds: ['col2'],
      examples: [
        { rowSource: 1, columnId: 'col2', value: '=1+2' },
        { rowSource: 2, columnId: 'col2', value: '@SUM(A1)' },
      ],
    })
  })

  it('counts flagged values by inspection of the export edge-case fixture', () => {
    const result = importCsv(readFileSync(resolve('fixtures/export-edge-cases.csv')))
    if (!result.ok) throw new Error('the fixture must import')

    const summary = summarizeFormulaLike(
      result.dataset.columns.map((column) => column.rawHeader),
      result.dataset.rows,
      result.dataset.columns,
      result.dataset.rows.map((_, index) => index + 1),
    )

    expect(summary).toEqual({
      flaggedCellCount: 5,
      flaggedHeaderCount: 0,
      flaggedColumnIds: ['col2', 'col3', 'col4'],
      examples: [
        { rowSource: 4, columnId: 'col2', value: '=1+2' },
        { rowSource: 4, columnId: 'col3', value: '@SUM(A1)' },
        { rowSource: 7, columnId: 'col2', value: '-2+3' },
        { rowSource: 7, columnId: 'col3', value: '+1-1' },
        { rowSource: 7, columnId: 'col4', value: '-A1' },
      ],
    })
  })

  it('reports cells without row sources as null and scans row-major before headers', () => {
    const columns = columnsFor('=header', 'plain')
    const rows = [
      ['ok', '=row1'],
      ['@row2', 'ok'],
    ]

    expect(summarizeFormulaLike(['=header', 'plain'], rows, columns)).toEqual({
      flaggedCellCount: 2,
      flaggedHeaderCount: 1,
      flaggedColumnIds: ['col1', 'col2'],
      examples: [
        { rowSource: null, columnId: 'col2', value: '=row1' },
        { rowSource: null, columnId: 'col1', value: '@row2' },
        { rowSource: null, columnId: 'col1', value: '=header' },
      ],
    })
  })

  it('caps examples at 20 while counting every flagged value', () => {
    const columns = columnsFor('value')
    const rows = Array.from({ length: 25 }, (_, index) => [`=row ${index + 1}`])

    const summary = summarizeFormulaLike(['value'], rows, columns, rows.map((_, index) => index + 1))

    expect(summary.flaggedCellCount).toBe(25)
    expect(summary.flaggedHeaderCount).toBe(0)
    expect(summary.examples).toHaveLength(20)
    expect(summary.examples[0]).toEqual({ rowSource: 1, columnId: 'col1', value: '=row 1' })
    expect(summary.examples[19]).toEqual({ rowSource: 20, columnId: 'col1', value: '=row 20' })
  })

  it('lists affected columns once, in dataset order', () => {
    const columns = columnsFor('a', 'b', 'c')
    const rows = [['=a1', 'ok', '-3'], ['ok', '@b2', '=c2']]

    const summary = summarizeFormulaLike(['a', 'b', 'c'], rows, columns)

    expect(summary.flaggedColumnIds).toEqual(['col1', 'col2', 'col3'])
    expect(summary.flaggedCellCount).toBe(3)
  })

  it('is deterministic and never mutates its inputs', () => {
    const columns = columnsFor('h1', '=h2')
    const rows = [
      ['=a', 'ok'],
      ['ok', '@b'],
    ]
    const rowSources = [7, 9]
    const snapshot: FormulaSummary = summarizeFormulaLike(['h1', '=h2'], rows, columns, rowSources)
    const columnsSnapshot = structuredClone(columns)
    const rowsSnapshot = structuredClone(rows)
    const rowSourcesSnapshot = [...rowSources]

    const again = summarizeFormulaLike(['h1', '=h2'], rows, columns, rowSources)

    expect(again).toEqual(snapshot)
    expect(columns).toEqual(columnsSnapshot)
    expect(rows).toEqual(rowsSnapshot)
    expect(rowSources).toEqual(rowSourcesSnapshot)
  })

  it('returns an empty summary for a dataset with no rows or flagged headers', () => {
    const dataset = datasetFor(columnsFor('id', 'value'), [])

    expect(
      summarizeFormulaLike(
        dataset.columns.map((column) => column.rawHeader),
        dataset.rows,
        dataset.columns,
      ),
    ).toEqual({
      flaggedCellCount: 0,
      flaggedHeaderCount: 0,
      flaggedColumnIds: [],
      examples: [],
    })
  })
})
