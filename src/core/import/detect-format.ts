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

/** ZIP local file header signature: PK\x03\x04 (0x04034b50 little-endian). */
const ZIP_LOCAL_HEADER_SIG = 0x04034b50
/** ZIP central directory file header signature: PK\x01\x02 (0x02014b50). */
const ZIP_CENTRAL_DIRECTORY_SIG = 0x02014b50
/** ZIP end of central directory signature: PK\x05\x06 (0x06054b50). */
const ZIP_EOCD_SIG = 0x06054b50
/** ZIP data descriptor signature: PK\x07\x08 (0x08074b50, optional prefix). */
const ZIP_DATA_DESCRIPTOR_SIG = 0x08074b50
/** ZIP64 extra field header ID. */
const ZIP64_EXTRA_FIELD_ID = 0x0001
/** ZIP64 end-of-central-directory signature. */
const ZIP64_EOCD_SIG = 0x06064b50
/** ZIP64 locator signature. */
const ZIP64_EOCD_LOCATOR_SIG = 0x07064b50

/** ZIP general purpose bit flag: bit 0 (0x0001) = encrypted. */
const ZIP_FLAG_ENCRYPTED = 0x0001
/** ZIP general purpose bit flag: bit 6 (0x0040) = strong encryption. */
const ZIP_FLAG_STRONG_ENCRYPTION = 0x0040
/** ZIP general purpose bit flag: bit 3 (0x0008) = data descriptor follows data. */
const ZIP_FLAG_DATA_DESCRIPTOR = 0x0008

/** Version needed to extract that indicates ZIP64 (45 = 0x2D). */
const ZIP64_VERSION_NEEDED = 45

/** Fixed sizes of fixed-header portions. */
const EOCD_FIXED_SIZE = 22
const CENTRAL_DIRECTORY_HEADER_FIXED_SIZE = 46
const LOCAL_FILE_HEADER_FIXED_SIZE = 30
const DATA_DESCRIPTOR_WITH_SIG_SIZE = 16
const DATA_DESCRIPTOR_WITHOUT_SIG_SIZE = 12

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

interface CentralDirectoryEntry {
  flags: number
  method: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  filenameLength: number
  extraFieldLength: number
  commentLength: number
  diskStart: number
  localHeaderOffset: number
  filename: string
  filenameBytes: Uint8Array
  encrypted: boolean
  dataDescriptor: boolean
}

interface EndOfCentralDirectory {
  offset: number
  diskNumber: number
  diskWithCentralDirectory: number
  entriesOnThisDisk: number
  totalEntries: number
  centralDirectorySize: number
  centralDirectoryOffset: number
}

interface LocalFileHeader {
  offset: number
  flags: number
  method: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  filenameLength: number
  extraFieldLength: number
  filename: string
  filenameBytes: Uint8Array
  dataStart: number
  dataEnd: number
  recordEnd: number
  encrypted: boolean
  dataDescriptor: boolean
}

interface ZipStructure {
  centralDirectoryEntries: CentralDirectoryEntry[]
  zip64: boolean
  encrypted: boolean
  corrupt: boolean
  corruptReason: string | null
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>> 0
  )
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8)
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function hasZip64ExtraField(
  bytes: Uint8Array,
  offset: number,
  length: number,
): { valid: boolean; zip64: boolean } {
  const end = offset + length
  if (!Number.isSafeInteger(end) || end > bytes.length) {
    return { valid: false, zip64: false }
  }

  let cursor = offset
  let zip64 = false
  while (cursor < end) {
    if (cursor + 4 > end) return { valid: false, zip64 }
    const id = readUint16LE(bytes, cursor)
    const size = readUint16LE(bytes, cursor + 2)
    cursor += 4
    if (cursor + size > end) return { valid: false, zip64 }
    if (id === ZIP64_EXTRA_FIELD_ID) zip64 = true
    cursor += size
  }
  return { valid: cursor === end, zip64 }
}

function corruptZip(reason: string, zip64 = false, encrypted = false): ZipStructure {
  return {
    centralDirectoryEntries: [],
    zip64,
    encrypted,
    corrupt: true,
    corruptReason: reason,
  }
}

