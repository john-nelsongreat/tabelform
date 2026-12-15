import { describe, expect, test } from 'vitest'

import {
  createExcelCellSemanticsLookup,
  createExcelWorksheetDatasetProjection,
} from '../../../src/core/excel/model'
import { inspectExcelWorkbook } from '../../../src/core/excel/inspect'
import { OoxmlExcelWorkbookMetadataReader } from '../../../src/core/excel/ooxml-metadata-reader'
import { buildXlsxFixture } from '../../support/xlsx-fixture'

describe('B6.2 OOXML cell semantics', () => {
  test('indexes blank, inline empty-string, shared empty-string, whitespace and formula cells', async () => {
    const worksheetXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<dimension ref="A1:E2"/><sheetData>' +
      '<row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>Blank</t></is></c>' +
      '<c r="B1" t="inlineStr"><is><t>Empty inline</t></is></c>' +
      '<c r="C1" t="inlineStr"><is><t>Whitespace</t></is></c>' +
      '<c r="D1" t="inlineStr"><is><t>Formula</t></is></c>' +
      '<c r="E1" t="inlineStr"><is><t>Shared empty</t></is></c>' +
      '</row>' +
      '<row r="2">' +
      '<c r="A2" s="1"/>' +
      '<c r="B2" t="inlineStr"><is><t></t></is></c>' +
      '<c r="C2" t="inlineStr"><is><t xml:space="preserve"> </t></is></c>' +
      '<c r="D2"><f>1+2</f><v>3</v></c>' +
      '<c r="E2" t="s"><v>1</v></c>' +
      '</row></sheetData></worksheet>'
    const sharedStringsXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t>not empty</t></si><si><t></t></si></sst>'
    const bytes = buildXlsxFixture(
      [{ name: 'Data', rows: [['Blank', 'Empty inline', 'Whitespace', 'Formula', 'Shared empty'], ['', '', ' ', { formula: '1+2', cached: 3 }, '']] }],
      {
        sharedStringsXml,
        worksheetXml: { 'xl/worksheets/sheet1.xml': worksheetXml },
      },
    )
    const result = await inspectExcelWorkbook({
      workbookId: 'semantic-workbook',
      sourceFileId: 'semantic-source',
      fileName: 'semantics.xlsx',
      bytes,
    }, new OoxmlExcelWorkbookMetadataReader())
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const worksheet = result.worksheets[0]!
    expect(worksheet.formulaCellAddresses).toEqual(['D2'])
    expect(worksheet.emptyStringCellAddresses).toEqual(['B2', 'E2'])
    expect(worksheet.cellSemanticsComplete).toBe(true)

    const projection = createExcelWorksheetDatasetProjection({
      datasetId: 'semantic-dataset',
      workbookId: result.workbook.id,
      worksheetId: worksheet.id,
      worksheetName: worksheet.name,
      fileName: 'semantics.xlsx',
      revision: 1,
      headerRowIndex: 1,
      columns: ['Blank', 'Empty inline', 'Whitespace', 'Formula', 'Shared empty'],
      rows: [['', '', ' ', '3', '']],
      kinds: [
        { columnId: 'c1', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'c2', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'c3', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'c4', kind: 'numeric', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'c5', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
      ],
      sourceRowIndexes: [2],
      sourceColumnIndexes: [1, 2, 3, 4, 5],
      formulaCellAddresses: worksheet.formulaCellAddresses ?? [],
      emptyStringCellAddresses: worksheet.emptyStringCellAddresses ?? [],
      cellSemanticsComplete: worksheet.cellSemanticsComplete === true,
    })
    const cellAt = createExcelCellSemanticsLookup(projection)
    expect([0, 1, 2, 3, 4].map((columnIndex) => cellAt(0, columnIndex))).toEqual([
      { formula: false, valueKind: 'blank' },
      { formula: false, valueKind: 'empty-string' },
      { formula: false, valueKind: 'whitespace' },
      { formula: true, valueKind: 'value' },
      { formula: false, valueKind: 'empty-string' },
    ])
  })
})
