import { describe, expect, test } from 'vitest'
import { detectFormat } from '../../../src/core/import/detect-format'
import { validateXlsxFile, MAX_XLSX_ARCHIVE_ENTRIES } from '../../../src/core/excel/validate'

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
 * Build a complete, structurally valid ZIP archive with local file headers,
 * compressed (stored) entry data, central directory file headers, and an
 * end-of-central-directory record. Contents are not inflated — purely structural.
 *
 * @param entries - array of { name, data, encrypted, dataDescriptor }
 * @returns complete ZIP bytes
 */
function buildZip(
  entries: Array<{
    name: string
    data: Uint8Array
    encrypted?: boolean
    strongEncryption?: boolean
    dataDescriptor?: boolean
    dataDescriptorSignature?: boolean
  }>,
  reverseCentralDirectory = false,
): Uint8Array {
  const parts: Uint8Array[] = []
  const cdEntries: Array<{
    name: string
    data: Uint8Array
    localHeaderOffset: number
    compressedSize: number
    uncompressedSize: number
    flags: number
  }> = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name)
    const flags =
      (entry.encrypted ? 0x0001 : 0) |
      (entry.strongEncryption ? 0x0040 : 0) |
      (entry.dataDescriptor ? 0x0008 : 0)

    // Data-descriptor entries use zero placeholders in the local header.
    const localSize = entry.dataDescriptor ? 0 : entry.data.byteLength
    parts.push(buildLocalFileHeader(nameBytes.length, localSize, flags))
    parts.push(nameBytes)
    parts.push(entry.data)
    if (entry.dataDescriptor) {
      parts.push(buildDataDescriptor(entry.data.byteLength, entry.dataDescriptorSignature !== false))
    }

    // The central directory carries authoritative sizes for descriptor entries.

    cdEntries.push({
      name: entry.name,
      data: entry.data,
      localHeaderOffset: offset,
      compressedSize: entry.data.byteLength,
      uncompressedSize: entry.data.byteLength,
      flags,
    })

    offset +=
      LOCAL_FILE_HEADER_FIXED_SIZE +
      nameBytes.length +
      entry.data.byteLength +
      (entry.dataDescriptor ? (entry.dataDescriptorSignature === false ? 12 : 16) : 0)
  }

  // Central directory. ZIP permits directory order to differ from local-record order.
  const cdStart = offset
  const orderedCdEntries = reverseCentralDirectory ? [...cdEntries].reverse() : cdEntries
  for (const cdEntry of orderedCdEntries) {
    const nameBytes = new TextEncoder().encode(cdEntry.name)
    parts.push(
      buildCentralDirectoryFileHeader(
        nameBytes.length,
        cdEntry.flags,
        cdEntry.compressedSize,
        cdEntry.uncompressedSize,
        cdEntry.localHeaderOffset,
      ),
    )
    parts.push(nameBytes)
    offset +=
      CENTRAL_DIRECTORY_HEADER_FIXED_SIZE +
      nameBytes.length
  }
  const cdEnd = offset
  const cdSize = cdEnd - cdStart

  // End of central directory.
  parts.push(buildEndOfCentralDirectory(cdEntries.length, cdSize, cdStart))

  return concat(parts)
}

const LOCAL_FILE_HEADER_FIXED_SIZE = 30
const CENTRAL_DIRECTORY_HEADER_FIXED_SIZE = 46
const END_OF_CENTRAL_DIRECTORY_FIXED_SIZE = 22

function buildLocalFileHeader(
  filenameLength: number,
  compressedSize: number,
  flags: number,
): Uint8Array {
  // Fixed header only; filename is pushed separately by the caller.
  const header = new Uint8Array(LOCAL_FILE_HEADER_FIXED_SIZE)
  header[0] = 0x50
  header[1] = 0x4b
  header[2] = 0x03
  header[3] = 0x04 // signature
  header[4] = 0x14
  header[5] = 0x00 // version needed
  header[6] = flags & 0xff
  header[7] = (flags >> 8) & 0xff
  header[8] = 0x00
  header[9] = 0x00 // compression method: stored
  // mod time/date, CRC-32 (0)
  writeUint32LE(header, 18, compressedSize)
  writeUint32LE(header, 22, compressedSize) // uncompressed == compressed (stored)
  header[26] = filenameLength & 0xff
  header[27] = (filenameLength >> 8) & 0xff
  header[28] = 0x00
  header[29] = 0x00 // extra field length
  return header
}