function findEndOfCentralDirectory(
  bytes: Uint8Array,
): { record: EndOfCentralDirectory; zip64: boolean } | null {
  const min = Math.max(0, bytes.length - EOCD_FIXED_SIZE - 65535)
  for (let offset = bytes.length - EOCD_FIXED_SIZE; offset >= min; offset -= 1) {
    if (readUint32LE(bytes, offset) !== ZIP_EOCD_SIG) continue
    const commentLength = readUint16LE(bytes, offset + 20)
    if (offset + EOCD_FIXED_SIZE + commentLength !== bytes.length) continue

    const entriesOnThisDisk = readUint16LE(bytes, offset + 8)
    const totalEntries = readUint16LE(bytes, offset + 10)
    const centralDirectorySize = readUint32LE(bytes, offset + 12)
    const centralDirectoryOffset = readUint32LE(bytes, offset + 16)
    const diskNumber = readUint16LE(bytes, offset + 4)
    const diskWithCentralDirectory = readUint16LE(bytes, offset + 6)

    const hasZip64Sentinel =
      entriesOnThisDisk === 0xffff ||
      totalEntries === 0xffff ||
      centralDirectorySize === 0xffffffff ||
      centralDirectoryOffset === 0xffffffff ||
      diskNumber === 0xffff ||
      diskWithCentralDirectory === 0xffff

    // A ZIP64 locator is exactly 20 bytes and immediately precedes the classic EOCD.
    const locatorOffset = offset - 20
    const hasLocator =
      locatorOffset >= 0 &&
      readUint32LE(bytes, locatorOffset) === ZIP64_EOCD_LOCATOR_SIG
    let locatorPointsToZip64Eocd = false
    if (hasLocator) {
      const locatorDisk = readUint32LE(bytes, locatorOffset + 4)
      const zip64EocdOffset = readUint32LE(bytes, locatorOffset + 8)
      const zip64EocdHigh = readUint32LE(bytes, locatorOffset + 12)
      const totalDisks = readUint32LE(bytes, locatorOffset + 16)

      // A supported single-disk ZIP64 locator must point to a ZIP64 EOCD record
      // whose declared length ends exactly where the locator begins.
      if (locatorDisk !== 0 || totalDisks !== 1) return null
      if (zip64EocdHigh === 0) {
        if (
          zip64EocdOffset + 12 > locatorOffset ||
          readUint32LE(bytes, zip64EocdOffset) !== ZIP64_EOCD_SIG
        ) return null
        const zip64RecordSize = readUint32LE(bytes, zip64EocdOffset + 4)
        if (
          zip64RecordSize < 44 ||
          zip64EocdOffset + 12 + zip64RecordSize !== locatorOffset
        ) return null
      }
      locatorPointsToZip64Eocd = true
    }

    return {
      record: {
        offset,
        diskNumber,
        diskWithCentralDirectory,
        entriesOnThisDisk,
        totalEntries,
        centralDirectorySize,
        centralDirectoryOffset,
      },
      zip64: hasZip64Sentinel || locatorPointsToZip64Eocd,
    }
  }
  return null
}

function parseCentralDirectoryEntry(
  bytes: Uint8Array,
  offset: number,
  cdEnd: number,
): { entry: CentralDirectoryEntry | null; zip64: boolean; encrypted: boolean } {
  if (offset + CENTRAL_DIRECTORY_HEADER_FIXED_SIZE > cdEnd) {
    return { entry: null, zip64: false, encrypted: false }
  }
  if (readUint32LE(bytes, offset) !== ZIP_CENTRAL_DIRECTORY_SIG) {
    return { entry: null, zip64: false, encrypted: false }
  }

  const flags = readUint16LE(bytes, offset + 8)
  const method = readUint16LE(bytes, offset + 10)
  const crc32 = readUint32LE(bytes, offset + 16)
  const compressedSize = readUint32LE(bytes, offset + 20)
  const uncompressedSize = readUint32LE(bytes, offset + 24)
  const filenameLength = readUint16LE(bytes, offset + 28)
  const extraFieldLength = readUint16LE(bytes, offset + 30)
  const commentLength = readUint16LE(bytes, offset + 32)
  const diskStart = readUint16LE(bytes, offset + 34)
  const localHeaderOffset = readUint32LE(bytes, offset + 42)

  const filenameStart = offset + CENTRAL_DIRECTORY_HEADER_FIXED_SIZE
  const extraStart = filenameStart + filenameLength
  const commentStart = extraStart + extraFieldLength
  const entryEnd = commentStart + commentLength
  if (
    !Number.isSafeInteger(entryEnd) ||
    entryEnd > cdEnd ||
    entryEnd > bytes.length
  ) {
    return { entry: null, zip64: false, encrypted: (flags & (ZIP_FLAG_ENCRYPTED | ZIP_FLAG_STRONG_ENCRYPTION)) !== 0 }
  }

  const extra = hasZip64ExtraField(bytes, extraStart, extraFieldLength)
  const zip64 =
    extra.zip64 ||
    readUint16LE(bytes, offset + 6) >= ZIP64_VERSION_NEEDED ||
    compressedSize === 0xffffffff ||
    uncompressedSize === 0xffffffff ||
    localHeaderOffset === 0xffffffff ||
    diskStart === 0xffff
  const encrypted = (flags & (ZIP_FLAG_ENCRYPTED | ZIP_FLAG_STRONG_ENCRYPTION)) !== 0
  if (!extra.valid) {
    return { entry: null, zip64, encrypted }
  }

  const filenameBytes = bytes.slice(filenameStart, extraStart)
  return {
    entry: {
      flags,
      method,
      crc32,
      compressedSize,
      uncompressedSize,
      filenameLength,
      extraFieldLength,
      commentLength,
      diskStart,
      localHeaderOffset,
      filename: new TextDecoder().decode(filenameBytes),
      filenameBytes,
      encrypted,
      dataDescriptor: (flags & ZIP_FLAG_DATA_DESCRIPTOR) !== 0,
    },
    zip64,
    encrypted,
  }
}

