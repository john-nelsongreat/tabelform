import { describe, expect, test } from 'vitest'
import { detectFormat } from '../../../src/core/import/detect-format'

function zipLocalHeader(name: string, encrypted = false): Uint8Array {
  const nameBytes = new TextEncoder().encode(name)
  const flags = encrypted ? 0x08 : 0x00
  const header = new Uint8Array(30 + nameBytes.length)
  // Signature PK\x03\x04
  header[0] = 0x50
  header[1] = 0x4b
  header[2] = 0x03
  header[3] = 0x04
  // Version needed to extract
  header[4] = 0x14
  header[5] = 0x00
  // General purpose bit flag
  header[6] = flags
  header[7] = 0x00
  // Compression method (none)
  header[8] = 0x00
  header[9] = 0x00
  // Last mod time/date (dummy)
  header[10] = 0x00
  header[11] = 0x00
  header[12] = 0x00
  header[13] = 0x00
  // CRC-32 (dummy)
  header[14] = 0x00
  header[15] = 0x00
  header[16] = 0x00
  header[17] = 0x00
  // Compressed size (dummy 0)
  header[18] = 0x00
  header[19] = 0x00
  header[20] = 0x00
  header[21] = 0x00
  // Uncompressed size (dummy 0)
  header[22] = 0x00
  header[23] = 0x00
  header[24] = 0x00
  header[25] = 0x00
  // File name length
  header[26] = nameBytes.length & 0xff
  header[27] = (nameBytes.length >> 8) & 0xff
  // Extra field length (0)
  header[28] = 0x00
  header[29] = 0x00
  header.set(nameBytes, 30)
  return header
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
      const result = detectFormat(new TextEncoder().encode('a,b\n1,2\n'), '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      expect(result.format).toBe('csv')
      expect(result.reason).toContain('text')
    })

    test('text with UTF-8 replacement characters is still CSV', () => {
      const result = detectFormat(new Uint8Array([0x41, 0xef, 0xbf, 0xbd, 0x42]), null, null)
      expect(result.format).toBe('csv')
    })
  })

  describe('ZIP package → XLSX or zip-other', () => {
    test('ZIP with XLSX required parts → xlsx', () => {
      const parts = [
        zipLocalHeader('[Content_Types].xml'),
        zipLocalHeader('xl/_rels/workbook.xml.rels'),
        zipLocalHeader('xl/workbook.xml'),
      ]
      const all = new Uint8Array(parts.reduce((acc, p) => acc + p.length, 0))
      let offset = 0
      for (const p of parts) {
        all.set(p, offset)
        offset += p.length
      }
      const result = detectFormat(all, null, null)
      expect(result.format).toBe('xlsx')
      expect(result.reason).toContain('xl/workbook.xml')
    })

    test('ZIP with XLSX parts and .csv extension → xlsx (content wins)', () => {
      const parts = [zipLocalHeader('[Content_Types].xml'), zipLocalHeader('xl/_rels/workbook.xml.rels'), zipLocalHeader('xl/workbook.xml')]
      const all = new Uint8Array(parts.reduce((acc, p) => acc + p.length, 0))
      let offset = 0
      for (const p of parts) {
        all.set(p, offset)
        offset += p.length
      }
      const result = detectFormat(all, '.csv', 'text/csv')
      expect(result.format).toBe('xlsx')
    })

    test('ZIP with DOCX part → zip-other, not xlsx', () => {
      const parts = [zipLocalHeader('[Content_Types].xml'), zipLocalHeader('word/document.xml')]
      const all = new Uint8Array(parts.reduce((acc, p) => acc + p.length, 0))
      let offset = 0
      for (const p of parts) {
        all.set(p, offset)
        offset += p.length
      }
      const result = detectFormat(all, '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      expect(result.format).toBe('zip-other')
      expect(result.reason).toContain('DOCX')
    })

    test('ZIP with PPTX part → zip-other, not xlsx', () => {
      const parts = [zipLocalHeader('[Content_Types].xml'), zipLocalHeader('ppt/presentation.xml')]
      const all = new Uint8Array(parts.reduce((acc, p) => acc + p.length, 0))
      let offset = 0
      for (const p of parts) {
        all.set(p, offset)
        offset += p.length
      }
      const result = detectFormat(all, '.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
      expect(result.format).toBe('zip-other')
      expect(result.reason).toContain('PPTX')
    })

    test('Ordinary ZIP with no Office parts → zip-other', () => {
      const parts = [zipLocalHeader('readme.txt'), zipLocalHeader('image.png')]
      const all = new Uint8Array(parts.reduce((acc, p) => acc + p.length, 0))
      let offset = 0
      for (const p of parts) {
        all.set(p, offset)
        offset += p.length
      }
      const result = detectFormat(all, '.zip', 'application/zip')
      expect(result.format).toBe('zip-other')
    })
  })

  describe('Encrypted and corrupt ZIP', () => {
    test('Encrypted ZIP entry → encrypted (refused)', () => {
      const parts = [zipLocalHeader('xl/workbook.xml', true)]
      const all = new Uint8Array(parts.reduce((acc, p) => acc + p.length, 0))
      let offset = 0
      for (const p of parts) {
        all.set(p, offset)
        offset += p.length
      }
      const result = detectFormat(all, '.xlsx', null)
      expect(result.format).toBe('encrypted')
    })

    test('ZIP local header with no complete entries → corrupt', () => {
      const header = zipLocalHeader('partial.xml')
      // Truncate: only the signature, no complete header
      const truncated = header.subarray(0, 4)
      const result = detectFormat(truncated, null, null)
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
      expect(result.hints.mimeType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    })
  })
})
