import { describe, expect, test, vi } from 'vitest'

import { inspectExcelWorkbook, type ExcelWorkbookMetadataReader } from '../../../src/core/excel/inspect'

function write16(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
}
function write32(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
  bytes[offset + 2] = (value >>> 16) & 0xff
  bytes[offset + 3] = (value >>> 24) & 0xff
}
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}
function concat(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}
function validXlsx(): Uint8Array {
  const entries = [
    ['[Content_Types].xml', '<Types/>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships/>'],
    ['xl/workbook.xml', '<workbook/>'],
    ['xl/worksheets/sheet1.xml', '<worksheet/>'],
  ] as const
  const local: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const [name, source] of entries) {
    const nameBytes = new TextEncoder().encode(name)
    const data = new TextEncoder().encode(source)
    const checksum = crc32(data)
    const header = new Uint8Array(30)
    write32(header, 0, 0x04034b50)
    write16(header, 4, 20)
    write16(header, 8, 0)
    write32(header, 14, checksum)
    write32(header, 18, data.length)
    write32(header, 22, data.length)
    write16(header, 26, nameBytes.length)
    local.push(header, nameBytes, data)

    const cd = new Uint8Array(46)
    write32(cd, 0, 0x02014b50)
    write16(cd, 4, 20)
    write16(cd, 6, 20)
    write16(cd, 10, 0)
    write32(cd, 16, checksum)
    write32(cd, 20, data.length)
    write32(cd, 24, data.length)
    write16(cd, 28, nameBytes.length)
    write32(cd, 42, offset)
    central.push(cd, nameBytes)
    offset += header.length + nameBytes.length + data.length
  }
  const centralBytes = concat(central)
  const eocd = new Uint8Array(22)
  write32(eocd, 0, 0x06054b50)
  write16(eocd, 8, entries.length)
  write16(eocd, 10, entries.length)
  write32(eocd, 12, centralBytes.length)
  write32(eocd, 16, offset)
  return concat([...local, centralBytes, eocd])
}

function metadata() {
  return {
    format: 'xlsx' as const,
    dateSystem: '1900' as const,
    calculationMode: 'automatic' as const,
    sheetIds: ['sheet-1'],
    definedNames: [],
    packageParts: [
      { path: '[Content_Types].xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' as const },
      { path: 'xl/_rels/workbook.xml.rels', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' as const },
      { path: 'xl/workbook.xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' as const },
      { path: 'xl/worksheets/sheet1.xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' as const },
    ],
    fidelity: [],
    worksheets: [{
      id: 'sheet-1',
      workbookId: 'workbook-1',
      name: 'Data',
      index: 0,
      visibility: 'visible' as const,
      partPath: 'xl/worksheets/sheet1.xml',
      dimension: null,
      mergedRanges: [],
      tableNames: [],
      drawingPartPaths: [],
      rowCount: 0,
      columnCount: 0,
    }],
  }
}

describe('B5.3 workbook metadata inspection boundary', () => {
  const input = {
    workbookId: 'workbook-1',
    sourceFileId: 'source-1',
    fileName: 'data.xlsx',
    bytes: validXlsx(),
  }

  test('validates and returns workbook and ordered worksheet metadata without cell grids', async () => {
    const reader: ExcelWorkbookMetadataReader = { inspectWorkbook: vi.fn(async () => metadata()) }
    const result = await inspectExcelWorkbook(input, reader)
    expect(result.ok).toBe(true)
    expect(reader.inspectWorkbook).toHaveBeenCalledOnce()
    if (result.ok) {
      expect(result.workbook).toMatchObject({ id: 'workbook-1', sourceFileId: 'source-1', format: 'xlsx' })
      expect(result.worksheets).toHaveLength(1)
      expect(result.worksheets[0]).toMatchObject({ name: 'Data', visibility: 'visible', rowCount: 0 })
      expect(result.worksheets[0]).not.toHaveProperty('rows')
    }
  })

  test('does not invoke a metadata reader when archive preflight fails', async () => {
    const reader: ExcelWorkbookMetadataReader = { inspectWorkbook: vi.fn(async () => metadata()) }
    const result = await inspectExcelWorkbook({ ...input, bytes: new TextEncoder().encode('not a workbook') }, reader)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'not-xlsx' }] })
    expect(reader.inspectWorkbook).not.toHaveBeenCalled()
  })

  test('rejects worksheet IDs that do not match workbook order', async () => {
    const invalid = metadata()
    invalid.worksheets[0]!.id = 'different-sheet'
    const reader: ExcelWorkbookMetadataReader = { inspectWorkbook: vi.fn(async () => invalid) }
    const result = await inspectExcelWorkbook(input, reader)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'workbook-metadata-invalid' }] })
  })

  test('rejects duplicate worksheet names case-insensitively', async () => {
    const invalid = metadata()
    const second = { ...invalid.worksheets[0]!, id: 'sheet-2', name: 'data', index: 1, partPath: 'xl/worksheets/sheet2.xml' }
    invalid.sheetIds.push('sheet-2')
    invalid.packageParts.push({ path: 'xl/worksheets/sheet2.xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' })
    invalid.worksheets.push(second)
    const reader: ExcelWorkbookMetadataReader = { inspectWorkbook: vi.fn(async () => invalid) }
    const result = await inspectExcelWorkbook(input, reader)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'workbook-metadata-invalid' }] })
  })

  test('rejects worksheet metadata that references a package part absent from the workbook', async () => {
    const invalid = metadata()
    invalid.worksheets[0]!.partPath = 'xl/worksheets/not-in-package.xml'
    const reader: ExcelWorkbookMetadataReader = { inspectWorkbook: vi.fn(async () => invalid) }
    const result = await inspectExcelWorkbook(input, reader)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'workbook-metadata-invalid' }] })
  })

  test('gives the parser an isolated byte copy so source bytes remain immutable', async () => {
    const original = input.bytes.slice()
    const reader: ExcelWorkbookMetadataReader = { inspectWorkbook: vi.fn(async (bytes: Uint8Array) => { bytes[0] = 0; return metadata() }) }
    await inspectExcelWorkbook(input, reader)
    expect(input.bytes).toEqual(original)
  })

  test('converts parser failures to a safe non-destructive error', async () => {
    const reader: ExcelWorkbookMetadataReader = { inspectWorkbook: vi.fn(async () => { throw new Error('parser internals') }) }
    const result = await inspectExcelWorkbook(input, reader)
    expect(result).toMatchObject({
      ok: false,
      errors: [{ message: 'The workbook metadata could not be read safely. The original file has not been changed.' }],
    })
    expect(JSON.stringify(result)).not.toContain('parser internals')
  })
})
