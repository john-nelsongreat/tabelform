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
 * are reported as 'encrypted'. ZIP64 structures are rejected as 'unsupported'.
 * Corrupt/truncated ZIP structure is 'corrupt'. Empty input is 'empty'.
 * Anything else is 'unknown'.
 *
 * Format detection does NOT inflate archive contents. Structural detection does
 * NOT prove a workbook is safe or fully supported; application-owned resource
 * limits and content validation remain mandatory. No production dependency is
 * introduced by this module.
 */

export type DetectedFormat =
  | 'csv'
  | 'xlsx'
  | 'zip-other'
  | 'encrypted'
  | 'corrupt'
  | 'empty'
  | 'unknown'
  | 'unsupported'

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

/** ZIP local file header signature: PK\x03\x04 (0x504b0304 little-endian). */
const ZIP_LOCAL_HEADER_SIG = 0x04034b50
/** ZIP central directory file header signature: PK\x01\x02. */
const ZIP_CENTRAL_DIRECTORY_SIG = 0x02014b50
/** ZIP end of central directory signature: PK\x05\x06. */
const ZIP_EOCD_SIG = 0x06054b50
/** ZIP data descriptor signature: PK\x07\x08 (optional prefix). */
const ZIP_DATA_DESCRIPTOR_SIG = 0x08074b50

/** ZIP general purpose bit flag: bit 0 (0x0001) = encrypted. */
const ZIP_FLAG_ENCRYPTED = 0x0001
/** ZIP general purpose bit flag: bit 3 (0x0008) = data descriptor follows data. */
const ZIP_FLAG_DATA_DESCRIPTOR = 0x0008

/** ZIP64 end of central directory locator signature: PK\x06\x06\x07\x50. */
const ZIP64_EOCD_LOCATOR_SIG = 0x07064b50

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

interface ZipEntry {
  name: string
  encrypted: boolean
  dataDescriptor: boolean
}

interface ZipStructure {
  entries: ZipEntry[]
  centralDirectoryFound: boolean
  eocdFound: boolean
  zip64: boolean
  corrupt: boolean
  corruptReason: string | null
}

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

/**
 * Scan forward from `start` for the next ZIP structural signature at a 4-byte
 * aligned offset. Returns the offset of the signature, or null if none is found
 * before `limit`. Used to locate entry boundaries when compressed size is not
 * available from the local header (data-descriptor case).
 */
function findNextZipSignature(
  bytes: Uint8Array,
  start: number,
  limit: number,
): number | null {
  for (let offset = start; offset + 4 <= limit; offset += 1) {
    const sig = readUint32LE(bytes, offset)
    if (
      sig === ZIP_LOCAL_HEADER_SIG ||
      sig === ZIP_CENTRAL_DIRECTORY_SIG ||
      sig === ZIP_EOCD_SIG ||
      sig === ZIP_DATA_DESCRIPTOR_SIG
    ) {
      return offset
    }
  }
  return null
}

/**
 * Walk the local file headers of a ZIP archive without inflating contents.
 * Collects entry names and flags, validates structural boundaries, and detects
 * ZIP64, encryption and data-descriptor usage.
 */
