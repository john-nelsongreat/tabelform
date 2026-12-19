import { describe, expect, test } from 'vitest'

import {
  excelCellToText,
  extractExcelWorksheet,
  isExcelRawCellEmpty,
  type ExcelRawCellValue,
  type ExcelWorksheetData,
  type ExcelWorksheetSelection,
} from '../../../src/core/excel/extract'

const DATA_SHEET: ExcelWorksheetSelection = {
  id: '1',
  name: 'Data',
  index: 0,
  visibility: 'visible',
  rowCount: 4,
  columnCount: 3,
}

function extract(
  rows: readonly (readonly ExcelRawCellValue[])[],
  overrides: Partial<Parameters<typeof extractExcelWorksheet>[0]> = {},
) {
  return extractExcelWorksheet({
    datasetId: 'dataset-1',
    workbookId: 'workbook-1',
    fileName: 'workbook.xlsx',
    revision: 7,
    headerRowIndex: 1,
    worksheet: DATA_SHEET,
    data: { sheetName: 'Data', rows },
    ...overrides,
  })
}

function expectOk(
  result: ReturnType<typeof extractExcelWorksheet>,
): Extract<ReturnType<typeof extractExcelWorksheet>, { ok: true }> {
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error('Expected extraction to succeed.')
  return result
}

describe('Excel cell text semantics', () => {
  test('empty raw values are recognised without treating zero or false as empty', () => {
    expect(isExcelRawCellEmpty(null)).toBe(true)
    expect(isExcelRawCellEmpty(undefined)).toBe(true)
    expect(isExcelRawCellEmpty('')).toBe(true)
    expect(isExcelRawCellEmpty(0)).toBe(false)
    expect(isExcelRawCellEmpty(false)).toBe(false)
  })

  test('strings stay exactly as read, including whitespace and leading zeros', () => {
    expect(excelCellToText(' 00123 ')).toBe(' 00123 ')
    expect(excelCellToText('00123')).toBe('00123')
  })

  test('numbers keep their source lexeme, booleans become TRUE/FALSE and dates become UTC ISO', () => {
    expect(excelCellToText('1.2300')).toBe('1.2300')
    expect(excelCellToText(123.45)).toBe('123.45')
    expect(excelCellToText(0)).toBe('0')
    expect(excelCellToText(true)).toBe('TRUE')
    expect(excelCellToText(false)).toBe('FALSE')
    expect(excelCellToText(new Date('2024-02-29T12:34:56.000Z'))).toBe(
      '2024-02-29T12:34:56.000Z',
    )
    expect(excelCellToText(new Date('invalid'))).toBe('')
    expect(excelCellToText(null)).toBe('')
  })
})

