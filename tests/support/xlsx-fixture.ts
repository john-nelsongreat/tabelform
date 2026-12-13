/**
 * Deterministic, in-repository OOXML fixture writer for tests and E2E.
 *
 * The writer is intentionally minimal and independent of `read-excel-file`: tests
 * exercise the application's inspected workbook and the approved reader against
 * real ZIP/OOXML bytes. The richer Python-generated fixtures remain the optional
 * `XLSX_PROBE_DIR` integration path.
 */
import { strToU8, zipSync } from 'fflate'

export type FixtureFormulaCell = {
  formula: string
  cached?: string | number | boolean
}

export type FixtureCell = string | number | boolean | Date | FixtureFormulaCell | null

export interface FixtureSheet {
  name: string
  state?: 'visible' | 'hidden' | 'veryHidden'
  rows?: readonly (readonly FixtureCell[])[]
  mergedRanges?: readonly string[]
}

export interface FixturePackageOptions {
  /** Test-only replacement for `xl/sharedStrings.xml`, used by adversarial fixtures. */
  sharedStringsXml?: string
  /** Test-only raw replacement for one worksheet part, keyed by part path. */
  worksheetXml?: Readonly<Record<string, string>>
}

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30)
const DAY_MS = 86_400_000

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function escapeAttribute(value: string): string {
  return escapeXml(value)
}

function columnName(index: number): string {
  let value = index + 1
  let name = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    value = Math.floor((value - 1) / 26)
  }
  return name
}

function excelSerial(date: Date): string {
  return String((date.getTime() - EXCEL_EPOCH_UTC) / DAY_MS)
}