function buildCentralDirectoryFileHeader(
  filenameLength: number,
  flags: number,
  compressedSize: number,
  uncompressedSize: number,
  localHeaderOffset: number,
): Uint8Array {
  // Fixed header only; filename is pushed separately by the caller.
  const header = new Uint8Array(CENTRAL_DIRECTORY_HEADER_FIXED_SIZE)
  header[0] = 0x50
  header[1] = 0x4b
  header[2] = 0x01
  header[3] = 0x02 // signature
  header[4] = 0x1e
  header[5] = 0x00 // version made by
  header[6] = 0x14
  header[7] = 0x00 // version needed
  header[8] = flags & 0xff
  header[9] = (flags >> 8) & 0xff
  header[10] = 0x00
  header[11] = 0x00 // compression method
  // mod time/date (0), CRC-32 (0)
  writeUint32LE(header, 20, compressedSize)
  writeUint32LE(header, 24, uncompressedSize)
  header[28] = filenameLength & 0xff
  header[29] = (filenameLength >> 8) & 0xff
  header[30] = 0x00
  header[31] = 0x00 // extra field length
  header[32] = 0x00
  header[33] = 0x00 // comment length
  header[34] = 0x00
  header[35] = 0x00 // disk start
  header[36] = 0x00
  header[37] = 0x00 // internal attributes
  writeUint32LE(header, 38, 0) // external attributes
  writeUint32LE(header, 42, localHeaderOffset) // relative offset of local header
  return header
}

function buildEndOfCentralDirectory(
  entriesCount: number,
  cdSize: number,
  cdOffset: number,
): Uint8Array {
  const eocd = new Uint8Array(END_OF_CENTRAL_DIRECTORY_FIXED_SIZE)
  eocd[0] = 0x50
  eocd[1] = 0x4b
  eocd[2] = 0x05
  eocd[3] = 0x06 // signature
  writeUint16LE(eocd, 8, entriesCount) // entries on this disk
  writeUint16LE(eocd, 10, entriesCount) // total entries
  writeUint32LE(eocd, 12, cdSize) // central directory size
  writeUint32LE(eocd, 16, cdOffset) // central directory offset
  writeUint16LE(eocd, 20, 0) // comment length
  return eocd
}


function buildDataDescriptor(size: number, withSignature: boolean): Uint8Array {
  const descriptor = new Uint8Array(withSignature ? 16 : 12)
  const base = withSignature ? 4 : 0
  if (withSignature) writeUint32LE(descriptor, 0, 0x08074b50)
  writeUint32LE(descriptor, base, 0) // CRC-32 fixture value
  writeUint32LE(descriptor, base + 4, size)
  writeUint32LE(descriptor, base + 8, size)
  return descriptor
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset]! |
    (bytes[offset + 1]! << 8) |
    (bytes[offset + 2]! << 16) |
    (bytes[offset + 3]! << 24)
  ) >>> 0
}