describe('extractExcelWorksheet', () => {
  test('projects a rectangular DatasetView with explicit workbook, sheet, row and cell origins', () => {
    const rows: ExcelRawCellValue[][] = [
      ['Code', 'Amount', 'Active', 'When', 'Duplicate', 'Duplicate', ''],
      ['00123', '123.45', true, new Date('2024-01-02T00:00:00.000Z'), 'left', 'right', ''],
      ['00007', '67.89', false, new Date('2024-01-03T00:00:00.000Z'), 'x', 'y', 'z'],
    ]
    const copy = rows.map((row) => [...row])
    const result = expectOk(extract(rows))

    expect(result.projection.workbookId).toBe('workbook-1')
    expect(result.projection.worksheetId).toBe('1')
    expect(result.projection.worksheetName).toBe('Data')
    expect(result.projection.view).toMatchObject({
      id: 'dataset-1',
      columns: [
        'Code',
        'Amount',
        'Active',
        'When',
        'Duplicate',
        'Duplicate (2)',
        'Column 7',
      ],
      rowCount: 2,
      provenance: { workspace: 'excel', fileName: 'workbook.xlsx', revision: 7 },
    })
    expect(result.projection.view.rows).toEqual([
      ['00123', '123.45', 'TRUE', '2024-01-02T00:00:00.000Z', 'left', 'right', ''],
      ['00007', '67.89', 'FALSE', '2024-01-03T00:00:00.000Z', 'x', 'y', 'z'],
    ])
    expect(result.projection.view.kinds.map((kind) => kind.kind)).toEqual([
      'identifier',
      'numeric',
      'boolean',
      'date',
      'text',
      'text',
      'text',
    ])
    expect(result.projection.view.kinds.map((kind) => kind.columnId)).toEqual([
      'col1',
      'col2',
      'col3',
      'col4',
      'col5',
      'col6',
      'col7',
    ])
    expect(result.projection.rowOrigins).toEqual([
      { sheetId: '1', row: 2 },
      { sheetId: '1', row: 3 },
    ])
    expect(result.projection.columnOrigins).toEqual([
      { sheetId: '1', row: 1, column: 1 },
      { sheetId: '1', row: 1, column: 2 },
      { sheetId: '1', row: 1, column: 3 },
      { sheetId: '1', row: 1, column: 4 },
      { sheetId: '1', row: 1, column: 5 },
      { sheetId: '1', row: 1, column: 6 },
      { sheetId: '1', row: 1, column: 7 },
    ])
    expect(result.projection.cellOrigins[1]?.[5]).toEqual({
      sheetId: '1',
      row: 3,
      column: 6,
    })
    expect(rows).toEqual(copy)
    expect(result.worksheet).toEqual(DATA_SHEET)
    expect(result.headerRowIndex).toBe(1)
    expect(result.ignoredRowCount).toBe(0)
    expect(result.headerLabels).toEqual(result.projection.view.columns)
  })

  test('a later header row ignores earlier rows but keeps true source row indexes', () => {
    const result = expectOk(
      extract(
        [
          ['Quarterly report'],
          ['Code', 'Amount'],
          ['00123', '10'],
          [],
          ['00007', '20'],
        ],
        { headerRowIndex: 2 },
      ),
    )

    expect(result.ignoredRowCount).toBe(1)
    expect(result.projection.view.rows).toEqual([
      ['00123', '10'],
      ['', ''],
      ['00007', '20'],
    ])
    expect(result.projection.rowOrigins).toEqual([
      { sheetId: '1', row: 3 },
      { sheetId: '1', row: 4 },
      { sheetId: '1', row: 5 },
    ])
    expect(result.projection.view.kinds.map((kind) => kind.kind)).toEqual([
      'identifier',
      'numeric',
    ])
  })

  test('uses the header and data width, ignoring cells that exist only above the header', () => {
    const result = expectOk(
      extract(
        [
          ['A very wide title row', 'that continues', 'past the table', 'here'],
          ['Code', 'Amount'],
          ['00123', '10'],
        ],
        { headerRowIndex: 2 },
      ),
    )

    expect(result.projection.view.columns).toEqual(['Code', 'Amount'])
    expect(result.projection.view.rows).toEqual([['00123', '10']])
  })

  test('preserves leading-zero identifiers only when the source stores text', () => {
    const result = expectOk(
      extract([
        ['Code', 'Quantity'],
        ['00123', '2'],
        ['00007', '3'],
      ]),
    )

    expect(result.projection.view.rows).toEqual([
      ['00123', '2'],
      ['00007', '3'],
    ])
    expect(result.projection.view.kinds[0]).toMatchObject({
      kind: 'identifier',
      source: 'unspecified',
      unparsedCount: 0,
    })
    expect(result.projection.view.kinds[1]).toMatchObject({ kind: 'numeric' })
  })

  test('mixed text keeps a column textual and preserves every value string', () => {
    const result = expectOk(
      extract([
        ['Reference'],
        ['00123'],
        ['A-9'],
      ]),
    )

    expect(result.projection.view.kinds[0]).toMatchObject({
      kind: 'text',
      source: 'unspecified',
    })
    expect(result.projection.view.rows).toEqual([['00123'], ['A-9']])
  })

  test('pads short data rows and reports their true source rows', () => {
    const result = expectOk(
      extract(
        [
          ['Code', 'Amount', 'Note'],
          ['00123', '10'],
          ['00007', '20', 'ok'],
        ],
        { headerRowIndex: 1 },
      ),
    )

    expect(result.projection.view.rows).toEqual([
      ['00123', '10', ''],
      ['00007', '20', 'ok'],
    ])
    expect(result.warnings).toContainEqual(
      expect.objectContaining({
        code: 'short-row-padded',
        rowSourceIndexes: [2],
      }),
    )
  })

  test('reports empty and duplicate headers with source column positions', () => {
    const result = expectOk(
      extract([
        ['Name', 'Name', ''],
        ['a', 'b', 'c'],
      ]),
    )

    expect(result.projection.view.columns).toEqual(['Name', 'Name (2)', 'Column 3'])
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'duplicate-header',
          columnPositions: [1, 2],
        }),
        expect.objectContaining({
          code: 'empty-header',
          columnPositions: [3],
        }),
      ]),
    )
  })

  test('distinguishes a literal disambiguated header from a generated suffix', () => {
    const result = expectOk(
      extract([
        ['Name (2)', 'Name', 'Name'],
        ['a', 'b', 'c'],
      ]),
    )

    expect(result.projection.view.columns).toEqual(['Name (2)', 'Name', 'Name (3)'])
  })

  test('records deterministic date and boolean semantics and does not claim recalculation', () => {
    const result = expectOk(
      extract(
        [
          ['When', 'Active', 'Formula'],
          [new Date('2024-01-02T00:00:00.000Z'), true, '191.34'],
        ],
        { hasFormulaCells: true },
      ),
    )

    expect(result.valueSemantics).toEqual({
      numbers: 'source-lexeme',
      dates: 'iso-8601-utc',
      booleans: 'TRUE/FALSE',
      formulaValues: 'cached-values-not-recalculated',
      errorValues: 'blank',
      emptyCells: 'preserved',
      trailingEmptyCells: 'omitted-by-reader',
    })
    expect(result.warnings.map((warning) => warning.code)).toEqual(
      expect.arrayContaining([
        'date-values-normalized',
        'boolean-values-normalized',
        'cached-formula-values',
      ]),
    )
    expect(result.projection.view.rows).toEqual([
      ['2024-01-02T00:00:00.000Z', 'TRUE', '191.34'],
    ])
  })

  test('does not warn about formulas when the selected worksheet has none', () => {
    const result = expectOk(
      extract([
        ['Name'],
        ['a'],
      ]),
    )

    expect(result.valueSemantics.formulaValues).toBe('not-present')
    expect(result.warnings.map((warning) => warning.code)).not.toContain('cached-formula-values')
  })

  test('an empty worksheet is an explicit extraction error', () => {
    const result = extract([])
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          code: 'empty-worksheet',
          message: expect.stringContaining('contains no cells'),
        },
      ],
    })
  })

  test('invalid and out-of-range header rows are explicit extraction errors', () => {
    const numeric = extract([['Name'], ['a']], { headerRowIndex: 0 })
    expect(numeric.ok).toBe(false)
    if (!numeric.ok) expect(numeric.errors[0]?.code).toBe('invalid-header-row')

    const fractional = extract([['Name'], ['a']], { headerRowIndex: 1.5 })
    expect(fractional.ok).toBe(false)
    if (!fractional.ok) expect(fractional.errors[0]?.code).toBe('invalid-header-row')

    const outOfRange = extract([['Name'], ['a']], { headerRowIndex: 5 })
    expect(outOfRange.ok).toBe(false)
    if (!outOfRange.ok) {
      expect(outOfRange.errors[0]?.code).toBe('header-row-out-of-range')
      expect(outOfRange.errors[0]?.message).toContain('has 2 row(s)')
    }
  })

  test('a header at the final row produces a dataset with columns and no rows', () => {
    const result = expectOk(extract([['Name', 'Amount']]))
    expect(result.projection.view.columns).toEqual(['Name', 'Amount'])
    expect(result.projection.view.rows).toEqual([])
    expect(result.projection.view.rowCount).toBe(0)
    expect(result.projection.rowOrigins).toEqual([])
  })

  test('an ExcelWorksheetData copy is not required and source data is never a Dataset object', () => {
    const data: ExcelWorksheetData = {
      sheetName: 'Data',
      rows: [
        ['Code'],
        ['00123'],
      ],
    }
    const result = expectOk(extract(data.rows))
    expect(data.rows).toEqual([['Code'], ['00123']])
    expect(result.projection.view.rows).not.toBe(data.rows)
  })
})
