import { describe, expect, test } from 'vitest'

import { analyzeMerge, executeMerge, type MergeOptions } from '../../../src/core/shared/merge-preview.ts'
import { sharedDatasetViewFromCsv, sharedDatasetViewFromExcelProjection, type DatasetViewColumnIdentity } from '../../../src/core/shared/dataset-view.ts'
import type { DatasetView, LogicalKind } from '../../../src/core/types.ts'

function view(
  id: string,
  fileName: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  kinds: readonly LogicalKind[],
  columnIdentities?: readonly DatasetViewColumnIdentity[],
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
  return sharedDatasetViewFromCsv(dataset, columnIdentities)
}

const baseOptions = (overrides: Partial<MergeOptions> = {}): MergeOptions => ({
  keyMappings: [{ leftColumnId: 'left-column-0', rightColumnId: 'right-column-0' }],
  conflictPolicy: 'reject',
  unmatchedPolicy: 'include-both',
  ...overrides,
})

function pairedViews() {
  return {
    left: view(
      'left',
      'left.csv',
      ['id', 'name', 'status', 'left_note'],
      [['1', 'Ada', 'old', 'L1'], ['2', 'Bob', 'steady', 'L2']],
      ['identifier', 'text', 'text', 'text'],
    ),
    right: view(
      'right',
      'right.csv',
      ['id', 'name', 'status', 'right_note'],
      [['1', 'Ada', 'new', 'R1'], ['3', 'Cat', 'new', 'R3']],
      ['identifier', 'text', 'text', 'text'],
    ),
  }
}