function parseZipStructure(bytes: Uint8Array): ZipStructure {
  const entries: ZipEntry[] = []
  let offset = 0
  let centralDirectoryFound = false
  let eocdFound = false
  let zip64 = false
  let corrupt = false
  let corruptReason: string | null = null

  while (offset + 4 <= bytes.length) {
    const sig = readUint32LE(bytes, offset)

    if (sig === ZIP_CENTRAL_DIRECTORY_SIG) {
      centralDirectoryFound = true
      break
    }
    if (sig === ZIP_EOCD_SIG) {
      eocdFound = true
      break
    }
    if (sig === ZIP_LOCAL_HEADER_SIG) {
      if (offset + 30 > bytes.length) {
        corrupt = true
        corruptReason = 'truncated local file header'
        break
      }

      const flags = readUint16LE(bytes, offset + 6)
      const encrypted = (flags & ZIP_FLAG_ENCRYPTED) !== 0
      const dataDescriptor = (flags & ZIP_FLAG_DATA_DESCRIPTOR) !== 0
      const compressedSize = readUint32LE(bytes, offset + 18)
      const nameLength = readUint16LE(bytes, offset + 26)
      const extraLength = readUint16LE(bytes, offset + 28)

      const nameStart = offset + 30
      const nameEnd = nameStart + nameLength
      const dataStart = nameEnd + extraLength

      if (nameEnd > bytes.length || dataStart > bytes.length) {
        corrupt = true
        corruptReason = 'truncated file name or extra field'
        break
      }

      const name = new TextDecoder().decode(bytes.subarray(nameStart, nameEnd))

      // Detect ZIP64 extra field (extra field header ID 0x0001).
      if (extraLength >= 4) {
        for (let x = nameStart + nameLength; x + 4 <= dataStart; x += 1) {
          const extraSig = readUint16LE(bytes, x)
          if (extraSig === 0x0001) {
            zip64 = true
          }
        }
      }

      entries.push({ name, encrypted, dataDescriptor })

      if (dataDescriptor) {
        // Compressed size is unreliable (zero) when a data descriptor is used.
        // Scan forward for the next structural signature to bound this entry.
        const next = findNextZipSignature(bytes, dataStart, bytes.length)
        if (next === null) {
          corrupt = true
          corruptReason = 'data-descriptor entry has no terminating signature'
          break
        }
        const nextSig = readUint32LE(bytes, next)
        if (nextSig === ZIP_DATA_DESCRIPTOR_SIG) {
          // Data descriptor signature found: data ended just before it.
          // Descriptor is 16 bytes when the signature is present.
          offset = next + 16
        } else {
          // Next local header, central directory, or EOCD.
          offset = next
        }
      } else {
        const dataEnd = dataStart + compressedSize
        if (dataEnd > bytes.length) {
          corrupt = true
          corruptReason = 'compressed data extends beyond end of file'
          break
        }
        offset = dataEnd
      }
      continue
    }

    // Not a ZIP signature at this offset — stop walking entries.
    break
  }

  // Validate EOCD presence by scanning backwards from end of file.
  // EOCD is the last structure in a non-ZIP64 ZIP, but may be preceded by
  // a ZIP64 locator or followed by a comment of up to 65535 bytes.
  const eocdSearchStart = Math.max(0, bytes.length - 65557)
  for (let i = bytes.length - 4; i >= eocdSearchStart; i -= 1) {
    if (readUint32LE(bytes, i) === ZIP_EOCD_SIG) {
      eocdFound = true
      break
    }
  }

  // Detect ZIP64 end-of-central-directory structures by scanning backwards.
  const zip64SearchStart = Math.max(0, bytes.length - 65557)
  for (let i = bytes.length - 4; i >= zip64SearchStart; i -= 1) {
    const sig = readUint32LE(bytes, i)
    if (sig === ZIP64_EOCD_LOCATOR_SIG) {
      zip64 = true
      break
    }
  }

  if (zip64) {
    corrupt = true
    corruptReason = 'ZIP64 structure not supported by format detection'
  }

  if (!eocdFound && bytes.length >= 4) {
    // EOCD missing entirely → corrupt ZIP structure.
    corrupt = true
    corruptReason = corruptReason ?? 'missing end of central directory record'
  }

  return {
    entries,
    centralDirectoryFound,
    eocdFound,
    zip64,
    corrupt,
    corruptReason,
  }
}

/** Detect whether a ZIP contains XLSX-specific parts (entry names only — no inflation). */
function isXlsxPackage(entries: ZipEntry[]): boolean {
  const names = new Set(entries.map((e) => e.name))
  return XLSX_REQUIRED_PARTS.every((part) => names.has(part))
}

function isDocxPackage(entries: ZipEntry[]): boolean {
  return entries.some((e) => e.name === DOCX_PART)
}

function isPptxPackage(entries: ZipEntry[]): boolean {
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
  if (bytes.length >= 4 && readUint32LE(bytes, 0) === ZIP_LOCAL_HEADER_SIG) {
    const structure = parseZipStructure(bytes)

    if (structure.zip64) {
      return {
        format: 'unsupported',
        reason: structure.corruptReason ?? 'ZIP64 structure not supported',
        hints,
      }
    }
    if (structure.corrupt) {
      return {
        format: 'corrupt',
        reason: structure.corruptReason ?? 'corrupt ZIP structure',
        hints,
      }
    }

    // Any encrypted entry → refuse.
    if (structure.entries.some((e) => e.encrypted)) {
      return { format: 'encrypted', reason: 'ZIP entry is encrypted', hints }
    }

    // XLSX-specific parts → supported Excel workbook candidate.
    if (isXlsxPackage(structure.entries)) {
      return {
        format: 'xlsx',
        reason: 'ZIP package contains xl/workbook.xml and required XLSX parts',
        hints,
      }
    }

    // Other Office types.
    if (isDocxPackage(structure.entries)) {
      return {
        format: 'zip-other',
        reason: 'ZIP package contains word/document.xml (DOCX), not XLSX',
        hints,
      }
    }
    if (isPptxPackage(structure.entries)) {
      return {
        format: 'zip-other',
        reason: 'ZIP package contains ppt/presentation.xml (PPTX), not XLSX',
        hints,
      }
    }

    // Ordinary ZIP with no recognized Office parts.
    return {
      format: 'zip-other',
      reason: 'ZIP package with no recognized Office workbook parts',
      hints,
    }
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
  if (bytes.length >= 4 && readUint32LE(bytes, bytes.length - 4) === ZIP_EOCD_SIG) {
    return { format: 'empty', reason: 'ZIP end-of-central-directory only (empty archive)', hints }
  }

  return { format: 'unknown', reason: 'no recognized signature; not text and not a ZIP package', hints }
}
