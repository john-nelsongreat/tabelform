import { describe, expect, test } from 'vitest'

import { analyzeJoin, executeJoin, getJoinExecutionBlockers, type JoinOptions } from '../../../src/core/shared/relational-join.ts'
import { sharedDatasetViewFromCsv, sharedDatasetViewFromExcelProjection } from '../../../src/core/shared/dataset-view.ts'
import type { DatasetView, LogicalKind } from '../../../src/core/types.ts'

function view(
  id: string,
  fileName: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  kinds: readonly LogicalKind[],
) {
  const dataset: DatasetView = {
    id,
    columns,
    rows,
    kinds: kinds.map((kind, index) => ({
      columnId: id + '-column-' + index,
      kind,
      source: 'user-declared',
      unparsedCount: 0,
      sampleUnparsed: [],
    })),
    rowCount: rows.length,
    provenance: { workspace: 'csv', fileName, revision: 1 },
  }
  return sharedDatasetViewFromCsv(dataset)
}

const baseOptions = (
  type: JoinOptions['type'],
  leftId = 'left-column-0',
  rightId = 'right-column-0',
): JoinOptions => ({
  type,
  keyMappings: [{ leftColumnId: leftId, rightColumnId: rightId }],
})

describe('relational join analysis and execution', () => {
  test('estimates and executes inner, left, right and full joins with exact duplicate fan-out', () => {
    const left = view(
      'left',
      'left.csv',
      ['id', 'person'],
      [['1', 'Ada'], ['2', 'Bob'], ['2', 'Bill'], ['', 'Blank'], ['9', 'Unmatched left']],
      ['identifier', 'text'],
    )
    const right = view(
      'right',
      'right.csv',
      ['id', 'amount'],
      [['1', '10'], ['2', '20'], ['2', '25'], [' ', 'blank key'], ['3', '30']],
      ['identifier', 'numeric'],
    )
    const before = JSON.stringify([left, right])
    const expectedRows = { inner: 5, left: 7, right: 7, full: 9 } as const

    for (const type of ['inner', 'left', 'right', 'full'] as const) {
      const options = baseOptions(type)
      const analysis = analyzeJoin(left, right, options)
      expect(analysis.ok).toBe(true)
      if (!analysis.ok) continue
      expect(analysis.summary).toMatchObject({
        matchedPairs: 5,
        leftUnmatchedRows: 2,
        rightUnmatchedRows: 2,
        missingKeyRowsLeft: 1,
        missingKeyRowsRight: 1,
        duplicateKeyGroupsLeft: 1,
        duplicateKeyGroupsRight: 1,
        duplicateKeyGroups: 1,
        maxFanOut: 4,
        rowMultiplication: true,
        outputRows: expectedRows[type],
      })
      const result = executeJoin(left, right, options)
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.dataset.rowCount).toBe(expectedRows[type])
        expect(result.dataset.rows).toHaveLength(expectedRows[type])
        expect(result.dataset.rowOrigins).toHaveLength(expectedRows[type])
      }
    }
    expect(JSON.stringify([left, right])).toBe(before)
  })

  test('keeps null and whitespace keys unmatched instead of matching blanks', () => {
    const left = view('left', 'left.csv', ['id', 'value'], [['', 'left blank'], ['  ', 'left spaces']], ['text', 'text'])
    const right = view('right', 'right.csv', ['id', 'value'], [['', 'right blank'], ['\t', 'right tab']], ['text', 'text'])
    const result = executeJoin(left, right, baseOptions('full'))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.rowCount).toBe(4)
      expect(result.summary.matchedPairs).toBe(0)
      expect(result.summary.missingKeyRowsLeft).toBe(2)
      expect(result.summary.missingKeyRowsRight).toBe(2)
      expect(result.dataset.rows).toEqual([
        ['', 'left blank', ''],
        ['', 'left spaces', ''],
        ['', '', 'right blank'],
        ['', '', 'right tab'],
      ])
    }
  })

  test('supports composite keys and explicit key normalization', () => {
    const left = view('left', 'left.csv', ['region', 'id', 'left'], [[' North ', 'A', 'L1'], ['South', 'A', 'L2']], ['text', 'identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'region', 'right'], [['A', 'north', 'R1'], ['A', 'South', 'R2']], ['identifier', 'text', 'text'])
    const result = executeJoin(left, right, {
      type: 'inner',
      keyMappings: [
        { leftColumnId: 'left-column-0', rightColumnId: 'right-column-1' },
        { leftColumnId: 'left-column-1', rightColumnId: 'right-column-0' },
      ],
      keyNormalization: 'trim-case-insensitive',
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.rowCount).toBe(2)
      expect(result.dataset.rows.map(row => row.slice(0, 2))).toEqual([[' North ', 'A'], ['South', 'A']])
    }
  })

  test('adds side suffixes for collisions and honours explicit non-key renames', () => {
    const left = view('left', 'left.csv', ['id', 'value'], [['1', 'left']], ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'value'], [['1', 'right']], ['identifier', 'text'])
    const result = executeJoin(left, right, {
      ...baseOptions('inner'),
      columnRenames: [{ side: 'right', columnId: 'right-column-1', name: 'Right value' }],
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.columns.map(column => column.name)).toEqual(['id', 'value_left', 'Right value'])
      expect(result.dataset.rows).toEqual([['1', 'left', 'right']])
    }
  })

  test('allows explicit output names for composite key columns', () => {
    const left = view('left', 'left.csv', ['region', 'id'], [['North', '1']], ['text', 'identifier'])
    const right = view('right', 'right.csv', ['area', 'code'], [['North', '1']], ['text', 'identifier'])
    const result = analyzeJoin(left, right, {
      type: 'inner',
      keyMappings: [
        { leftColumnId: 'left-column-0', rightColumnId: 'right-column-0' },
        { leftColumnId: 'left-column-1', rightColumnId: 'right-column-1' },
      ],
      keyColumnNames: ['Territory', 'Record ID'],
    })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.columns.map(column => column.name)).toEqual(['Territory', 'Record ID'])
  })


  test('reports when duplicate-key samples are deliberately truncated', () => {
    const left = view('left', 'left.csv', ['id'], [['1'], ['1'], ['2'], ['2']], ['identifier'])
    const right = view('right', 'right.csv', ['id'], [['1'], ['2']], ['identifier'])
    const result = analyzeJoin(left, right, {
      ...baseOptions('inner'),
      duplicateKeySampleLimit: 0,
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.summary.duplicateKeyGroups).toBe(2)
      expect(result.duplicateKeySamples).toHaveLength(0)
      expect(result.duplicateKeySamplesTruncated).toBe(true)
    }
  })

  test('retains both source row references for joined Excel and CSV rows', () => {
    const excelView: DatasetView = {
      id: 'workbook-sheet',
      columns: ['id', 'name'],
      rows: [['1', 'Ada']],
      kinds: [
        { columnId: 'excel-id', kind: 'identifier', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'excel-name', kind: 'text', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
      ],
      rowCount: 1,
      provenance: { workspace: 'excel', fileName: 'book.xlsx', revision: 1 },
    }
    const excel = sharedDatasetViewFromExcelProjection({
      view: excelView,
      workbookId: 'workbook-1',
      worksheetId: 'sheet-1',
      worksheetName: 'People',
      columnOrigins: [{ sheetId: 'sheet-1', row: 1, column: 1 }, { sheetId: 'sheet-1', row: 1, column: 2 }],
      rowOrigins: [{ sheetId: 'sheet-1', row: 8 }],
      cellOrigins: [[{ sheetId: 'sheet-1', row: 8, column: 1 }, { sheetId: 'sheet-1', row: 8, column: 2 }]],
    }, {
      numbers: 'source-lexeme',
      dates: 'iso-8601-utc',
      booleans: 'TRUE/FALSE',
      formulaValues: 'not-present',
      errorValues: 'blank',
      emptyCells: 'preserved',
      trailingEmptyCells: 'omitted-by-reader',
    })
    const csv = view('csv', 'details.csv', ['id', 'amount'], [['1', '50']], ['identifier', 'numeric'])
    const result = executeJoin(excel, csv, {
      type: 'inner',
      keyMappings: [{ leftColumnId: 'excel-id', rightColumnId: 'csv-column-0' }],
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.rowOrigins[0]).toMatchObject({
        outputRow: 1,
        left: { datasetId: 'workbook-sheet', sourceRow: 8, workbookId: 'workbook-1', worksheetId: 'sheet-1', worksheetName: 'People' },
        right: { datasetId: 'csv', sourceRow: 1, workbookId: null, workspace: 'csv' },
      })
    }
  })

  test('rejects incompatible key kinds and repeated key mappings', () => {
    const left = view('left', 'left.csv', ['id'], [['1']], ['numeric'])
    const right = view('right', 'right.csv', ['id'], [['1']], ['text'])
    const incompatible = analyzeJoin(left, right, baseOptions('inner'))
    expect(incompatible.ok).toBe(false)
    if (!incompatible.ok) expect(incompatible.errors[0]?.code).toBe('incompatible-key-kind')

    const repeated = analyzeJoin(left, right, {
      type: 'inner',
      keyMappings: [
        { leftColumnId: 'left-column-0', rightColumnId: 'right-column-0' },
        { leftColumnId: 'left-column-0', rightColumnId: 'right-column-0' },
      ],
    })
    expect(repeated.ok).toBe(false)
    if (!repeated.ok) expect(repeated.errors[0]?.code).toBe('duplicate-left-key-column')
  })


  test('reports column, row and cell limits without allocating an output dataset', () => {
    expect(getJoinExecutionBlockers(1, 100_001).map(item => item.code)).toContain('too-many-columns')
    expect(getJoinExecutionBlockers(500_001, 1).map(item => item.code)).toContain('too-many-rows')
    expect(getJoinExecutionBlockers(500_000, 21).map(item => item.code)).toContain('too-many-cells')
  })

  test('rejects projected output beyond the row and cell budgets before materialization', () => {
    const left = view('left', 'left.csv', ['id', 'value'], new Array(250_001).fill(['1', 'L']), ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'value'], new Array(250_000).fill(['1', 'R']), ['identifier', 'text'])
    const result = analyzeJoin(left, right, baseOptions('inner'))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.summary.outputRows).toBeGreaterThan(500_000)
      expect(result.canExecute).toBe(false)
      expect(result.executionBlockers[0]?.code).toBe('too-many-rows')
    }
    const execution = executeJoin(left, right, baseOptions('inner'))
    expect(execution.ok).toBe(false)
    if (!execution.ok) expect(execution.errors[0]?.code).toBe('too-many-rows')
  })
})
