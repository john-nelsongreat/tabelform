import { describe, expect, test } from 'vitest'

import { projectExcelWorkbookSchema } from '../../../src/core/projects/excel-workbook'

function validRecord() {
  const workbookId = 'workbook-1'
  const sourceFileId = 'source-1'
  return {
    schemaVersion: 1,
    id: workbookId,
    projectId: 'project-1',
    sourceFileId,
    workbook: {
      schemaVersion: 1,
      id: workbookId,
      sourceFileId,
      fileName: 'sales.xlsx',
      format: 'xlsx',
      dateSystem: null,
      calculationMode: null,
      sheetIds: ['sheet-1', 'sheet-2'],
      definedNames: [],
      packageParts: [],
      fidelity: [],
    },
    worksheets: [
      {
        id: 'sheet-1',
        workbookId,
        name: 'Sales',
        index: 0,
        visibility: 'visible',
        partPath: 'xl/worksheets/sheet1.xml',
        dimension: null,
        mergedRanges: [],
        tableNames: [],
        drawingPartPaths: [],
        rowCount: 12,
        columnCount: 3,
      },
      {
        id: 'sheet-2',
        workbookId,
        name: 'Hidden',
        index: 1,
        visibility: 'hidden',
        partPath: 'xl/worksheets/sheet2.xml',
        dimension: null,
        mergedRanges: [],
        tableNames: [],
        drawingPartPaths: [],
        rowCount: 4,
        columnCount: 2,
      },
    ],
    selectedWorksheetIds: ['sheet-1', 'sheet-2'],
    worksheetHeaderRows: [
      { worksheetId: 'sheet-1', headerRowIndex: 1 },
      { worksheetId: 'sheet-2', headerRowIndex: 3 },
    ],
    worksheetDatasetLinks: [
      { worksheetId: 'sheet-1', datasetId: 'dataset-1' },
      { worksheetId: 'sheet-2', datasetId: 'dataset-2' },
    ],
    createdAt: '2026-12-14T08:00:00.000Z',
    updatedAt: '2026-12-14T08:00:00.000Z',
  }
}

describe('project Excel workbook metadata schema', () => {
  test('accepts one original source reference with independent selected-sheet datasets', () => {
    const result = projectExcelWorkbookSchema.safeParse(validRecord())
    expect(result.success).toBe(true)
    if (!result.success) return

    expect(result.data.sourceFileId).toBe('source-1')
    expect(result.data.selectedWorksheetIds).toEqual(['sheet-1', 'sheet-2'])
    expect(result.data.worksheetDatasetLinks).toEqual([
      { worksheetId: 'sheet-1', datasetId: 'dataset-1' },
      { worksheetId: 'sheet-2', datasetId: 'dataset-2' },
    ])
  })

  test('rejects a workbook metadata record linked to a different source file', () => {
    const record = validRecord()
    record.workbook.sourceFileId = 'another-source'
    expect(projectExcelWorkbookSchema.safeParse(record).success).toBe(false)
  })

  test('rejects duplicate, missing or foreign worksheet selections', () => {
    const duplicate = validRecord()
    duplicate.selectedWorksheetIds = ['sheet-1', 'sheet-1']
    expect(projectExcelWorkbookSchema.safeParse(duplicate).success).toBe(false)

    const foreign = validRecord()
    foreign.selectedWorksheetIds = ['sheet-3']
    expect(projectExcelWorkbookSchema.safeParse(foreign).success).toBe(false)

    const empty = validRecord()
    empty.selectedWorksheetIds = []
    empty.worksheetDatasetLinks = []
    expect(projectExcelWorkbookSchema.safeParse(empty).success).toBe(false)
  })

  test('requires one independent header row for every selected worksheet', () => {
    const missing = validRecord()
    missing.worksheetHeaderRows.pop()
    expect(projectExcelWorkbookSchema.safeParse(missing).success).toBe(false)

    const duplicate = validRecord()
    duplicate.worksheetHeaderRows[1] = { worksheetId: 'sheet-1', headerRowIndex: 2 }
    expect(projectExcelWorkbookSchema.safeParse(duplicate).success).toBe(false)

    const invalid = validRecord()
    invalid.worksheetHeaderRows[1] = { worksheetId: 'sheet-2', headerRowIndex: 0 }
    expect(projectExcelWorkbookSchema.safeParse(invalid).success).toBe(false)

    const wrongOrder = validRecord()
    wrongOrder.worksheetHeaderRows.reverse()
    expect(projectExcelWorkbookSchema.safeParse(wrongOrder).success).toBe(false)
  })

  test('requires one distinct project dataset for every selected worksheet', () => {
    const missing = validRecord()
    missing.worksheetDatasetLinks.pop()
    expect(projectExcelWorkbookSchema.safeParse(missing).success).toBe(false)

    const duplicateDataset = validRecord()
    duplicateDataset.worksheetDatasetLinks[1] = {
      worksheetId: 'sheet-2',
      datasetId: 'dataset-1',
    }
    expect(projectExcelWorkbookSchema.safeParse(duplicateDataset).success).toBe(false)
  })

  test('rejects worksheet order or workbook ownership mismatches', () => {
    const wrongOrder = validRecord()
    wrongOrder.worksheets.reverse()
    expect(projectExcelWorkbookSchema.safeParse(wrongOrder).success).toBe(false)

    const wrongOwner = validRecord()
    wrongOwner.worksheets[1]!.workbookId = 'another-workbook'
    expect(projectExcelWorkbookSchema.safeParse(wrongOwner).success).toBe(false)
  })

  test('rejects unsupported XLSM metadata', () => {
    const record = validRecord()
    record.workbook.format = 'xlsm'
    expect(projectExcelWorkbookSchema.safeParse(record).success).toBe(false)
  })
})
