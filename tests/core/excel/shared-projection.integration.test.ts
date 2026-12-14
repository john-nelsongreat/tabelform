import { describe, expect, test } from 'vitest'

import { analyzeDatasetView } from '../../../src/core/shared/analysis'
import {
  acceptDatasetView,
  sharedDatasetViewFromExcelProjection,
} from '../../../src/core/shared/dataset-view'
import { assessDatasetViewQuality } from '../../../src/core/shared/quality'
import { extractExcelWorksheet } from '../../../src/core/excel/extract'
import {
  inspectExcelWorkbook,
  type ExcelWorkbookInspectionResult,
} from '../../../src/core/excel/inspect'
import { OoxmlExcelWorkbookMetadataReader } from '../../../src/core/excel/ooxml-metadata-reader'
import type { ExcelWorksheet } from '../../../src/core/excel/model'
import { ReadExcelFileWorksheetReader } from '../../../src/worker/excel-reader'
import {
  buildMultiWorksheetFixture,
  buildWorksheetFixture,
} from '../../support/xlsx-fixture'

const reader = new ReadExcelFileWorksheetReader()

async function inspect(bytes: Uint8Array): Promise<
  Extract<ExcelWorkbookInspectionResult, { ok: true }>
> {
  const result = await inspectExcelWorkbook(
    {
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'multi.xlsx',
      bytes,
    },
    new OoxmlExcelWorkbookMetadataReader(),
  )
  if (!result.ok) throw new Error(`Inspection failed: ${result.errors[0]?.message ?? 'unknown'}`)
  return result
}

function selection(worksheet: ExcelWorksheet) {
  return {
    id: worksheet.id,
    name: worksheet.name,
    index: worksheet.index,
    visibility: worksheet.visibility,
    rowCount: worksheet.rowCount,
    columnCount: worksheet.columnCount,
  }
}

async function extractSheet(
  inspection: Extract<ExcelWorkbookInspectionResult, { ok: true }>,
  bytes: Uint8Array,
  name: string,
  datasetId: string,
  headerRowIndex = 1,
) {
  const worksheet = inspection.worksheets.find((sheet) => sheet.name === name)
  if (worksheet === undefined) throw new Error(`Missing worksheet ${name}`)
  const data = await reader.readWorksheet(bytes, name)
  const formulaParts =
    inspection.workbook.fidelity.find((record) => record.feature === 'formulas')
      ?.affectedPartPaths ?? []
  const result = extractExcelWorksheet({
    datasetId,
    workbookId: inspection.workbook.id,
    fileName: inspection.workbook.fileName,
    revision: 3,
    headerRowIndex,
    worksheet: selection(worksheet),
    data,
    hasFormulaCells: formulaParts.includes(worksheet.partPath),
  })
  if (!result.ok) throw new Error(`Extraction failed for ${name}`)
  return result
}

