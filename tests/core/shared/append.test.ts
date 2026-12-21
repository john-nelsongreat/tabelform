import { describe, expect, test } from 'vitest'

import { appendDatasets, type AppendPlan } from '../../../src/core/shared/append.ts'
import { sharedDatasetViewFromCsv, sharedDatasetViewFromExcelProjection } from '../../../src/core/shared/dataset-view.ts'
import type { DatasetView, LogicalKind } from '../../../src/core/types.ts'

function view(
  id: string,
  fileName: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  kinds: readonly LogicalKind[],
): ReturnType<typeof sharedDatasetViewFromCsv> {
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

function plan(
  sources: AppendPlan['sources'],
  missingColumnPolicy: AppendPlan['missingColumnPolicy'] = 'fill-empty',
): AppendPlan {
  return {
    sources,
    columns: [
      { id: 'name', name: 'Name', kind: 'text' },
      { id: 'amount', name: 'Amount', kind: 'numeric' },
    ],
    missingColumnPolicy,
  }
}

describe('appendDatasets', () => {
  test('unions reordered columns using explicit mappings and fills absent output cells', () => {
    const left = view('left', 'left.csv', ['Name', 'Amount'], [['Ada', '12']], ['text', 'numeric'])
    const right = view('right', 'right.csv', ['Amount', 'Name'], [['18', 'Grace']], ['numeric', 'text'])
    const result = appendDatasets(plan([
      { dataset: left, mappings: [{ sourceColumnId: 'left-column-0', targetColumnId: 'name' }, { sourceColumnId: 'left-column-1', targetColumnId: 'amount' }] },
      { dataset: right, mappings: [{ sourceColumnId: 'right-column-0', targetColumnId: 'amount' }, { sourceColumnId: 'right-column-1', targetColumnId: 'name' }] },
    ]))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.rows).toEqual([['Ada', '12'], ['Grace', '18']])
    expect(result.dataset.rowOrigins.map(origin => [origin.outputRow, origin.sourceDatasetId, origin.sourceRow])).toEqual([[1, 'left', 1], [2, 'right', 1]])
    expect(result.dataset.rowCount).toBe(2)
  })

  test('requires explicit mapping for every source column, including exclusions', () => {
    const source = view('one', 'one.csv', ['Name', 'Amount'], [['Ada', '12']], ['text', 'numeric'])
    const result = appendDatasets(plan([
      { dataset: source, mappings: [{ sourceColumnId: 'one-column-0', targetColumnId: 'name' }] },
      { dataset: view('two', 'two.csv', ['Name'], [['Grace']], ['text']), mappings: [{ sourceColumnId: 'two-column-0', targetColumnId: 'name' }] },
    ]))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some(item => item.code === 'invalid-mapping')).toBe(true)
  })

  test('rejects incompatible logical kinds instead of silently coercing values', () => {
    const left = view('left', 'left.csv', ['Amount'], [['12']], ['numeric'])
    const right = view('right', 'right.csv', ['Amount'], [['twelve']], ['text'])
    const result = appendDatasets({
      sources: [
        { dataset: left, mappings: [{ sourceColumnId: 'left-column-0', targetColumnId: 'amount' }] },
        { dataset: right, mappings: [{ sourceColumnId: 'right-column-0', targetColumnId: 'amount' }] },
      ],
      columns: [{ id: 'amount', name: 'Amount', kind: 'numeric' }],
      missingColumnPolicy: 'fill-empty',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some(item => item.code === 'incompatible-kind')).toBe(true)
  })

  test('rejects sparse mappings when missing-column policy is reject', () => {
    const left = view('left', 'left.csv', ['Name'], [['Ada']], ['text'])
    const right = view('right', 'right.csv', ['Amount'], [['12']], ['numeric'])
    const result = appendDatasets({
      sources: [
        { dataset: left, mappings: [{ sourceColumnId: 'left-column-0', targetColumnId: 'name' }] },
        { dataset: right, mappings: [{ sourceColumnId: 'right-column-0', targetColumnId: 'amount' }] },
      ],
      columns: [{ id: 'name', name: 'Name', kind: 'text' }, { id: 'amount', name: 'Amount', kind: 'numeric' }],
      missingColumnPolicy: 'reject',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some(item => item.code === 'missing-column')).toBe(true)
  })


  test('allows a source column to be explicitly excluded', () => {
    const left = view('left', 'left.csv', ['Name', 'Unused'], [['Ada', 'x']], ['text', 'text'])
    const right = view('right', 'right.csv', ['Name'], [['Grace']], ['text'])
    const result = appendDatasets({
      sources: [
        { dataset: left, mappings: [{ sourceColumnId: 'left-column-0', targetColumnId: 'name' }, { sourceColumnId: 'left-column-1', targetColumnId: null }] },
        { dataset: right, mappings: [{ sourceColumnId: 'right-column-0', targetColumnId: 'name' }] },
      ],
      columns: [{ id: 'name', name: 'Name', kind: 'text' }],
      missingColumnPolicy: 'fill-empty',
    })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.dataset.rows).toEqual([['Ada'], ['Grace']])
  })


  test('retains Excel worksheet identity and physical source rows across the union', () => {
    const excelView: DatasetView = {
      id: 'workbook-sheet',
      columns: ['Name'],
      rows: [['Ada']],
      kinds: [{ columnId: 'excel-name', kind: 'text', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] }],
      rowCount: 1,
      provenance: { workspace: 'excel', fileName: 'book.xlsx', revision: 1 },
    }
    const excel = sharedDatasetViewFromExcelProjection({
      view: excelView,
      workbookId: 'workbook-1',
      worksheetId: 'sheet-1',
      worksheetName: 'People',
      columnOrigins: [{ sheetId: 'sheet-1', row: 1, column: 1 }],
      rowOrigins: [{ sheetId: 'sheet-1', row: 7 }],
      cellOrigins: [[{ sheetId: 'sheet-1', row: 7, column: 1 }]],
    }, {
      numbers: 'source-lexeme',
      dates: 'iso-8601-utc',
      booleans: 'TRUE/FALSE',
      formulaValues: 'not-present',
      errorValues: 'blank',
      emptyCells: 'preserved',
      trailingEmptyCells: 'omitted-by-reader',
      displayedValues: 'not-available',
    })
    const csv = view('csv', 'people.csv', ['Name'], [['Grace']], ['text'])
    const result = appendDatasets({
      sources: [
        { dataset: excel, mappings: [{ sourceColumnId: 'excel-name', targetColumnId: 'name' }] },
        { dataset: csv, mappings: [{ sourceColumnId: 'csv-column-0', targetColumnId: 'name' }] },
      ],
      columns: [{ id: 'name', name: 'Name', kind: 'text' }],
      missingColumnPolicy: 'fill-empty',
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.rowOrigins[0]).toMatchObject({
        sourceDatasetId: 'workbook-sheet',
        sourceFileName: 'book.xlsx',
        sourceWorkspace: 'excel',
        sourceRow: 7,
        workbookId: 'workbook-1',
        worksheetId: 'sheet-1',
        worksheetName: 'People',
      })
      expect(result.dataset.rowOrigins[1]).toMatchObject({
        sourceDatasetId: 'csv',
        sourceWorkspace: 'csv',
        sourceRow: 1,
        workbookId: null,
      })
    }
  })


  test('keeps CSV datasets wider than the Excel worksheet limit', () => {
    const width = 16_385
    const columns = Array.from({ length: width }, (_, index) => 'Column ' + (index + 1))
    const kinds = columns.map(() => 'text' as const)
    const cells = columns.map(() => 'value')
    const left = view('wide-left', 'wide-left.csv', columns, [cells], kinds)
    const right = view('wide-right', 'wide-right.csv', columns, [cells], kinds)
    const outputColumns = columns.map((name, index) => ({ id: 'target-' + index, name, kind: 'text' as const }))
    const sources = [left, right].map(dataset => ({
      dataset,
      mappings: dataset.view.kinds.map((kind, index) => ({
        sourceColumnId: kind.columnId,
        targetColumnId: 'target-' + index,
      })),
    }))
    const result = appendDatasets({ sources, columns: outputColumns, missingColumnPolicy: 'fill-empty' })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.columns).toHaveLength(width)
      expect(result.dataset.rowCount).toBe(2)
    }
  })


  test('bounds the number of input datasets', () => {
    const sources = Array.from({ length: 21 }, (_, index) => {
      const dataset = view('source-' + index, 'source-' + index + '.csv', ['Name'], [], ['text'])
      return { dataset, mappings: [{ sourceColumnId: 'source-' + index + '-column-0', targetColumnId: 'name' }] }
    })
    const result = appendDatasets({
      sources,
      columns: [{ id: 'name', name: 'Name', kind: 'text' }],
      missingColumnPolicy: 'fill-empty',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some(item => item.code === 'too-many-sources')).toBe(true)
  })


  test('rejects output schemas above the append column bound', () => {
    const left = view('left', 'left.csv', ['Name'], [], ['text'])
    const right = view('right', 'right.csv', ['Name'], [], ['text'])
    const columns = Array.from({ length: 100_001 }, (_, index) => ({
      id: 'column-' + index,
      name: 'Column ' + index,
      kind: 'text' as const,
    }))
    const result = appendDatasets({
      sources: [
        { dataset: left, mappings: [] },
        { dataset: right, mappings: [] },
      ],
      columns,
      missingColumnPolicy: 'fill-empty',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some(item => item.code === 'column-limit-exceeded')).toBe(true)
  })

  test('rejects a projected result that exceeds the cell-allocation budget before copying rows', () => {
    const width = 21
    const columnNames = Array.from({ length: width }, (_, index) => 'Column ' + index)
    const kinds = columnNames.map(() => 'text' as const)
    const repeatedRow = columnNames.map(() => 'value')
    const big = view('big', 'big.csv', columnNames, new Array(500_000).fill(repeatedRow), kinds)
    const empty = view('empty', 'empty.csv', ['Extra'], [], ['text'])
    const columns = columnNames.map((name, index) => ({ id: 'target-' + index, name, kind: 'text' as const }))
    const result = appendDatasets({
      sources: [
        { dataset: big, mappings: big.view.kinds.map((kind, index) => ({ sourceColumnId: kind.columnId, targetColumnId: 'target-' + index })) },
        { dataset: empty, mappings: [{ sourceColumnId: 'empty-column-0', targetColumnId: 'target-0' }] },
      ],
      columns,
      missingColumnPolicy: 'fill-empty',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some(item => item.code === 'cell-limit-exceeded')).toBe(true)
  })

  test('rejects combined row counts above the existing import ceiling', () => {
    const left = view('left', 'left.csv', ['Name'], new Array(250_001).fill(['Ada']), ['text'])
    const right = view('right', 'right.csv', ['Name'], new Array(250_000).fill(['Grace']), ['text'])
    const result = appendDatasets({
      sources: [
        { dataset: left, mappings: [{ sourceColumnId: 'left-column-0', targetColumnId: 'name' }] },
        { dataset: right, mappings: [{ sourceColumnId: 'right-column-0', targetColumnId: 'name' }] },
      ],
      columns: [{ id: 'name', name: 'Name', kind: 'text' }],
      missingColumnPolicy: 'fill-empty',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some(item => item.code === 'row-limit-exceeded')).toBe(true)
  })

  test('does not mutate source rows and keeps empty datasets in the source list', () => {
    const empty = view('empty', 'empty.csv', ['Name'], [], ['text'])
    const filled = view('filled', 'filled.csv', ['Name'], [['Ada']], ['text'])
    const before = JSON.stringify([empty, filled])
    const result = appendDatasets({
      sources: [
        { dataset: empty, mappings: [{ sourceColumnId: 'empty-column-0', targetColumnId: 'name' }] },
        { dataset: filled, mappings: [{ sourceColumnId: 'filled-column-0', targetColumnId: 'name' }] },
      ],
      columns: [{ id: 'name', name: 'Name', kind: 'text' }],
      missingColumnPolicy: 'fill-empty',
    })
    expect(result.ok).toBe(true)
    expect(JSON.stringify([empty, filled])).toBe(before)
    if (result.ok) expect(result.dataset.rows).toEqual([['Ada']])
  })
})
