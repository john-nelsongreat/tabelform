import { describe, expect, test } from 'vitest'
import { createExcelWorksheetDatasetProjection } from '../../src/core/excel/model'
import { buildExcelWorksheetQualityBundle } from '../../src/ui/excel/quality-bundle'

describe('Excel worksheet quality bundle', () => {
  test('uses the shared quality services while retaining workbook and source-row lineage', () => {
    const projection = createExcelWorksheetDatasetProjection({
      datasetId: 'excel-dataset-1',
      workbookId: 'workbook-1',
      worksheetId: 'worksheet-1',
      worksheetName: 'Orders',
      fileName: 'orders.xlsx',
      revision: 3,
      headerRowIndex: 3,
      columns: ['Order ID', 'Amount'],
      rows: [['001', '10'], ['002', '20'], ['001', '10']],
      kinds: [
        { columnId: 'order-id', kind: 'identifier', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'amount', kind: 'numeric', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
      ],
      sourceRowIndexes: [4, 5, 6],
      sourceColumnIndexes: [1, 2],
      formulaCellAddresses: [],
      emptyStringCellAddresses: [],
      cellSemanticsComplete: true,
    })
    const before = JSON.stringify(projection)
    const bundle = buildExcelWorksheetQualityBundle(projection, {
      numbers: 'source-lexeme',
      dates: 'iso-8601-utc',
      booleans: 'TRUE/FALSE',
      formulaValues: 'not-present',
      errorValues: 'blank',
      emptyCells: 'preserved',
      trailingEmptyCells: 'omitted-by-reader',
    }, 12)
    expect(bundle?.quality).toMatchObject({
      workspace: 'excel',
      workbookId: 'workbook-1',
      worksheetId: 'worksheet-1',
      worksheetName: 'Orders',
      rowCount: 3,
    })
    expect(bundle?.recommendations.length).toBeGreaterThan(0)
    expect(bundle?.recommendations.every((recommendation) => recommendation.datasetRevision === 12)).toBe(true)
    expect(bundle?.issues.issues.some((issue) =>
      issue.rule === 'duplicate-record' && issue.references.some((reference) => reference.sourceRow === 6),
    )).toBe(true)
    expect(JSON.stringify(projection)).toBe(before)
  })
})