describe('B5.5 shared projection integration', () => {
  test('real multi-worksheet projections enter analytics and quality as isolated datasets', async () => {
    const bytes = buildMultiWorksheetFixture()
    const before = bytes.slice()
    const inspection = await inspect(bytes)

    const extracted = new Map<
      string,
      Awaited<ReturnType<typeof extractSheet>>
    >()
    for (const name of ['Sales', 'Customers', 'Hidden', 'VeryHidden'] as const) {
      extracted.set(
        name,
        await extractSheet(
          inspection,
          bytes,
          name,
          `excel-dataset-3-${inspection.worksheets.find((sheet) => sheet.name === name)?.index}`,
          name === 'Customers' ? 2 : 1,
        ),
      )
    }

    const analyses = new Map<string, ReturnType<typeof analyzeDatasetView>>()
    const qualities = new Map<string, ReturnType<typeof assessDatasetViewQuality>>()
    const datasetIds = new Set<string>()
    const worksheetIds = new Set<string>()

    for (const [name, result] of extracted) {
      const sharedInput = sharedDatasetViewFromExcelProjection(
        result.projection,
        result.valueSemantics,
      )
      const accepted = acceptDatasetView(sharedInput)
      expect(accepted.ok).toBe(true)
      if (!accepted.ok) continue

      const analysis = analyzeDatasetView(sharedInput)
      const quality = assessDatasetViewQuality(sharedInput)
      expect(analysis.ok && quality.ok).toBe(true)
      if (!analysis.ok || !quality.ok) continue

      analyses.set(name, analysis)
      qualities.set(name, quality)
      datasetIds.add(analysis.analysis.datasetId)
      worksheetIds.add(analysis.analysis.worksheetId ?? '')

      expect(analysis.analysis.workbookId).toBe('workbook-1')
      expect(analysis.analysis.worksheetId).toBe(result.projection.worksheetId)
      expect(analysis.analysis.worksheetName).toBe(name)
      expect(quality.quality.workbookId).toBe('workbook-1')
      expect(quality.quality.worksheetId).toBe(result.projection.worksheetId)
      expect(quality.quality.worksheetName).toBe(name)
      expect(sharedInput.lineage?.rowOrigins).toEqual(result.projection.rowOrigins)
      expect(sharedInput.lineage?.cellOrigins[0]?.[0]).toEqual(
        result.projection.cellOrigins[0]?.[0],
      )
      expect(sharedInput.valueSemantics?.formulaValues).toBe(
        result.valueSemantics.formulaValues,
      )
    }

    expect(datasetIds.size).toBe(4)
    expect(worksheetIds.size).toBe(4)

    const sales = extracted.get('Sales')
    const salesAnalysis = analyses.get('Sales')
    const salesQuality = qualities.get('Sales')
    expect(sales?.projection.view.rows[0]).toEqual(['00123', '10', 'first'])
    expect(salesAnalysis?.ok && salesAnalysis.analysis.rowCount).toBe(2)
    expect(salesQuality?.ok && salesQuality.quality.emptyCellCount).toBe(0)

    const customers = extracted.get('Customers')
    const customersAnalysis = analyses.get('Customers')
    expect(customers?.projection.view.rows[0]).toEqual(['C-1', 'Ada', 'TRUE'])
    expect(customersAnalysis?.ok && customersAnalysis.analysis.rowCount).toBe(2)

    expect(bytes).toEqual(before)
  })

  test('cached formula results enter shared services without formula recalculation', async () => {
    const bytes = buildWorksheetFixture()
    const inspection = await inspect(bytes)
    const sales = await extractSheet(inspection, bytes, 'Data', 'excel-dataset-3-0')
    const sharedInput = sharedDatasetViewFromExcelProjection(
      sales.projection,
      sales.valueSemantics,
    )

    expect(sharedInput.valueSemantics).toMatchObject({
      formulaValues: 'cached-values-not-recalculated',
      displayedValues: 'not-available',
    })
    expect(sales.projection.view.rows[0]?.[3]).toBe('191.34')
    expect(sales.projection.view.columns[3]).toBe('Formula')
    expect(sales.projection.cellOrigins[0]?.[3]).toEqual({
      sheetId: sales.projection.worksheetId,
      row: 2,
      column: 4,
    })

    const analysis = analyzeDatasetView(sharedInput)
    const quality = assessDatasetViewQuality(sharedInput)
    expect(analysis.ok && quality.ok).toBe(true)
    if (!analysis.ok || !quality.ok) return
    expect(analysis.analysis.formula.flaggedCellCount).toBe(0)
    expect(quality.quality.emptyRowCount).toBe(1)
    expect(
      quality.quality.issues.find((candidate) => candidate.code === 'empty-rows')
        ?.rowSources,
    ).toEqual([4])
  })

  test('plain worksheets report zero findings and keep source worksheet rows', async () => {
    const bytes = buildMultiWorksheetFixture()
    const inspection = await inspect(bytes)
    const result = await extractSheet(inspection, bytes, 'Sales', 'excel-dataset-3-0')
    const sharedInput = sharedDatasetViewFromExcelProjection(
      result.projection,
      result.valueSemantics,
    )
    const analysis = analyzeDatasetView(sharedInput)
    const quality = assessDatasetViewQuality(sharedInput)

    expect(analysis.ok && quality.ok).toBe(true)
    if (!analysis.ok || !quality.ok) return
    expect(analysis.analysis.formula.flaggedCellCount).toBe(0)
    expect(quality.quality.emptyRowCount).toBe(0)
    expect(sharedInput.lineage?.rowOrigins.map((origin) => origin.row)).toEqual([2, 3])
    expect(sharedInput.valueSemantics).toMatchObject({
      formulaValues: 'not-present',
      displayedValues: 'not-available',
    })
  })

  test('an empty worksheet never becomes a service dataset', async () => {
    const bytes = buildMultiWorksheetFixture()
    const inspection = await inspect(bytes)
    const empty = inspection.worksheets.find((sheet) => sheet.name === 'Empty')
    expect(empty?.rowCount).toBe(0)
    if (empty === undefined) return
    const data = await reader.readWorksheet(bytes, 'Empty')
    const result = extractExcelWorksheet({
      datasetId: 'excel-dataset-3-4',
      workbookId: inspection.workbook.id,
      fileName: inspection.workbook.fileName,
      revision: 3,
      headerRowIndex: 1,
      worksheet: selection(empty),
      data,
    })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'empty-worksheet' }] })
  })
})