function parseLocalFileHeader(
  bytes: Uint8Array,
  offset: number,
  entry: CentralDirectoryEntry,
  centralDirectoryOffset: number,
): { header: LocalFileHeader | null; zip64: boolean; encrypted: boolean; reason: string | null } {
  if (
    offset < 0 ||
    offset + LOCAL_FILE_HEADER_FIXED_SIZE > centralDirectoryOffset ||
    readUint32LE(bytes, offset) !== ZIP_LOCAL_HEADER_SIG
  ) {
    return { header: null, zip64: false, encrypted: false, reason: 'invalid local file header offset or signature' }
  }

  const versionNeeded = readUint16LE(bytes, offset + 4)
  const flags = readUint16LE(bytes, offset + 6)
  const method = readUint16LE(bytes, offset + 8)
  const crc32 = readUint32LE(bytes, offset + 14)
  const compressedSize = readUint32LE(bytes, offset + 18)
  const uncompressedSize = readUint32LE(bytes, offset + 22)
  const filenameLength = readUint16LE(bytes, offset + 26)
  const extraFieldLength = readUint16LE(bytes, offset + 28)

  const filenameStart = offset + LOCAL_FILE_HEADER_FIXED_SIZE
  const extraStart = filenameStart + filenameLength
  const dataStart = extraStart + extraFieldLength
  if (
    !Number.isSafeInteger(dataStart) ||
    dataStart > centralDirectoryOffset ||
    dataStart > bytes.length
  ) {
    return { header: null, zip64: false, encrypted: (flags & (ZIP_FLAG_ENCRYPTED | ZIP_FLAG_STRONG_ENCRYPTION)) !== 0, reason: 'truncated local filename or extra field' }
  }

  const extra = hasZip64ExtraField(bytes, extraStart, extraFieldLength)
  const zip64 =
    extra.zip64 ||
    versionNeeded >= ZIP64_VERSION_NEEDED ||
    compressedSize === 0xffffffff ||
    uncompressedSize === 0xffffffff
  const encrypted = (flags & 0x0041) !== 0
  if (!extra.valid) {
    return { header: null, zip64, encrypted, reason: 'malformed local extra field' }
  }

  const filenameBytes = bytes.slice(filenameStart, extraStart)
  if (!bytesEqual(filenameBytes, entry.filenameBytes)) {
    return { header: null, zip64, encrypted, reason: 'central/local filename mismatch' }
  }
  if (flags !== entry.flags || method !== entry.method) {
    return { header: null, zip64, encrypted, reason: 'central/local flags or compression method mismatch' }
  }

  const dataEnd = dataStart + entry.compressedSize
  if (
    !Number.isSafeInteger(dataEnd) ||
    dataEnd > centralDirectoryOffset ||
    dataEnd > bytes.length
  ) {
    return { header: null, zip64, encrypted, reason: 'compressed data extends beyond local-file area' }
  }

  const dataDescriptor = (flags & ZIP_FLAG_DATA_DESCRIPTOR) !== 0
  if (!dataDescriptor) {
    if (
      crc32 !== entry.crc32 ||
      compressedSize !== entry.compressedSize ||
      uncompressedSize !== entry.uncompressedSize
    ) {
      return { header: null, zip64, encrypted, reason: 'central/local CRC or size mismatch' }
    }
  } else if (
    (crc32 !== 0 && crc32 !== entry.crc32) ||
    (compressedSize !== 0 && compressedSize !== entry.compressedSize) ||
    (uncompressedSize !== 0 && uncompressedSize !== entry.uncompressedSize)
  ) {
    return { header: null, zip64, encrypted, reason: 'data-descriptor local placeholders disagree with central directory' }
  }

  let recordEnd = dataEnd
  if (dataDescriptor) {
    const hasSignature =
      dataEnd + 4 <= centralDirectoryOffset &&
      readUint32LE(bytes, dataEnd) === ZIP_DATA_DESCRIPTOR_SIG
    const descriptorStart = hasSignature ? dataEnd + 4 : dataEnd
    const descriptorSize = hasSignature ? DATA_DESCRIPTOR_WITH_SIG_SIZE : DATA_DESCRIPTOR_WITHOUT_SIG_SIZE
    if (descriptorStart + 12 > centralDirectoryOffset) {
      return { header: null, zip64, encrypted, reason: 'truncated data descriptor' }
    }
    if (
      readUint32LE(bytes, descriptorStart) !== entry.crc32 ||
      readUint32LE(bytes, descriptorStart + 4) !== entry.compressedSize ||
      readUint32LE(bytes, descriptorStart + 8) !== entry.uncompressedSize
    ) {
      return { header: null, zip64, encrypted, reason: 'data descriptor does not match central directory' }
    }
    recordEnd = dataEnd + descriptorSize
  }

  return {
    header: {
      offset,
      flags,
      method,
      crc32,
      compressedSize,
      uncompressedSize,
      filenameLength,
      extraFieldLength,
      filename: new TextDecoder().decode(filenameBytes),
      filenameBytes,
      dataStart,
      dataEnd,
      recordEnd,
      encrypted,
      dataDescriptor,
    },
    zip64,
    encrypted,
    reason: null,
  }
}

