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
    const rightJoin = executeJoin(left, right, baseOptions('right'))
    expect(rightJoin.ok).toBe(true)
    if (rightJoin.ok) {
      expect(rightJoin.dataset.rows).toContainEqual(['3', '', '30'])
      expect(rightJoin.dataset.rowOrigins.find(origin => origin.right?.sourceRow === 5)).toMatchObject({ left: null, right: { sourceIndex: 1, sourceRow: 5 } })
    }
    const fullJoin = executeJoin(left, right, baseOptions('full'))
    expect(fullJoin.ok).toBe(true)
    if (fullJoin.ok) {
      expect(fullJoin.dataset.rows).toContainEqual(['9', 'Unmatched left', ''])
      expect(fullJoin.dataset.rows).toContainEqual(['3', '', '30'])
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
        ['  ', 'left spaces', ''],
        ['', '', 'right blank'],
        ['\t', '', 'right tab'],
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



  test('keeps exact matching case-sensitive unless normalization is selected', () => {
    const left = view('left', 'left.csv', ['id'], [['A']], ['categorical'])
    const right = view('right', 'right.csv', ['id'], [['a']], ['text'])
    const exact = analyzeJoin(left, right, baseOptions('inner'))
    expect(exact.ok).toBe(true)
    if (exact.ok) expect(exact.summary.matchedPairs).toBe(0)
    const normalized = analyzeJoin(left, right, { ...baseOptions('inner'), keyNormalization: 'trim-case-insensitive' })
    expect(normalized.ok).toBe(true)
    if (normalized.ok) {
      expect(normalized.summary.matchedPairs).toBe(1)
      expect(normalized.columns[0]?.kind).toBe('text')
    }
  })

  test('uses deterministic side suffixes for colliding non-key headers by default', () => {
    const left = view('left', 'left.csv', ['id', 'value'], [['1', 'L']], ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'value'], [['1', 'R']], ['identifier', 'text'])
    const result = analyzeJoin(left, right, baseOptions('inner'))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.columns.map(column => column.name)).toEqual(['id', 'value_left', 'value_right'])
  })

  test('rejects renaming a selected key through the non-key rename list', () => {
    const left = view('left', 'left.csv', ['id'], [['1']], ['identifier'])
    const right = view('right', 'right.csv', ['id'], [['1']], ['identifier'])
    const result = analyzeJoin(left, right, {
      ...baseOptions('inner'),
      columnRenames: [{ side: 'left', columnId: 'left-column-0', name: 'New ID' }],
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors[0]?.code).toBe('invalid-column-name')
  })

  test('caps composite keys at sixteen pairs', () => {
    const names = Array.from({ length: 17 }, (_, index) => 'Key ' + index)
    const kinds = names.map(() => 'text' as const)
    const left = view('left', 'left.csv', names, [names.map(() => 'x')], kinds)
    const right = view('right', 'right.csv', names, [names.map(() => 'x')], kinds)
    const result = analyzeJoin(left, right, {
      type: 'inner',
      keyMappings: names.map((_, index) => ({
        leftColumnId: 'left-column-' + index,
        rightColumnId: 'right-column-' + index,
      })),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors[0]?.code).toBe('too-many-key-columns')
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
      expect(result.dataset.sources[0]).toMatchObject({ sourceIndex: 0, datasetId: 'workbook-sheet', workbookId: 'workbook-1', worksheetId: 'sheet-1', worksheetName: 'People' })
      expect(result.dataset.sources[1]).toMatchObject({ sourceIndex: 1, datasetId: 'csv', workbookId: null })
      expect(result.dataset.rowOrigins[0]).toMatchObject({
        outputRow: 1,
        left: { sourceIndex: 0, sourceRow: 8 },
        right: { sourceIndex: 1, sourceRow: 1 },
      })
    }
  })

  test('rejects incompatible key kinds and repeated key mappings', () => {
    const left = view('left', 'left.csv', ['id'], [['1']], ['numeric'])
    const right = view('right', 'right.csv', ['id'], [['1']], ['text'])
    const incompatible = analyzeJoin(left, right, baseOptions('inner'))
    expect(incompatible.ok).toBe(false)
    if (!incompatible.ok) expect(incompatible.errors[0]?.code).toBe('incompatible-key-kind')

    const repeatedLeft = view('repeated-left', 'left.csv', ['id'], [['1']], ['identifier'])
    const repeatedRight = view('repeated-right', 'right.csv', ['id'], [['1']], ['identifier'])
    const repeated = analyzeJoin(repeatedLeft, repeatedRight, {
      type: 'inner',
      keyMappings: [
        { leftColumnId: 'repeated-left-column-0', rightColumnId: 'repeated-right-column-0' },
        { leftColumnId: 'repeated-left-column-0', rightColumnId: 'repeated-right-column-0' },
      ],
    })
    expect(repeated.ok).toBe(false)
    if (!repeated.ok) expect(repeated.errors[0]?.code).toBe('duplicate-left-key-column')
  })



  test('executes a deterministic 20,000-row one-to-one join using indexed keys', () => {
    const rowCount = 20_000
    const leftRows = Array.from({ length: rowCount }, (_, index) => [String(index), 'left-' + index])
    const rightRows = Array.from({ length: rowCount }, (_, index) => [String(index), 'right-' + index])
    const left = view('left', 'left.csv', ['id', 'leftValue'], leftRows, ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'rightValue'], rightRows, ['identifier', 'text'])
    const result = executeJoin(left, right, baseOptions('inner'))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.rowCount).toBe(rowCount)
      expect(result.dataset.rows[0]).toEqual(['0', 'left-0', 'right-0'])
      expect(result.dataset.rows[rowCount - 1]).toEqual([String(rowCount - 1), 'left-' + (rowCount - 1), 'right-' + (rowCount - 1)])
      expect(result.summary.maxFanOut).toBe(1)
    }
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