function findSignature(bytes: Uint8Array, signature: number): number {
  for (let i = 0; i <= bytes.length - 4; i += 1) {
    if (
      bytes[i] === (signature & 0xff) &&
      bytes[i + 1] === ((signature >>> 8) & 0xff) &&
      bytes[i + 2] === ((signature >>> 16) & 0xff) &&
      bytes[i + 3] === ((signature >>> 24) & 0xff)
    ) return i
  }
  throw new Error('Signature not found: ' + signature.toString(16))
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
        { name: 'xl/workbook.xml', data: new Uint8Array(0), dataDescriptor: true },
      ])
      const result = detectFormat(zip, '.xlsx', null)
      expect(result.format).toBe('xlsx')
    })

    test('Encrypted and data-descriptor flags together → encrypted', () => {
      const zip = buildZip([
        { name: 'xl/workbook.xml', data: new Uint8Array(0), encrypted: true, dataDescriptor: true },
      ])
      const result = detectFormat(zip, '.xlsx', null)
      expect(result.format).toBe('encrypted')
    })
  })

  describe('Structural validation', () => {
    test('ZIP with false XLSX local header but invalid central directory → corrupt', () => {
      // Build a ZIP where local headers claim XLSX parts but the central directory
      // is missing entirely (EOCD points to zero size/offset).
      const parts: Uint8Array[] = []
      const nameBytes = new TextEncoder().encode('xl/workbook.xml')
      parts.push(buildLocalFileHeader(nameBytes.length, 0, 0))
      parts.push(nameBytes)
      // No central directory at all — EOCD claims zero entries.
      parts.push(buildEndOfCentralDirectory(0, 0, parts.reduce((a, b) => a + b.byteLength, 0)))
      const zip = concat(parts)
      const result = detectFormat(zip, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Wrong EOCD total entries → corrupt', () => {
      const zip = buildZip([
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'xl/_rels/workbook.xml.rels', data: new Uint8Array(0) },
        { name: 'xl/workbook.xml', data: new Uint8Array(0) },
      ])
      // Tamper: change total entries in EOCD to 5 (actual is 3).
      const tampered = new Uint8Array(zip)
      writeUint16LE(tampered, tampered.length - 14, 5) // total entries field at offset 10 of EOCD
      const result = detectFormat(tampered, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Missing central-directory records → corrupt', () => {
      // Build a ZIP where local headers exist but central directory is empty
      // (EOCD claims 0 entries while local headers exist).
      const parts: Uint8Array[] = []
      const nameBytes = new TextEncoder().encode('xl/workbook.xml')
      parts.push(buildLocalFileHeader(nameBytes.length, 0, 0))
      parts.push(nameBytes)
      const cdStart = parts.reduce((a, b) => a + b.byteLength, 0)
      parts.push(buildEndOfCentralDirectory(0, 0, cdStart))
      const zip = concat(parts)
      const result = detectFormat(zip, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Local/central filename mismatch → corrupt', () => {
      // Build a ZIP, then corrupt the central directory filename.
      const zip = buildZip([
        { name: 'xl/workbook.xml', data: new Uint8Array(0) },
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'xl/_rels/workbook.xml.rels', data: new Uint8Array(0) },
      ])
      // Find the central directory and corrupt one filename.
      const tampered = new Uint8Array(zip)
      for (let i = 0; i < tampered.length - 4; i += 1) {
        if (
          tampered[i] === 0x50 &&
          tampered[i + 1] === 0x4b &&
          tampered[i + 2] === 0x01 &&
          tampered[i + 3] === 0x02
        ) {
          // CD entry found. Filename starts at i + 46.
          const fnameStart = i + 46
          // Change 'w' (0x77) in 'workbook' to 'x' (0x78)
          const wIdx = fnameStart + 'xl/'.length
          if (tampered[wIdx] === 0x77) {
            tampered[wIdx] = 0x78
            break
          }
        }
      }
      const result = detectFormat(tampered, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Truncated central-directory entry → corrupt', () => {
      const zip = buildZip([
        { name: 'xl/workbook.xml', data: new Uint8Array(0) },
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'xl/_rels/workbook.xml.rels', data: new Uint8Array(0) },
      ])
      // Truncate in the middle of the central directory.
      const truncated = zip.subarray(0, zip.byteLength - 10)
      const result = detectFormat(truncated, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Signatures embedded inside compressed data do not confuse detection', () => {
      // A valid XLSX ZIP where one file's data contains PK signatures.
      const dataWithSig = new Uint8Array([
        0x50, 0x4b, 0x03, 0x04, // fake local header sig inside data
        0x00, 0x00, 0x00, 0x00,
      ])
      const zip = buildZip([
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'xl/_rels/workbook.xml.rels', data: new Uint8Array(0) },
        { name: 'xl/workbook.xml', data: dataWithSig },
      ])
      const result = detectFormat(zip, null, null)
      expect(result.format).toBe('xlsx')
    })
  })


  describe('central/local structural reconciliation', () => {
    test('central directory local-header offset must identify the matching local header', () => {
      const zip = buildZip(xlsxParts())
      const tampered = new Uint8Array(zip)
      const cd = findSignature(tampered, 0x02014b50)
      writeUint32LE(tampered, cd + 42, 1)
      expect(detectFormat(tampered).format).toBe('corrupt')
    })

    test('central/local compression methods must agree', () => {
      const zip = buildZip(xlsxParts())
      const tampered = new Uint8Array(zip)
      const local = findSignature(tampered, 0x04034b50)
      writeUint16LE(tampered, local + 8, 8)
      expect(detectFormat(tampered).format).toBe('corrupt')
    })

    test('central/local CRC and sizes must agree when no descriptor is present', () => {
      const zip = buildZip(xlsxParts())
      const tampered = new Uint8Array(zip)
      const cd = findSignature(tampered, 0x02014b50)
      writeUint32LE(tampered, cd + 16, 1)
      expect(detectFormat(tampered).format).toBe('corrupt')
    })

    test('truncated local extra fields are rejected', () => {
      const zip = buildZip(xlsxParts())
      const tampered = new Uint8Array(zip)
      const local = findSignature(tampered, 0x04034b50)
      writeUint16LE(tampered, local + 28, 4)
      expect(detectFormat(tampered).format).toBe('corrupt')
    })

    test('central directory ordering may differ from local-record ordering', () => {
      const result = detectFormat(buildZip(xlsxParts(), true))
      expect(result.format).toBe('xlsx')
    })

    test('strong-encryption flag is refused even without the ordinary encryption bit', () => {
      const result = detectFormat(buildZip([
        { name: 'xl/workbook.xml', data: new Uint8Array(0), strongEncryption: true },
      ]))
      expect(result.format).toBe('encrypted')
    })
  })

  describe('data descriptor validation', () => {
    test('valid descriptor with signature is accepted', () => {
      const result = detectFormat(buildZip([
        ...xlsxParts(),
        { name: 'xl/worksheets/sheet1.xml', data: new Uint8Array([1, 2, 3]), dataDescriptor: true },
      ]))
      expect(result.format).toBe('xlsx')
    })

    test('valid descriptor without signature is accepted', () => {
      const result = detectFormat(buildZip([
        ...xlsxParts(),
        { name: 'xl/worksheets/sheet1.xml', data: new Uint8Array([1, 2, 3]), dataDescriptor: true, dataDescriptorSignature: false },
      ]))
      expect(result.format).toBe('xlsx')
    })

    test('descriptor values must match central-directory CRC and sizes', () => {
      const zip = buildZip([
        ...xlsxParts(),
        { name: 'xl/worksheets/sheet1.xml', data: new Uint8Array([1, 2, 3]), dataDescriptor: true },
      ])
      const tampered = new Uint8Array(zip)
      const descriptor = findSignature(tampered, 0x08074b50)
      writeUint32LE(tampered, descriptor + 4, 99)
      expect(detectFormat(tampered).format).toBe('corrupt')
    })
  })

  describe('ZIP64 structures', () => {
    test('ZIP64 EOCD record and locator are recognized as unsupported', () => {
      const ordinary = buildZip(xlsxParts())
      const classicEocdOffset = ordinary.length - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE
      const zip64Eocd = new Uint8Array(56)
      writeUint32LE(zip64Eocd, 0, 0x06064b50)
      writeUint32LE(zip64Eocd, 4, 44)
      writeUint16LE(zip64Eocd, 12, 45)
      writeUint16LE(zip64Eocd, 14, 45)
      const locator = new Uint8Array(20)
      writeUint32LE(locator, 0, 0x07064b50)
      writeUint32LE(locator, 4, 0)
      writeUint32LE(locator, 8, classicEocdOffset)
      writeUint32LE(locator, 12, 0)
      writeUint32LE(locator, 16, 1)
      const classicEocd = ordinary.slice(classicEocdOffset)
      const zip = concat([
        ordinary.slice(0, classicEocdOffset),
        zip64Eocd,
        locator,
        classicEocd,
      ])
      expect(detectFormat(zip).format).toBe('unsupported')
    })

    test('ZIP64 sentinel values in classic EOCD are unsupported', () => {
      const zip = new Uint8Array(buildZip(xlsxParts()))
      const eocd = zip.length - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE
      writeUint16LE(zip, eocd + 10, 0xffff)
      expect(detectFormat(zip).format).toBe('unsupported')
    })

    test('ZIP64 locator must point to a well-formed ZIP64 EOCD record', () => {
      const ordinary = buildZip(xlsxParts())
      const classicEocdOffset = ordinary.length - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE
      const zip64Eocd = new Uint8Array(56)
      writeUint32LE(zip64Eocd, 0, 0x06064b50)
      writeUint32LE(zip64Eocd, 4, 44)
      writeUint16LE(zip64Eocd, 12, 45)
      writeUint16LE(zip64Eocd, 14, 45)
      const locator = new Uint8Array(20)
      writeUint32LE(locator, 0, 0x07064b50)
      writeUint32LE(locator, 8, classicEocdOffset)
      writeUint32LE(locator, 16, 1)
      const zip = concat([
        ordinary.slice(0, classicEocdOffset),
        zip64Eocd,
        locator,
        ordinary.slice(classicEocdOffset),
      ])
      const locatorOffset = findSignature(zip, 0x07064b50)
      writeUint32LE(zip, locatorOffset + 8, 1)
      expect(detectFormat(zip).format).toBe('corrupt')
    })
  })

  describe('ZIP64 and descriptor edge cases', () => {

    test('ZIP64 extra field in central directory is unsupported', () => {
      const ordinary = buildZip([{ name: 'ordinary.txt', data: new Uint8Array(0) }])
      const cd = findSignature(ordinary, 0x02014b50)
      const filenameLength = ordinary[cd + 28]! | (ordinary[cd + 29]! << 8)
      const extraStart = cd + CENTRAL_DIRECTORY_HEADER_FIXED_SIZE + filenameLength
      const expanded = new Uint8Array(ordinary.length + 4)
      expanded.set(ordinary.slice(0, extraStart), 0)
      writeUint16LE(expanded, extraStart, 0x0001)
      writeUint16LE(expanded, extraStart + 2, 0)
      expanded.set(ordinary.slice(extraStart), extraStart + 4)
      writeUint16LE(expanded, cd + 30, 4)
      const eocd = expanded.length - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE
      const oldEocd = ordinary.length - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE
      writeUint32LE(expanded, eocd + 12, readUint32LE(ordinary, oldEocd + 12) + 4)
      expect(detectFormat(expanded).format).toBe('unsupported')
    })

    test('truncated data descriptor is rejected', () => {
      const ordinary = buildZip([
        ...xlsxParts(),
        { name: 'xl/worksheets/sheet1.xml', data: new Uint8Array([1, 2, 3]), dataDescriptor: true },
      ])
      const descriptor = findSignature(ordinary, 0x08074b50)
      const truncated = concat([ordinary.slice(0, descriptor), ordinary.slice(descriptor + 16)])
      const newEocd = truncated.length - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE
      const oldEocd = ordinary.length - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE
      writeUint32LE(
        truncated,
        newEocd + 16,
        readUint32LE(ordinary, oldEocd + 16) - 16,
      )
      expect(detectFormat(truncated).format).toBe('corrupt')
    })

    test('multi-disk EOCD is rejected', () => {
      const ordinary = new Uint8Array(buildZip(xlsxParts()))
      const eocd = ordinary.length - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE
      writeUint16LE(ordinary, eocd + 4, 1)
      expect(detectFormat(ordinary).format).toBe('corrupt')
    })

  })

  describe('ZIP64 rejection', () => {
    test('ZIP64 version needed → unsupported (rejected)', () => {
      // Build a valid ZIP then tamper the version-needed in a local header
      // to indicate ZIP64 (45 = 0x2D).
      const zip = buildZip([
        { name: 'xl/workbook.xml', data: new Uint8Array(0) },
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'xl/_rels/workbook.xml.rels', data: new Uint8Array(0) },
      ])
      const tampered = new Uint8Array(zip)
      // Find first local header signature and change version needed at offset+4.
      for (let i = 0; i < tampered.length - 4; i += 1) {
        if (
          tampered[i] === 0x50 &&
          tampered[i + 1] === 0x4b &&
          tampered[i + 2] === 0x03 &&
          tampered[i + 3] === 0x04
        ) {
          tampered[i + 4] = 0x2d // version needed low byte = 45 (ZIP64)
          tampered[i + 5] = 0x00
          break
        }
      }
      const result = detectFormat(tampered, null, null)
      expect(result.format).toBe('unsupported')
      expect(result.reason).toContain('ZIP64')
    })
  })

  describe('Corrupt and truncated ZIP', () => {
    test('ZIP local header with no complete entries → corrupt', () => {
      const header = buildLocalFileHeader(12, 0, 0)
      const truncated = header.subarray(0, 4) // only the signature
      const result = detectFormat(truncated, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Truncated file name in local header → corrupt', () => {
      const header = buildLocalFileHeader(26, 0, 0)
      const truncated = header.subarray(0, LOCAL_FILE_HEADER_FIXED_SIZE + 2) // header + 2 of 26 name bytes
      const result = detectFormat(truncated, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('Compressed data extending beyond end of file → corrupt', () => {
      // local header claims 100 bytes of data but file ends sooner
      const header = buildLocalFileHeader(9, 100, 0)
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
      const noEocd = zip.subarray(0, zip.byteLength - END_OF_CENTRAL_DIRECTORY_FIXED_SIZE)
      const result = detectFormat(noEocd, null, null)
      expect(result.format).toBe('corrupt')
    })

    test('EOCD with wrong central directory offset → corrupt', () => {
      const zip = buildZip([
        { name: 'xl/workbook.xml', data: new Uint8Array(0) },
        { name: '[Content_Types].xml', data: new Uint8Array(0) },
        { name: 'xl/_rels/workbook.xml.rels', data: new Uint8Array(0) },
      ])
      const tampered = new Uint8Array(zip)
      // Tamper the CD offset field in EOCD (offset 16 of EOCD record).
      writeUint32LE(tampered, tampered.length - 6, 999999) // cd offset
      const result = detectFormat(tampered, null, null)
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


describe('B5.2 XLSX preflight validation', () => {
  function setDeclaredExpandedSize(zip: Uint8Array, name: string, size: number): Uint8Array {
    const output = new Uint8Array(zip)
    let localFound = false
    for (let i = 0; i <= output.length - 30; i += 1) {
      if (readUint32LE(output, i) !== 0x04034b50) continue
      const nameLength = output[i + 26]! | (output[i + 27]! << 8)
      const extraLength = output[i + 28]! | (output[i + 29]! << 8)
      const entryName = new TextDecoder().decode(output.slice(i + 30, i + 30 + nameLength))
      if (entryName === name) {
        writeUint32LE(output, i + 22, size)
        localFound = true
        break
      }
      i += 29 + nameLength + extraLength
    }
    let centralFound = false
    for (let i = 0; i <= output.length - 46; i += 1) {
      if (readUint32LE(output, i) !== 0x02014b50) continue
      const nameLength = output[i + 28]! | (output[i + 29]! << 8)
      const extraLength = output[i + 30]! | (output[i + 31]! << 8)
      const commentLength = output[i + 32]! | (output[i + 33]! << 8)
      const entryName = new TextDecoder().decode(output.slice(i + 46, i + 46 + nameLength))
      if (entryName === name) {
        writeUint32LE(output, i + 24, size)
        centralFound = true
        break
      }
      i += 45 + nameLength + extraLength + commentLength
    }
    if (!localFound || !centralFound) throw new Error('Could not find ZIP entry ' + name)
    return output
  }

  function validXlsx(extra: Array<{ name: string; data: Uint8Array }> = []): Uint8Array {
    return buildZip([
      { name: '[Content_Types].xml', data: new TextEncoder().encode('<Types/>') },
      { name: 'xl/_rels/workbook.xml.rels', data: new TextEncoder().encode('<Relationships/>') },
      { name: 'xl/workbook.xml', data: new TextEncoder().encode('<workbook/>') },
      ...extra,
    ])
  }

  test('accepts a structurally valid XLSX and treats its content as authoritative', () => {
    const result = validateXlsxFile({ fileName: 'report.xlsx', bytes: validXlsx() })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.archive.entries.length).toBe(3)
  })

  test('rejects a CSV file renamed to .xlsx instead of parsing it as CSV', () => {
    const result = validateXlsxFile({
      fileName: 'report.xlsx',
      bytes: new TextEncoder().encode('id,name\\n1,Ada\\n'),
    })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'not-xlsx' }] })
  })

  test('rejects legacy XLS and defers macro-enabled XLSM until macro fidelity is proven', () => {
    expect(validateXlsxFile({ fileName: 'old.xls', bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]) }))
      .toMatchObject({ ok: false, errors: [{ code: 'legacy-xls-unsupported' }] })
    expect(validateXlsxFile({ fileName: 'macro.xlsm', bytes: validXlsx() }))
      .toMatchObject({ ok: false, errors: [{ code: 'macro-enabled-not-yet-supported' }] })
  })

  test('rejects traversal-like internal package paths', () => {
    const result = validateXlsxFile({
      fileName: 'report.xlsx',
      bytes: validXlsx([{ name: '../outside.xml', data: new Uint8Array([1]) }]),
    })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'unsafe-package-path' }] })
  })

  test('rejects duplicate package part names', () => {
    const result = validateXlsxFile({
      fileName: 'report.xlsx',
      bytes: validXlsx([{ name: 'xl/workbook.xml', data: new TextEncoder().encode('<workbook/>') }]),
    })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'duplicate-package-part' }] })
  })

  test('rejects an archive declaring an oversized expanded entry before inflation', () => {
    const archive = setDeclaredExpandedSize(
      validXlsx([{ name: 'xl/media/oversized.bin', data: new Uint8Array([1]) }]),
      'xl/media/oversized.bin',
      51 * 1024 * 1024,
    )
    const result = validateXlsxFile({ fileName: 'report.xlsx', bytes: archive })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'entry-size-limit' }] })
  })

  test('rejects a valid ZIP structure declaring an excessive compression ratio', () => {
    const archive = setDeclaredExpandedSize(
      validXlsx([{ name: 'xl/media/ratio.bin', data: new Uint8Array([1]) }]),
      'xl/media/ratio.bin',
      201,
    )
    const result = validateXlsxFile({ fileName: 'report.xlsx', bytes: archive })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'compression-ratio-limit' }] })
  })

  test('rejects excessive archive entry counts', () => {
    const extras = Array.from({ length: MAX_XLSX_ARCHIVE_ENTRIES - 2 }, (_, index) => ({
      name: `customXml/item-${index}.xml`,
      data: new Uint8Array(0),
    }))
    const result = validateXlsxFile({ fileName: 'report.xlsx', bytes: validXlsx(extras) })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'too-many-entries' }] })
  })

  test('rejects empty and over-limit input without inspecting archive data', () => {
    expect(validateXlsxFile({ fileName: 'empty.xlsx', bytes: new Uint8Array() }))
      .toMatchObject({ ok: false, errors: [{ code: 'empty-file' }] })
    expect(validateXlsxFile({ fileName: 'large.xlsx', bytes: new Uint8Array(50 * 1024 * 1024 + 1) }))
      .toMatchObject({ ok: false, errors: [{ code: 'file-too-large' }] })
  })

  test('warns on a mislabeled XLSX without trusting its extension as format evidence', () => {
    const result = validateXlsxFile({ fileName: 'report.csv', bytes: validXlsx() })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.warnings).toHaveLength(1)
  })
})