function validateZipStructure(bytes: Uint8Array): ZipStructure {
  const end = findEndOfCentralDirectory(bytes)
  if (end === null) return corruptZip('missing or invalid end of central directory record')
  if (end.zip64) return corruptZip('ZIP64 EOCD, locator, or sentinel values are not supported', true)

  const record = end.record
  if (record.diskNumber !== 0 || record.diskWithCentralDirectory !== 0) {
    return corruptZip('multi-disk ZIP archives are not supported')
  }
  if (record.entriesOnThisDisk !== record.totalEntries) {
    return corruptZip('EOCD entries-on-disk count does not match total entry count')
  }
  if (
    record.centralDirectoryOffset + record.centralDirectorySize !== record.offset ||
    record.centralDirectoryOffset > record.offset
  ) {
    return corruptZip('central directory size/offset does not end exactly at EOCD')
  }

  const cdStart = record.centralDirectoryOffset
  const cdEnd = record.offset
  const entries: CentralDirectoryEntry[] = []
  let cursor = cdStart
  let encrypted = false
  let zip64 = false

  for (let i = 0; i < record.totalEntries; i += 1) {
    const parsed = parseCentralDirectoryEntry(bytes, cursor, cdEnd)
    encrypted ||= parsed.encrypted
    zip64 ||= parsed.zip64
    if (parsed.entry === null) {
      return corruptZip('invalid or truncated central-directory entry', zip64, encrypted)
    }
    if (parsed.entry.diskStart !== 0) {
      return corruptZip('multi-disk ZIP entries are not supported', zip64, encrypted)
    }
    entries.push(parsed.entry)
    cursor +=
      CENTRAL_DIRECTORY_HEADER_FIXED_SIZE +
      parsed.entry.filenameLength +
      parsed.entry.extraFieldLength +
      parsed.entry.commentLength
  }
  if (cursor !== cdEnd) {
    return corruptZip('central-directory entry count or byte length does not match EOCD', zip64, encrypted)
  }
  if (zip64) return corruptZip('ZIP64 version or extra field is not supported', true, encrypted)

  const offsets = new Set<number>()
  const spans: Array<{ start: number; end: number }> = []
  for (const entry of entries) {
    if (offsets.has(entry.localHeaderOffset)) {
      return corruptZip('duplicate local-header offset in central directory', false, encrypted)
    }
    offsets.add(entry.localHeaderOffset)

    const parsed = parseLocalFileHeader(bytes, entry.localHeaderOffset, entry, cdStart)
    encrypted ||= parsed.encrypted
    zip64 ||= parsed.zip64
    if (parsed.header === null) {
      return corruptZip(parsed.reason ?? 'invalid local file header', zip64, encrypted)
    }
    spans.push({ start: parsed.header.offset, end: parsed.header.recordEnd })
  }
  if (zip64) return corruptZip('ZIP64 version or extra field is not supported', true, encrypted)

  spans.sort((a, b) => a.start - b.start)
  let expectedLocalOffset = 0
  for (const span of spans) {
    if (span.start < expectedLocalOffset) {
      return corruptZip('overlapping local-file records or data descriptors', false, encrypted)
    }
    if (span.start !== expectedLocalOffset) {
      return corruptZip('unreferenced bytes or local records in the local-file area', false, encrypted)
    }
    expectedLocalOffset = span.end
  }
  if (expectedLocalOffset !== cdStart) {
    return corruptZip('central directory does not account for every local-file record', false, encrypted)
  }

  return {
    centralDirectoryEntries: entries,
    zip64: false,
    encrypted,
    corrupt: false,
    corruptReason: null,
  }
}