describe('merge preview and conflict resolution', () => {
  test('previews mappings, conflicts and unmatched rows before creating an immutable derived dataset', () => {
    const { left, right } = pairedViews()
    const before = JSON.stringify([left, right])
    const options = baseOptions({ conflictPolicy: 'prefer-right' })
    const preview = analyzeMerge(left, right, options)
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    expect(preview.canApply).toBe(true)
    expect(preview.summary).toMatchObject({
      matchedRows: 1,
      leftOnlyRows: 1,
      rightOnlyRows: 1,
      conflictingRows: 1,
      conflictingCells: 1,
      outputRows: 3,
      outputColumns: 5,
    })
    expect(preview.conflictSamples[0]).toMatchObject({
      keyValues: ['1'],
      columnName: 'status',
      leftValue: 'old',
      rightValue: 'new',
    })
    expect(preview.unmatchedSamples.map(sample => sample.side)).toEqual(['left', 'right'])

    const result = executeMerge(left, right, options)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.columns.map(column => column.name)).toEqual(['id', 'name', 'status', 'left_note', 'right_note'])
      expect(result.dataset.rows).toEqual([
        ['1', 'Ada', 'new', 'L1', 'R1'],
        ['2', 'Bob', 'steady', 'L2', ''],
        ['3', 'Cat', 'new', '', 'R3'],
      ])
      expect(result.dataset.rowCount).toBe(preview.summary.outputRows)
      expect(result.dataset.rowOrigins).toHaveLength(result.dataset.rowCount)
      expect(result.dataset.rowOrigins[0]).toMatchObject({
        outputRow: 1,
        left: { sourceIndex: 0, sourceRow: 1 },
        right: { sourceIndex: 1, sourceRow: 1 },
      })
    }
    expect(JSON.stringify([left, right])).toBe(before)
  })

  test('requires an explicit conflict policy when matched values differ', () => {
    const { left, right } = pairedViews()
    const rejected = analyzeMerge(left, right, baseOptions())
    expect(rejected.ok).toBe(true)
    if (rejected.ok) {
      expect(rejected.canApply).toBe(false)
      expect(rejected.blockers.map(blocker => blocker.code)).toContain('conflicting-values')
    }
    expect(executeMerge(left, right, baseOptions()).ok).toBe(false)

    const preferLeft = executeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    const preferRight = executeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-right' }))
    expect(preferLeft.ok && preferLeft.dataset.rows[0]?.[2]).toBe('old')
    expect(preferRight.ok && preferRight.dataset.rows[0]?.[2]).toBe('new')
  })

  test.each([
    ['include-both', 3],
    ['matched-only', 1],
    ['left-only', 2],
    ['right-only', 2],
  ] as const)('applies the explicit %s unmatched-row policy', (unmatchedPolicy, expectedRows) => {
    const { left, right } = pairedViews()
    const result = executeMerge(left, right, baseOptions({
      conflictPolicy: 'prefer-right',
      unmatchedPolicy,
    }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.dataset.rowCount).toBe(expectedRows)
  })

  test('blocks duplicate keys rather than choosing or discarding rows silently', () => {
    const left = view('left', 'left.csv', ['id', 'value'], [['1', 'A'], ['1', 'B']], ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'value'], [['1', 'C']], ['identifier', 'text'])
    const preview = analyzeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    expect(preview.ok).toBe(true)
    if (preview.ok) {
      expect(preview.canApply).toBe(false)
      expect(preview.summary.duplicateKeyGroups).toBe(1)
      expect(preview.summary.ambiguousRows).toBe(3)
      expect(preview.duplicateKeySamples[0]).toMatchObject({ keyValues: ['1'], leftCount: 2, rightCount: 1 })
      expect(preview.blockers.map(blocker => blocker.code)).toContain('duplicate-key-conflicts')
    }
    expect(executeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' })).ok).toBe(false)
  })

  test('marks duplicate-key row-source samples as truncated when a group exceeds the sample limit', () => {
    const left = view('left', 'left.csv', ['id', 'value'], [
      ['1', 'A'], ['1', 'B'], ['1', 'C'], ['1', 'D'], ['1', 'E'],
    ], ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'value'], [['1', 'R']], ['identifier', 'text'])
    const preview = analyzeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left', sampleLimit: 3 }))
    expect(preview.ok).toBe(true)
    if (preview.ok) {
      expect(preview.duplicateKeySamples).toHaveLength(1)
      expect(preview.duplicateKeySamples[0]?.leftRowSources).toHaveLength(3)
      expect(preview.duplicateKeySamples[0]?.rightRowSources).toHaveLength(1)
      expect(preview.duplicateKeySamplesTruncated).toBe(true)
    }
  })

  test('matches duplicate headers by raw name and occurrence, not display-name collisions', () => {
    const left = view('left', 'left.csv', ['id', 'Name', 'Name (2)'], [
      ['1', 'left first', 'left second'],
    ], ['identifier', 'text', 'text'], [
      { name: 'id', occurrence: 1 }, { name: 'Name', occurrence: 1 }, { name: 'Name', occurrence: 2 },
    ])
    const right = view('right', 'right.csv', ['id', 'Name', 'Name (2)'], [
      ['1', 'right first', 'literal second'],
    ], ['identifier', 'text', 'text'], [
      { name: 'id', occurrence: 1 }, { name: 'Name', occurrence: 1 }, { name: 'Name (2)', occurrence: 1 },
    ])
    const preview = analyzeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    expect(preview.ok).toBe(true)
    if (preview.ok) {
      expect(preview.columns.filter(column => column.name === 'Name').map(column => ({
        occurrence: column.occurrence,
        sourceSide: column.sourceSide,
      }))).toEqual([
        { occurrence: 1, sourceSide: 'both' },
        { occurrence: 2, sourceSide: 'left' },
      ])
      expect(preview.columns.find(column => column.name === 'Name (2)')).toMatchObject({
        occurrence: 1,
        sourceSide: 'right',
      })
    }
  })

  test('precomputes fallback duplicate-header occurrences when raw identities are absent', () => {
    const left = view('left', 'left.csv', ['id', 'Name', 'Name'], [
      ['1', 'left first', 'left second'],
    ], ['identifier', 'text', 'text'])
    const right = view('right', 'right.csv', ['id', 'Name', 'Name (2)'], [
      ['1', 'right first', 'literal second'],
    ], ['identifier', 'text', 'text'])
    const preview = analyzeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    expect(preview.ok).toBe(true)
    if (preview.ok) {
      expect(preview.columns.filter(column => column.name === 'Name').map(column => ({
        occurrence: column.occurrence,
        sourceSide: column.sourceSide,
      }))).toEqual([
        { occurrence: 1, sourceSide: 'both' },
        { occurrence: 2, sourceSide: 'left' },
      ])
      expect(preview.columns.find(column => column.name === 'Name (2)')).toMatchObject({
        occurrence: 1,
        sourceSide: 'right',
      })
    }
  })

  test('keeps empty raw headers side-specific without rejecting the source', () => {
    const left = view('left', 'left.csv', ['id', 'Extra 1'], [['1', 'left']], ['identifier', 'text'], [
      { name: 'id', occurrence: 1 }, { name: '', occurrence: 1 },
    ])
    const right = view('right', 'right.csv', ['id', 'Extra 1'], [['1', 'right']], ['identifier', 'text'], [
      { name: 'id', occurrence: 1 }, { name: '', occurrence: 1 },
    ])
    const preview = analyzeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    expect(preview.ok).toBe(true)
    if (preview.ok) {
      expect(preview.columns.filter(column => column.name.startsWith('Extra 1'))).toMatchObject([
        { name: 'Extra 1_left', sourceSide: 'left' },
        { name: 'Extra 1_right', sourceSide: 'right' },
      ])
    }
  })

  test('treats missing keys as unmatched and never matches blank values', () => {
    const left = view('left', 'left.csv', ['id', 'value'], [['', 'left blank'], ['1', 'matched']], ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'value'], [[' ', 'right blank'], ['1', 'matched']], ['identifier', 'text'])
    const preview = analyzeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    expect(preview.ok).toBe(true)
    if (preview.ok) {
      expect(preview.summary).toMatchObject({ matchedRows: 1, missingKeyRowsLeft: 1, missingKeyRowsRight: 1, leftOnlyRows: 1, rightOnlyRows: 1 })
      expect(preview.unmatchedSamples.map(sample => sample.reason)).toEqual(['missing-key', 'missing-key'])
    }
    const result = executeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.dataset.rowCount).toBe(3)
  })

  test('preserves values from unmatched rows even when the opposite-side conflict policy is selected', () => {
    const left = view('left', 'left.csv', ['id', 'shared'], [['1', 'left match'], ['2', 'left only']], ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'shared'], [['1', 'right match'], ['3', 'right only']], ['identifier', 'text'])
    const result = executeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.rows).toEqual([['1', 'left match'], ['2', 'left only'], ['3', 'right only']])
    }
  })

  test('rejects different output names for the two sides of a shared column', () => {
    const { left, right } = pairedViews()
    const conflict = analyzeMerge(left, right, baseOptions({
      conflictPolicy: 'prefer-left',
      columnRenames: [
        { side: 'left', columnId: 'left-column-1', name: 'Display' },
        { side: 'right', columnId: 'right-column-1', name: 'Other' },
      ],
    }))
    expect(conflict.ok).toBe(false)
    if (!conflict.ok) expect(conflict.errors[0]?.code).toBe('conflicting-column-renames')
  })

  test('retains Excel workbook and worksheet identity in merged lineage', () => {
    const excelView: DatasetView = {
      id: 'workbook-sheet',
      columns: ['id', 'name'],
      rows: [['1', 'Ada']],
      kinds: [
        { columnId: 'excel-id', kind: 'identifier', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'excel-name', kind: 'text', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
      ],
      rowCount: 1,
      provenance: { workspace: 'excel', fileName: 'book.xlsx', revision: 2 },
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
    const csv = view('csv', 'details.csv', ['id', 'name'], [['1', 'Ada']], ['identifier', 'text'])
    const result = executeMerge(excel, csv, {
      keyMappings: [{ leftColumnId: 'excel-id', rightColumnId: 'csv-column-0' }],
      conflictPolicy: 'prefer-left',
      unmatchedPolicy: 'include-both',
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dataset.sources[0]).toMatchObject({ workbookId: 'workbook-1', worksheetId: 'sheet-1', worksheetName: 'People' })
      expect(result.dataset.rowOrigins[0]).toMatchObject({ left: { sourceIndex: 0, sourceRow: 8 }, right: { sourceIndex: 1, sourceRow: 1 } })
    }
  })

  test('blocks projected results above the shared output-row budget', () => {
    const rowCount = 250_001
    const leftRows = Array.from({ length: rowCount }, (_, index) => [String(index), 'L'])
    const rightRows = Array.from({ length: rowCount }, (_, index) => [String(index + rowCount), 'R'])
    const left = view('left', 'left.csv', ['id', 'value'], leftRows, ['identifier', 'text'])
    const right = view('right', 'right.csv', ['id', 'value'], rightRows, ['identifier', 'text'])
    const preview = analyzeMerge(left, right, baseOptions({ conflictPolicy: 'prefer-left' }))
    expect(preview.ok).toBe(true)
    if (preview.ok) {
      expect(preview.summary.outputRows).toBe(500_002)
      expect(preview.canApply).toBe(false)
      expect(preview.blockers.map(blocker => blocker.code)).toContain('too-many-rows')
    }
  })
})