function buildPackage(sheets: readonly FixtureSheet[], options: FixturePackageOptions = {}): Uint8Array {
  if (sheets.length === 0) throw new Error('A fixture workbook needs at least one sheet.')
  const names = new Set(sheets.map((sheet) => sheet.name.toLocaleLowerCase('en-US')))
  if (names.size !== sheets.length) throw new Error('Fixture worksheet names must be unique.')

  const shared: string[] = []
  const sharedIndex = new Map<string, number>()
  const sharedFor = (value: string): number => {
    const existing = sharedIndex.get(value)
    if (existing !== undefined) return existing
    const index = shared.length
    shared.push(value)
    sharedIndex.set(value, index)
    return index
  }

  const worksheetParts = sheets.map((sheet, sheetIndex) => {
    let maxRow = 0
    let maxColumn = 0
    const rowXml: string[] = []
    const rows = sheet.rows ?? []
    for (const [rowIndex, row] of rows.entries()) {
      maxRow = Math.max(maxRow, rowIndex + 1)
      const cells: string[] = []
      for (const [columnIndex, cell] of row.entries()) {
        if (cell === null || cell === '') continue
        const reference = `${columnName(columnIndex)}${rowIndex + 1}`
        maxColumn = Math.max(maxColumn, columnIndex + 1)
        if (typeof cell === 'string') {
          cells.push(`<c r="${reference}" t="s"><v>${sharedFor(cell)}</v></c>`)
        } else if (typeof cell === 'number') {
          cells.push(`<c r="${reference}"><v>${cell}</v></c>`)
        } else if (typeof cell === 'boolean') {
          cells.push(`<c r="${reference}" t="b"><v>${cell ? 1 : 0}</v></c>`)
        } else if (cell instanceof Date) {
          cells.push(`<c r="${reference}" s="1"><v>${excelSerial(cell)}</v></c>`)
        } else {
          const cached = cell.cached
          if (cached === undefined) {
            cells.push(`<c r="${reference}"><f>${escapeXml(cell.formula)}</f></c>`)
          } else if (typeof cached === 'number') {
            cells.push(`<c r="${reference}"><f>${escapeXml(cell.formula)}</f><v>${cached}</v></c>`)
          } else if (typeof cached === 'boolean') {
            cells.push(
              `<c r="${reference}" t="b"><f>${escapeXml(cell.formula)}</f><v>${cached ? 1 : 0}</v></c>`,
            )
          } else {
            cells.push(
              `<c r="${reference}" t="str"><f>${escapeXml(cell.formula)}</f><v>${escapeXml(cached)}</v></c>`,
            )
          }
          maxColumn = Math.max(maxColumn, columnIndex + 1)
        }
      }
      rowXml.push(
        cells.length === 0
          ? `<row r="${rowIndex + 1}"/>`
          : `<row r="${rowIndex + 1}">${cells.join('')}</row>`,
      )
    }

    const dimension =
      maxRow > 0 && maxColumn > 0
        ? `<dimension ref="A1:${columnName(maxColumn - 1)}${maxRow}"/>`
        : ''
    const merges =
      sheet.mergedRanges === undefined || sheet.mergedRanges.length === 0
        ? ''
        : `<mergeCells count="${sheet.mergedRanges.length}">${sheet.mergedRanges
            .map((range) => `<mergeCell ref="${escapeAttribute(range)}"/>`)
            .join('')}</mergeCells>`
    return {
      path: `xl/worksheets/sheet${sheetIndex + 1}.xml`,
      xml:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `${dimension}<sheetData>${rowXml.join('')}</sheetData>${merges}</worksheet>`,
    }
  })

  const sharedStringsXml =
    options.sharedStringsXml ??
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">` +
      shared.map((value) => `<si><t xml:space="preserve">${escapeXml(value)}</t></si>`).join('') +
      `</sst>`

  const workbookSheets = sheets
    .map(
      (sheet, index) =>
        `<sheet name="${escapeAttribute(sheet.name)}" sheetId="${index + 1}"` +
        `${sheet.state === undefined || sheet.state === 'visible' ? '' : ` state="${sheet.state}"`} r:id="rId${index + 1}"/>`,
    )
    .join('')
  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<workbookPr/><sheets>${workbookSheets}</sheets><calcPr calcMode="auto"/></workbook>`

  const sheetRelationships = sheets
    .map(
      (_, index) =>
        `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
    )
    .join('')
  const styles = sheets.length + 1
  const sharedStringsRelationship = sheets.length + 2
  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `${sheetRelationships}` +
    `<Relationship Id="rId${styles}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${sharedStringsRelationship}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`

  const styleOverrides =
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>`
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    sheets
      .map(
        (_, index) =>
          `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('') +
    `${styleOverrides}</Types>`

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>` +
    `<borders count="1"><border/></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>` +
    `</styleSheet>`

  const entries: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
    'xl/styles.xml': strToU8(stylesXml),
    'xl/sharedStrings.xml': strToU8(sharedStringsXml),
  }
  for (const part of worksheetParts) {
    entries[part.path] = strToU8(options.worksheetXml?.[part.path] ?? part.xml)
  }
  return zipSync(entries, { level: 6 })
}

/** A workbook with Data, Hidden, VeryHidden and Empty worksheets. */
export function buildWorksheetFixture(): Uint8Array {
  return buildPackage([
    {
      name: 'Data',
      rows: [
        ['Code', 'ID', 'Amount', 'Formula', 'Date', 'Active', 'Note'],
        ['00123', 'A-1', 123.45, { formula: 'SUM(C2:C3)', cached: 191.34 }, new Date('2024-01-02T00:00:00.000Z'), true, '  spaced  '],
        ['00007', 'A-2', 67.89, { formula: 'C2+C3', cached: 191.34 }, new Date('2024-01-03T00:00:00.000Z'), false, ''],
        [],
        ['Merged heading'],
      ],
      mergedRanges: ['A5:B5'],
    },
    { name: 'Hidden', state: 'hidden', rows: [['hidden-value', 42]] },
    { name: 'VeryHidden', state: 'veryHidden', rows: [['very-hidden-value']] },
    { name: 'Empty', rows: [] },
  ])
}

/** A workbook with several independent data sheets, hidden sheets and one empty sheet. */
export function buildMultiWorksheetFixture(): Uint8Array {
  return buildPackage([
    {
      name: 'Sales',
      rows: [
        ['Code', 'Amount', 'Note'],
        ['00123', 10, 'first'],
        ['00007', 20, 'second'],
      ],
    },
    {
      name: 'Customers',
      rows: [
        ['Customer report'],
        ['Customer ID', 'Name', 'Active'],
        ['C-1', 'Ada', true],
        ['C-2', 'Grace', false],
      ],
    },
    { name: 'Hidden', state: 'hidden', rows: [['Month', 'Total'], ['Jan', 5]] },
    { name: 'VeryHidden', state: 'veryHidden', rows: [['Secret'], ['hidden-value']] },
    { name: 'Empty', rows: [] },
  ])
}

export function buildWorksheetFixtureWithSharedStringsXml(xml: string): Uint8Array {
  return buildPackage(
    [
      { name: 'Data', rows: [['Name'], ['value']] },
      { name: 'Empty', rows: [] },
    ],
    { sharedStringsXml: xml },
  )
}

/** A workbook whose first worksheet XML is replaced, for adversarial preflight tests. */
export function buildWorksheetFixtureWithWorksheetXml(xml: string): Uint8Array {
  return buildPackage(
    [
      { name: 'Data', rows: [['Name'], ['value']] },
      { name: 'Empty', rows: [] },
    ],
    { worksheetXml: { 'xl/worksheets/sheet1.xml': xml } },
  )
}

export { buildPackage as buildXlsxFixture }
