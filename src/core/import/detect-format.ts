/**
 * B1.3 — Pure file format detection.
 *
 * Content-based detection with extension/MIME as hints only. This module has no
 * React/UI dependencies, performs no network access, and never touches the file
 * system. It examines raw bytes only.
 *
 * Supported outcome: 'csv' (plain text) or 'xlsx' (Excel workbook package).
 * Other ZIP-based Office packages (DOCX, PPTX) and ordinary ZIP archives are
 * reported as 'zip-other' (not silently treated as XLSX). Encrypted ZIP entries
 * are reported as 'encrypted'. Corrupt/truncated ZIP structure is 'corrupt'.
 * Empty input is 'empty'. Anything else is 'unknown'.
 */

export type DetectedFormat =
  | 'csv'
  | 'xlsx'
  | 'zip-other'
  | 'encrypted'
  | 'corrupt'
  | 'empty'
  | 'unknown'

export interface DetectionResult {
  format: DetectedFormat
  /** Content-based primary signal; always set. */
  reason: string
  /** Extension/MIME hints; never the sole basis for a decision. */
  hints: {
    extension: string | null
    mimeType: string | null
  }
}

/** ZIP local file header signature. */
const ZIP_LOCAL_HEADER = 0x04034b50 // 'PK\x03\x04' little-endian
/** ZIP end of central directory signature. */
const ZIP_EOCD = 0x06054b50 // 'PK\x05\x06' little-endian
/** ZIP general purpose bit flag: bit 3 (0x08) = encrypted. */
const ZIP_FLAG_ENCRYPTED = 0x08

/** XLSX-specific part names that must be present for a workbook. */
const XLSX_REQUIRED_PARTS = [
  '[Content_Types].xml',
  'xl/_rels/workbook.xml.rels',
  'xl/workbook.xml',
]

/** DOCX-specific part name (Word). */
const DOCX_PART = 'word/document.xml'
/** PPTX-specific part name (PowerPoint). */
const PPTX_PART = 'ppt/presentation.xml'

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset]! |
    (bytes[offset + 1]! << 8) |
    (bytes[offset + 2]! << 16) |
    (bytes[offset + 3]! << 24)
  )
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8)
}

function findZipEntries(bytes: Uint8Array): { offset: number; compressedSize: number; encrypted: boolean; name: string }[] {
  const entries: { offset: number; compressedSize: number; encrypted: boolean; name: string }[] = []
  let offset = 0

  while (offset + 4 <= bytes.length) {
    const signature = readUint32LE(bytes, offset)
    if (signature !== ZIP_LOCAL_HEADER) break

    if (offset + 30 > bytes.length) break // truncated local header

    const flags = readUint16LE(bytes, offset + 6)
    const encrypted = (flags & ZIP_FLAG_ENCRYPTED) !== 0
    const compressedSize = readUint32LE(bytes, offset + 18)
    const nameLength = readUint16LE(bytes, offset + 26)
    const extraLength = readUint16LE(bytes, offset + 28)

    const nameStart = offset + 30
    const nameEnd = nameStart + nameLength
    const dataStart = nameEnd + extraLength

    let name = ''
    if (nameEnd <= bytes.length) {
      name = new TextDecoder().decode(bytes.subarray(nameStart, nameEnd))
    }

    entries.push({ offset, compressedSize, encrypted, name })

    if (dataStart + compressedSize > bytes.length) break // truncated entry
    offset = dataStart + compressedSize
  }

  return entries
}

/** Detect whether a ZIP contains XLSX-specific parts (by scanning entry names only — no inflation). */
function isXlsxPackage(entries: { name: string }[]): boolean {
  const names = new Set(entries.map((e) => e.name))
  return XLSX_REQUIRED_PARTS.every((part) => names.has(part))
}

function isDocxPackage(entries: { name: string }[]): boolean {
  return entries.some((e) => e.name === DOCX_PART)
}

function isPptxPackage(entries: { name: string }[]): boolean {
  return entries.some((e) => e.name === PPTX_PART)
}

/**
 * Detect the format of a file from its raw bytes.
 *
 * @param bytes - Raw file bytes.
 * @param extension - File extension hint (e.g. '.xlsx', '.csv', null). Not used as primary evidence.
 * @param mimeType - MIME type hint (e.g. 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', null). Not used as primary evidence.
 */
export function detectFormat(
  bytes: Uint8Array,
  extension: string | null = null,
  mimeType: string | null = null,
): DetectionResult {
  const hints = { extension, mimeType }

  // Empty input.
  if (bytes.length === 0) {
    return { format: 'empty', reason: 'zero-length input', hints }
  }

  // ZIP signature at offset 0 → possible Office package or ordinary ZIP.
  if (bytes.length >= 4 && readUint32LE(bytes, 0) === ZIP_LOCAL_HEADER) {
    const entries = findZipEntries(bytes)

    // Encrypted entries anywhere → refuse.
    if (entries.some((e) => e.encrypted)) {
      return { format: 'encrypted', reason: 'ZIP entry has encryption flag set', hints }
    }

    // Truncated ZIP structure → corrupt.
    if (entries.length === 0 && bytes.length >= 4) {
      return { format: 'corrupt', reason: 'ZIP local header present but no complete entries', hints }
    }

    // XLSX-specific parts → supported Excel workbook.
    if (isXlsxPackage(entries)) {
      return { format: 'xlsx', reason: 'ZIP package contains xl/workbook.xml and required XLSX parts', hints }
    }

    // Other Office types.
    if (isDocxPackage(entries)) {
      return { format: 'zip-other', reason: 'ZIP package contains word/document.xml (DOCX), not XLSX', hints }
    }
    if (isPptxPackage(entries)) {
      return { format: 'zip-other', reason: 'ZIP package contains ppt/presentation.xml (PPTX), not XLSX', hints }
    }

    // Ordinary ZIP with no recognized Office parts.
    return { format: 'zip-other', reason: 'ZIP package with no recognized Office workbook parts', hints }
  }

  // Plain text → CSV. Decode as UTF-8; replacement characters do not disqualify.
  // Any non-binary content is treated as CSV; binary non-ZIP content is 'unknown'.
  let isText = true
  let replacementSeen = false
  for (let i = 0; i < Math.min(bytes.length, 4096); i++) {
    const b = bytes[i]
    // NUL bytes indicate binary content.
    if (b === 0) {
      isText = false
      break
    }
    // UTF-8 replacement sequence (EF BF BD) indicates decode issues but is still text.
    if (b === 0xef && i + 2 < bytes.length && bytes[i + 1] === 0xbf && bytes[i + 2] === 0xbd) {
      replacementSeen = true
      i += 2
    }
  }

  if (isText) {
    return {
      format: 'csv',
      reason: replacementSeen ? 'text with replacement characters (CSV, may need encoding override)' : 'plain text (CSV)',
      hints,
    }
  }

  // EOCD-only ZIP (empty archive) → empty ZIP, not XLSX.
  if (bytes.length >= 4 && readUint32LE(bytes, bytes.length - 4) === ZIP_EOCD) {
    return { format: 'empty', reason: 'ZIP end-of-central-directory only (empty archive)', hints }
  }

  return { format: 'unknown', reason: 'no recognized signature; not text and not a ZIP package', hints }
}