export interface ZipArchiveEntrySummary {
  path: string
  compressedBytes: number
  expandedBytes: number
  compressionMethod: number
  crc32: number
  encrypted: boolean
}

export interface ZipArchiveInspection {
  valid: boolean
  zip64: boolean
  encrypted: boolean
  reason: string | null
  entries: readonly ZipArchiveEntrySummary[]
  compressedBytes: number
  expandedBytes: number
}

/**
 * Inspect central-directory metadata without inflating any entry.
 *
 * Sizes are untrusted declarations. Callers must enforce limits before handing the
 * archive to a parser, and the selected parser must still enforce actual expansion
 * limits while decompressing. This function is deliberately not an extractor.
 */
export function inspectZipArchive(bytes: Uint8Array): ZipArchiveInspection {
  const structure = validateZipStructure(bytes)
  const entries = structure.centralDirectoryEntries.map((entry) => ({
    path: entry.filename,
    compressedBytes: entry.compressedSize,
    expandedBytes: entry.uncompressedSize,
    compressionMethod: entry.method,
    crc32: entry.crc32,
    encrypted: entry.encrypted,
  }))
  return {
    valid: !structure.corrupt && !structure.zip64,
    zip64: structure.zip64,
    encrypted: structure.encrypted,
    reason: structure.corruptReason,
    entries,
    compressedBytes: entries.reduce((total, entry) => total + entry.compressedBytes, 0),
    expandedBytes: entries.reduce((total, entry) => total + entry.expandedBytes, 0),
  }
}

function isXlsxPackage(entries: CentralDirectoryEntry[]): boolean {
  const names = new Set(entries.map((entry) => entry.filename))
  return XLSX_REQUIRED_PARTS.every((part) => names.has(part))
}

function isDocxPackage(entries: CentralDirectoryEntry[]): boolean {
  return entries.some((entry) => entry.filename === DOCX_PART)
}

function isPptxPackage(entries: CentralDirectoryEntry[]): boolean {
  return entries.some((entry) => entry.filename === PPTX_PART)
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
    const structure = validateZipStructure(bytes)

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
    if (structure.encrypted) {
      return { format: 'encrypted', reason: 'ZIP entry is encrypted', hints }
    }

    // XLSX-specific parts → supported Excel workbook candidate.
    if (isXlsxPackage(structure.centralDirectoryEntries)) {
      return {
        format: 'xlsx',
        reason: 'ZIP package contains xl/workbook.xml and required XLSX parts',
        hints,
      }
    }

    // Other Office types.
    if (isDocxPackage(structure.centralDirectoryEntries)) {
      return {
        format: 'zip-other',
        reason: 'ZIP package contains word/document.xml (DOCX), not XLSX',
        hints,
      }
    }
    if (isPptxPackage(structure.centralDirectoryEntries)) {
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
