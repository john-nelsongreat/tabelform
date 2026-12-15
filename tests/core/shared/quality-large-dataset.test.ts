import { describe, expect, test } from 'vitest'

import { assessDatasetViewQuality } from '../../../src/core/shared/quality'
import { sharedDatasetViewFromExcelProjection } from '../../../src/core/shared/dataset-view'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

describe('shared DatasetView quality on large empty-row runs', () => {
  test('maps a large run of empty rows to source worksheet rows without losing order', () => {
    const rowCount = 12_000
    const rows = Array.from({ length: rowCount }, () => [''])
    const view: DatasetView = {
      id: 'large-empty-sheet',
      columns: ['Value'],
      rows,
      kinds: [{
        columnId: 'col1',
        kind: 'text',
        source: 'unspecified',
        unparsedCount: 0,
        sampleUnparsed: [],
      } satisfies ColumnKind],
      rowCount,
      provenance: { workspace: 'excel', fileName: 'large.xlsx', revision: 1 },
    }
    const worksheetId = 'sheet-large'
    const input = sharedDatasetViewFromExcelProjection(
      {
        view,
        workbookId: 'workbook-large',
        worksheetId,
        worksheetName: 'Empty rows',
        columnOrigins: [{ sheetId: worksheetId, row: 1, column: 1 }],
        rowOrigins: Array.from({ length: rowCount }, (_, index) => ({
          sheetId: worksheetId,
          row: index + 2,
        })),
        cellOrigins: Array.from({ length: rowCount }, (_, index) => [{
          sheetId: worksheetId,
          row: index + 2,
          column: 1,
        }]),
      },
      {
        numbers: 'source-lexeme',
        dates: 'iso-8601-utc',
        booleans: 'TRUE/FALSE',
        formulaValues: 'not-present',
        errorValues: 'blank',
        emptyCells: 'preserved',
        trailingEmptyCells: 'omitted-by-reader',
      },
    )

    const result = assessDatasetViewQuality(input)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const emptyRows = result.quality.issues.find((issue) => issue.code === 'empty-rows')
    expect(emptyRows?.count).toBe(rowCount)
    expect(emptyRows?.rowIndexes).toHaveLength(rowCount)
    expect(emptyRows?.rowSources).toHaveLength(rowCount)
    expect(emptyRows?.rowSources?.[0]).toBe(2)
    expect(emptyRows?.rowSources?.[rowCount - 1]).toBe(rowCount + 1)
  })
})
