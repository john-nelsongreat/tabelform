import { describe, expect, test } from 'vitest'
import { detectFormat } from '../../../src/core/import/detect-format'

function writeUint32LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff
  buf[offset + 1] = (value >> 8) & 0xff
  buf[offset + 2] = (value >> 16) & 0xff
  buf[offset + 3] = (value >>> 24) & 0xff
}

function writeUint16LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff
  buf[offset + 1] = (value >> 8) & 0xff
}

/**
 * Build a complete, structurally valid minimal ZIP archive (stored, uncompressed
 * entries) with local file headers and an end-of-central-directory record.
 * Contents are not inflated — this is purely structural.
 *
 * @param entries - array of { name, data, encrypted, dataDescriptor }
 * @returns complete ZIP bytes
 */
function buildZip(
  entries: Array<{
    name: string
    data: Uint8Array
    encrypted?: boolean
    dataDescriptor?: boolean
    dataDescriptorWithSignature?: boolean
  }>,
): Uint8Array {
  const parts: Uint8Array[] = []

  for (const entry of entries) {
    const flags =
      (entry.encrypted ? 0x0001 : 0) |
      (entry.dataDescriptor ? 0x0008 : 0)

    if (entry.dataDescriptor) {
      // Data descriptor: sizes in local header are zero; real sizes follow data.
      parts.push(
        buildLocalHeader(entry.name, 0, 0, flags),
        entry.data,
        buildDataDescriptor(
          0,
          entry.data.byteLength,
          entry.data.byteLength,
          entry.dataDescriptorWithSignature ?? false,
        ),
      )
    } else {
      parts.push(
        buildLocalHeader(entry.name, entry.data.byteLength, entry.data.byteLength, flags),
        entry.data,
      )
    }
  }

  parts.push(buildEocd(entries.length))
  return concat(parts)
}

function buildLocalHeader(
  name: string,
  compressedSize: number,
  uncompressedSize: number,
  flags: number,
): Uint8Array {
  const nameBytes = new TextEncoder().encode(name)
  const header = new Uint8Array(30 + nameBytes.length)
  header[0] = 0x50
  header[1] = 0x4b
  header[2] = 0x03
  header[3] = 0x04 // signature PK\x03\x04
  header[4] = 0x14
  header[5] = 0x00 // version needed to extract
  header[6] = flags & 0xff
  header[7] = (flags >> 8) & 0xff // general purpose bit flag
  header[8] = 0x00
  header[9] = 0x00 // compression method: none (stored)
  // mod time/date (0), CRC-32 (0)
  writeUint32LE(header, 18, compressedSize)
  writeUint32LE(header, 22, uncompressedSize)
  header[26] = nameBytes.length & 0xff
  header[27] = (nameBytes.length >> 8) & 0xff // file name length
  header[28] = 0x00
  header[29] = 0x00 // extra field length
  header.set(nameBytes, 30)
  return header
}

function buildDataDescriptor(
  crc: number,
  compressedSize: number,
  uncompressedSize: number,
  withSignature: boolean,
): Uint8Array {
  const len = withSignature ? 16 : 12
  const dd = new Uint8Array(len)
  let off = 0
  if (withSignature) {
    dd[0] = 0x50
    dd[1] = 0x4b
    dd[2] = 0x07
    dd[3] = 0x08 // data descriptor signature PK\x07\x08
    off = 4
  }
  writeUint32LE(dd, off, crc)
  writeUint32LE(dd, off + 4, compressedSize)
  writeUint32LE(dd, off + 8, uncompressedSize)
  return dd
}

function buildEocd(entriesCount: number): Uint8Array {
  const eocd = new Uint8Array(22)
  eocd[0] = 0x50
  eocd[1] = 0x4b
  eocd[2] = 0x05
  eocd[3] = 0x06 // signature PK\x05\x06
  // disk number, disk with central directory (0)
  writeUint16LE(eocd, 8, entriesCount) // entries on this disk
  writeUint16LE(eocd, 10, entriesCount) // total entries
  // central directory size (0), offset (0), comment length (0)
  return eocd
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.byteLength
  }
  return out
}

function xlsxParts(): Array<{ name: string; data: Uint8Array }> {
  const empty = new Uint8Array(0)
  return [
    { name: '[Content_Types].xml', data: empty },
    { name: 'xl/_rels/workbook.xml.rels', data: empty },
    { name: 'xl/workbook.xml', data: empty },
  ]
}

describe('B1.3 file format detection', () => {
  describe('plain text → CSV', () => {
    test('UTF-8 text with comma delimiter is detected as CSV', () => {
      const result = detectFormat(new TextEncoder().encode('id,name\n1,Ada\n'), null, null)
      expect(result.format).toBe('csv')
      expect(result.reason).toContain('text')
    })

    test('semicolon text is detected as CSV', () => {
      const result = detectFormat(new TextEncoder().encode('id;name\n1;Ada\n'), null, null)
      expect(result.format).toBe('csv')
    })

    test('extension/MIME hints do not override content: .xlsx name with text content → CSV', () => {
      const result = detectFormat(
        new TextEncoder().encode('a,b\n1,2\n'),
        '.xlsx',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      expect(result.format).toBe('csv')
      expect(result.reason).toContain('text')
    })

    test('text with UTF-8 replacement characters is still CSV', () => {
      const result = detectFormat(new Uint8Array([0x41, 0xef, 0xbf, 0xbd, 0x42]), null, null)
      expect(result.format).toBe('csv')
    })
  })

  describe('ZIP package → XLSX or zip-other', () => {
    test('structurally valid ZIP with XLSX required parts → xlsx', () => {
      const zip = buildZip(
        xlsxParts().map((p) => ({ name: p.name, data: p.data })),
      )
      const result = detectFormat(zip, null, null)
      expect(result.format).toBe('xlsx')
      expect(result.reason).toContain('xl/workbook.xml')
    })

    test('ZIP with XLSX parts and .csv extension → xlsx (content wins)', () => {
      const zip = buildZip(
        xlsxParts().map((p) => ({ name: p.name, data: p.data })),
      )
      const result = detectFormat(zip, '.csv', 'text/csv')
      expect(result.format).toBe('xlsx')
    })

    test('ZIP with DOCX part → zip-other, not xlsx', () => {
      const zip = buildZip([
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'word/document.xml', data: new Uint8Array(0) },
      ])
      const result = detectFormat(
        zip,
        '.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      )
      expect(result.format).toBe('zip-other')
      expect(result.reason).toContain('DOCX')
    })

    test('ZIP with PPTX part → zip-other, not xlsx', () => {
      const zip = buildZip([
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'ppt/presentation.xml', data: new Uint8Array(0) },
      ])
      const result = detectFormat(
        zip,
        '.pptx',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      )
      expect(result.format).toBe('zip-other')
      expect(result.reason).toContain('PPTX')
    })

    test('Ordinary ZIP with no Office parts → zip-other', () => {
      const zip = buildZip([
        { name: 'readme.txt', data: new TextEncoder().encode('hello') },
        { name: 'image.png', data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) },
      ])
      const result = detectFormat(zip, '.zip', 'application/zip')
      expect(result.format).toBe('zip-other')
    })
  })

  describe('Encrypted ZIP (bit 0 of general purpose flag)', () => {
    test('ZIP entry with encryption bit set → encrypted (refused)', () => {
      const zip = buildZip([
        { name: 'xl/workbook.xml', data: new Uint8Array(0), encrypted: true },
      ])
      const result = detectFormat(zip, '.xlsx', null)
      expect(result.format).toBe('encrypted')
      expect(result.reason).toContain('encrypted')
    })

    test('Data descriptor bit (0x08) alone is NOT treated as encryption', () => {
      const zip = buildZip([
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'xl/_rels/workbook.xml.rels', data: new Uint8Array(0) },
        {
          name: 'xl/workbook.xml',
          data: new Uint8Array(0),
          encrypted: false,
          dataDescriptor: true,
          dataDescriptorWithSignature: false,
        },
      ])
      const result = detectFormat(zip, '.xlsx', null)
      expect(result.format).toBe('xlsx')
    })
  })

  describe('Data descriptor handling (bit 3 of general purpose flag)', () => {
    test('ZIP with data descriptor and signature → xlsx', () => {
      const zip = buildZip([
        {
          name: 'xl/workbook.xml',
          data: new Uint8Array([1, 2, 3]),
          encrypted: false,
          dataDescriptor: true,
          dataDescriptorWithSignature: true,
        },
        {
          name: '[Content_Types].xml',
          data: new Uint8Array(0),
        },
        {
          name: 'xl/_rels/workbook.xml.rels',
          data: new Uint8Array(0),
        },
      ])
      const result = detectFormat(zip, null, null)
      expect(result.format).toBe('xlsx')
    })

    test('ZIP with data descriptor without signature → xlsx', () => {
      const zip = buildZip([
        {
          name: 'xl/workbook.xml',
          data: new Uint8Array([1, 2, 3]),
          encrypted: false,
          dataDescriptor: true,
          dataDescriptorWithSignature: false,
        },
        {
          name: '[Content_Types].xml',
          data: new Uint8Array(0),
        },
        {
          name: 'xl/_rels/workbook.xml.rels',
          data: new Uint8Array(0),
        },
      ])
      const result = detectFormat(zip, null, null)
      expect(result.format).toBe('xlsx')
    })
  })

  describe('ZIP64 rejection', () => {
    test('ZIP64 end-of-central-directory locator → unsupported (rejected)', () => {
      const empty = new Uint8Array(0)
      const zip = buildZip([
        { name: 'xl/workbook.xml', data: empty },
        { name: '[Content_Types].xml', data: empty },
        { name: 'xl/_rels/workbook.xml.rels', data: empty },
      ])
      // Append a ZIP64 EOCD locator signature at the end to simulate ZIP64.
      const zip64Locator = new Uint8Array([0x50, 0x4b, 0x06, 0x07])
      const combined = concat([zip, zip64Locator])
      const result = detectFormat(combined, null, null)
      expect(result.format).toBe('unsupported')
      expect(result.reason).toContain('ZIP64')
    })
  })

  describe('Corrupt and truncated ZIP', () => {
    test('ZIP local header with no complete entries → corrupt', () => {
      const header = buildLocalHeader('partial.xml', 0, 0, 0)
      const truncated = header.subarray(0, 4) // only the signature
      const result = detectFormat(truncated, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Truncated file name in local header → corrupt', () => {
      const header = buildLocalHeader('a-very-long-name.xml', 0, 0, 0)
      const truncated = header.subarray(0, 30 + 2) // header + 2 of 26 name bytes
      const result = detectFormat(truncated, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Compressed data extending beyond end of file → corrupt', () => {
      // local header claims 100 bytes of data but file ends sooner
      const header = buildLocalHeader('data.xml', 100, 100, 0)
      const nameBytes = new TextEncoder().encode('data.xml')
      const result = detectFormat(concat([header, nameBytes]), null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Missing end of central directory → corrupt', () => {
      const zip = buildZip([
        { name: 'xl/workbook.xml', data: new Uint8Array(0) },
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'xl/_rels/workbook.xml.rels', data: new Uint8Array(0) },
      ])
      // Strip the EOCD (last 22 bytes) to create a ZIP without EOCD.
      const noEocd = zip.subarray(0, zip.byteLength - 22)
      const result = detectFormat(noEocd, null, null)
      expect(result.format).toBe('corrupt')
    })
  })

  describe('Edge cases', () => {
    test('Empty input → empty', () => {
      const result = detectFormat(new Uint8Array(0), null, null)
      expect(result.format).toBe('empty')
    })

    test('Binary content (NUL byte) → unknown', () => {
      const result = detectFormat(new Uint8Array([0x00, 0x01, 0x02]), null, null)
      expect(result.format).toBe('unknown')
    })

    test('Extension/MIME hints are recorded but never sole basis', () => {
      const result = detectFormat(
        new TextEncoder().encode('a,b\n1,2\n'),
        '.xlsx',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      expect(result.format).toBe('csv')
      expect(result.hints.extension).toBe('.xlsx')
      expect(result.hints.mimeType).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
    })
  })
})
