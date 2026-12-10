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

/** ZIP general purpose bit flag: bit 0 (0x0001) = encrypted. */
const ZIP_FLAG_ENCRYPTED = 0x0001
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
  signature: number
  versionMadeBy: number
  versionNeeded: number
  flags: number
  method: number
  modTime: number
  modDate: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  filenameLength: number
  extraFieldLength: number
  commentLength: number
  diskStart: number
  internalAttr: number
  externalAttr: number
  localHeaderOffset: number
  filename: string
  zip64: boolean
  encrypted: boolean
}

interface EndOfCentralDirectory {
  signature: number
  diskNumber: number
  diskWithCentralDirectory: number
  entriesOnThisDisk: number
  totalEntries: number
  centralDirectorySize: number
  centralDirectoryOffset: number
  commentLength: number
}

interface LocalFileHeader {
  signature: number
  versionNeeded: number
  flags: number
  method: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  filenameLength: number
  extraFieldLength: number
  filename: string
  zip64: boolean
  encrypted: boolean
  dataDescriptor: boolean
}

interface ZipStructure {
  centralDirectoryEntries: CentralDirectoryEntry[]
  endOfCentralDirectory: EndOfCentralDirectory | null
  localHeaders: LocalFileHeader[]
  zip64: boolean
  encrypted: boolean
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
 * Find the End of Central Directory (EOCD) record by scanning backwards from
 * the end of the file. The EOCD is the final structure in a non-ZIP64 ZIP, but
 * may be followed by a comment of up to 65535 bytes, and may be preceded by a
 * ZIP64 EOCD locator.
 */
function findEndOfCentralDirectory(
  bytes: Uint8Array,
): { offset: number; record: EndOfCentralDirectory } | null {
  const searchStart = Math.max(0, bytes.length - EOCD_FIXED_SIZE - 65535)

  for (let i = bytes.length - 4; i >= searchStart; i -= 1) {
    if (readUint32LE(bytes, i) !== ZIP_EOCD_SIG) continue

    // The comment length field is at offset + 20 and + 21.
    if (i + EOCD_FIXED_SIZE > bytes.length) continue
    const commentLength = readUint16LE(bytes, i + 20)

    // EOCD + comment must exactly reach end of file.
    if (i + EOCD_FIXED_SIZE + commentLength !== bytes.length) continue

    const diskNumber = readUint16LE(bytes, i + 4)
    const diskWithCentralDirectory = readUint16LE(bytes, i + 6)
    const entriesOnThisDisk = readUint16LE(bytes, i + 8)
    const totalEntries = readUint16LE(bytes, i + 10)
    const centralDirectorySize = readUint32LE(bytes, i + 12)
    const centralDirectoryOffset = readUint32LE(bytes, i + 16)

    // Validate: disk numbers must be 0 for single-disk archives.
    if (diskNumber !== 0 || diskWithCentralDirectory !== 0) continue

    return {
      offset: i,
      record: {
        signature: ZIP_EOCD_SIG,
        diskNumber,
        diskWithCentralDirectory,
        entriesOnThisDisk,
        totalEntries,
        centralDirectorySize,
        centralDirectoryOffset,
        commentLength,
      },
    }
  }

  return null
}

/**
 * Parse a central directory file header at the given offset. Returns null if
 * the signature is wrong or the structure is truncated.
 */
function parseCentralDirectoryEntry(
  bytes: Uint8Array,
  offset: number,
): CentralDirectoryEntry | null {
  if (offset + CENTRAL_DIRECTORY_HEADER_FIXED_SIZE > bytes.length) return null
  if (readUint32LE(bytes, offset) !== ZIP_CENTRAL_DIRECTORY_SIG) return null

  const versionMadeBy = readUint16LE(bytes, offset + 4)
  const versionNeeded = readUint16LE(bytes, offset + 6)
  const flags = readUint16LE(bytes, offset + 8)
  const method = readUint16LE(bytes, offset + 10)
  const crc32 = readUint32LE(bytes, offset + 16)
  const compressedSize = readUint32LE(bytes, offset + 20)
  const uncompressedSize = readUint32LE(bytes, offset + 24)
  const filenameLength = readUint16LE(bytes, offset + 28)
  const extraFieldLength = readUint16LE(bytes, offset + 30)
  const commentLength = readUint16LE(bytes, offset + 32)
  const localHeaderOffset = readUint32LE(bytes, offset + 42)

  const filenameStart = offset + CENTRAL_DIRECTORY_HEADER_FIXED_SIZE
  const extraStart = filenameStart + filenameLength
  const commentStart = extraStart + extraFieldLength
  const entryEnd = commentStart + commentLength

  if (entryEnd > bytes.length) return null

  const zip64 = versionNeeded >= ZIP64_VERSION_NEEDED
  const encrypted = (flags & ZIP_FLAG_ENCRYPTED) !== 0

  let filename = ''
  if (filenameStart + filenameLength <= bytes.length) {
    filename = new TextDecoder().decode(
      bytes.subarray(filenameStart, filenameStart + filenameLength),
    )
  }

  // Check for ZIP64 extra field in central directory extra field.
  if (!zip64 && extraFieldLength >= 4) {
    for (let x = extraStart; x + 4 <= extraStart + extraFieldLength; x += 1) {
      if (readUint16LE(bytes, x) === ZIP64_EXTRA_FIELD_ID) {
        return { ...null as unknown as CentralDirectoryEntry, zip64: true } as never
      }
    }
  }

  return {
    signature: ZIP_CENTRAL_DIRECTORY_SIG,
    versionMadeBy,
    versionNeeded,
    flags,
    method,
    modTime: readUint16LE(bytes, offset + 12),
    modDate: readUint16LE(bytes, offset + 14),
    crc32,
    compressedSize,
    uncompressedSize,
    filenameLength,
    extraFieldLength,
    commentLength,
    diskStart: readUint16LE(bytes, offset + 34),
    internalAttr: readUint16LE(bytes, offset + 36),
    externalAttr: readUint32LE(bytes, offset + 38),
    localHeaderOffset,
    filename,
    zip64,
    encrypted,
  }
}

/**
 * Parse a local file header at the given offset. Returns null if the signature
 * is wrong or the structure is truncated.
 */
function parseLocalFileHeader(
  bytes: Uint8Array,
  offset: number,
): LocalFileHeader | null {
  if (offset + LOCAL_FILE_HEADER_FIXED_SIZE > bytes.length) return null
  if (readUint32LE(bytes, offset) !== ZIP_LOCAL_HEADER_SIG) return null

  const versionNeeded = readUint16LE(bytes, offset + 4)
  const flags = readUint16LE(bytes, offset + 6)
  const method = readUint16LE(bytes, offset + 8)
  const crc32 = readUint32LE(bytes, offset + 14)
  const compressedSize = readUint32LE(bytes, offset + 18)
  const uncompressedSize = readUint32LE(bytes, offset + 22)
  const filenameLength = readUint16LE(bytes, offset + 26)
  const extraFieldLength = readUint16LE(bytes, offset + 28)

  const filenameStart = offset + LOCAL_FILE_HEADER_FIXED_SIZE
  const filenameEnd = filenameStart + filenameLength
  if (filenameEnd > bytes.length) return null

  const zip64 = versionNeeded >= ZIP64_VERSION_NEEDED
  const encrypted = (flags & ZIP_FLAG_ENCRYPTED) !== 0
  const dataDescriptor = (flags & ZIP_FLAG_DATA_DESCRIPTOR) !== 0

  let filename = ''
  if (filenameStart + filenameLength <= bytes.length) {
    filename = new TextDecoder().decode(bytes.subarray(filenameStart, filenameEnd))
  }

  // Check for ZIP64 extra field in local header extra field.
  if (!zip64 && extraFieldLength >= 4) {
    for (let x = filenameEnd; x + 4 <= filenameEnd + extraFieldLength; x += 1) {
      if (readUint16LE(bytes, x) === ZIP64_EXTRA_FIELD_ID) {
        return { ...null as unknown as LocalFileHeader, zip64: true } as never
      }
    }
  }

  return {
    signature: ZIP_LOCAL_HEADER_SIG,
    versionNeeded,
    flags,
    method,
    crc32,
    compressedSize,
    uncompressedSize,
    filenameLength,
    extraFieldLength,
    filename,
    zip64,
    encrypted,
    dataDescriptor,
  }
}

/**
 * Validate a ZIP archive structurally without inflating contents. Walks the
 * end of central directory, central directory, and local file headers
 * independently, then reconciles them. Returns a structure describing valid
 * entries, or a corrupt flag with a reason if the structure is invalid.
 */
function validateZipStructure(bytes: Uint8Array): ZipStructure {
  const centralDirectoryEntries: CentralDirectoryEntry[] = []
  const localHeaders: LocalFileHeader[] = []
  let zip64 = false
  let encrypted = false
  let corrupt = false
  let corruptReason: string | null = null

  // Step 1: Find and parse the EOCD.
  const eocd = findEndOfCentralDirectory(bytes)
  if (eocd === null) {
    return {
      centralDirectoryEntries: [],
      endOfCentralDirectory: null,
      localHeaders: [],
      zip64: false,
      encrypted: false,
      corrupt: true,
      corruptReason: 'missing or invalid end of central directory record',
    }
  }

  const { record } = eocd

  // Validate EOCD: entries on this disk must equal total entries.
  if (record.entriesOnThisDisk !== record.totalEntries) {
    return {
      centralDirectoryEntries: [],
      endOfCentralDirectory: record,
      localHeaders: [],
      zip64: false,
      encrypted: false,
      corrupt: true,
      corruptReason: 'EOCD entries on this disk does not match total entries',
    }
  }

  // Validate EOCD fields against archive boundaries.
  if (
    record.centralDirectoryOffset + record.centralDirectorySize > bytes.length
  ) {
    return {
      centralDirectoryEntries: [],
      endOfCentralDirectory: record,
      localHeaders: [],
      zip64: false,
      encrypted: false,
      corrupt: true,
      corruptReason:
        'central directory offset or size extends beyond end of file',
    }
  }

  // Step 2: Parse central directory entries.
  let cdOffset = record.centralDirectoryOffset
  const cdEnd = cdOffset + record.centralDirectorySize

  for (let i = 0; i < record.totalEntries; i += 1) {
    if (cdOffset + CENTRAL_DIRECTORY_HEADER_FIXED_SIZE > cdEnd) {
      corrupt = true
      corruptReason = 'truncated central directory entry'
      break
    }

    const entry = parseCentralDirectoryEntry(bytes, cdOffset)
    if (entry === null) {
      corrupt = true
      corruptReason = 'invalid central directory file header'
      break
    }

    if (entry.zip64) {
      zip64 = true
    }
    if (entry.encrypted) {
      encrypted = true
    }

    // Validate the entry fits within the central directory.
    const entryEnd =
      cdOffset +
      CENTRAL_DIRECTORY_HEADER_FIXED_SIZE +
      entry.filenameLength +
      entry.extraFieldLength +
      entry.commentLength
    if (entryEnd > cdEnd) {
      corrupt = true
      corruptReason = 'central directory entry extends beyond central directory'
      break
    }

    centralDirectoryEntries.push(entry)
    cdOffset = entryEnd
  }

  if (corrupt) {
    return {
      centralDirectoryEntries,
      endOfCentralDirectory: record,
      localHeaders: [],
      zip64,
      encrypted,
      corrupt: true,
      corruptReason,
    }
  }

  // Step 3: Walk local file headers independently from offset 0.
  let localOffset = 0
  while (localOffset + 4 <= bytes.length) {
    const sig = readUint32LE(bytes, localOffset)
    if (sig === ZIP_CENTRAL_DIRECTORY_SIG || sig === ZIP_EOCD_SIG) break
    if (sig !== ZIP_LOCAL_HEADER_SIG) break

    const localHeader = parseLocalFileHeader(bytes, localOffset)
    if (localHeader === null) {
      corrupt = true
      corruptReason = 'invalid local file header'
      break
    }

    if (localHeader.zip64) {
      zip64 = true
    }
    if (localHeader.encrypted) {
      encrypted = true
    }

    localHeaders.push(localHeader)

    // Advance past this local header's fixed portion, filename, and extra field.
    const headerEnd =
      localOffset +
      LOCAL_FILE_HEADER_FIXED_SIZE +
      localHeader.filenameLength +
      localHeader.extraFieldLength
    const dataStart = headerEnd

    if (localHeader.dataDescriptor) {
      // Compressed size in the local header is unreliable (zero) when a data
      // descriptor is used. Use the matching CD entry's compressed size if
      // available; otherwise scan for the next structural signature.
      const cdEntry = centralDirectoryEntries.find(
        (e) => e.filename === localHeader.filename,
      )
      if (cdEntry) {
        const dataEnd = dataStart + cdEntry.compressedSize
        if (dataEnd > bytes.length) {
          corrupt = true
          corruptReason = 'compressed data extends beyond end of file'
          break
        }
        const descStart = dataEnd
        const nextSig =
          descStart + 4 <= bytes.length
            ? readUint32LE(bytes, descStart)
            : 0
        if (nextSig === ZIP_DATA_DESCRIPTOR_SIG) {
          localOffset = descStart + DATA_DESCRIPTOR_WITH_SIG_SIZE
        } else {
          localOffset = descStart + DATA_DESCRIPTOR_WITHOUT_SIG_SIZE
        }
      } else {
        const next = findNextZipSignature(bytes, dataStart, bytes.length)
        if (next === null) {
          corrupt = true
          corruptReason = 'data-descriptor entry has no terminating signature'
          break
        }
        const nextSig = readUint32LE(bytes, next)
        if (nextSig === ZIP_DATA_DESCRIPTOR_SIG) {
          localOffset = next + DATA_DESCRIPTOR_WITH_SIG_SIZE
        } else {
          localOffset = next
        }
        continue
      }
    } else {
      const dataEnd = dataStart + localHeader.compressedSize
      if (dataEnd > bytes.length) {
        corrupt = true
        corruptReason = 'compressed data extends beyond end of file'
        break
      }
      localOffset = dataEnd
    }
  }

  if (corrupt) {
    return {
      centralDirectoryEntries,
      endOfCentralDirectory: record,
      localHeaders,
      zip64,
      encrypted,
      corrupt: true,
      corruptReason,
    }
  }

  // Step 4: Reconcile entry counts between CD and local headers.
  if (centralDirectoryEntries.length !== localHeaders.length) {
    return {
      centralDirectoryEntries,
      endOfCentralDirectory: record,
      localHeaders,
      zip64,
      encrypted,
      corrupt: true,
      corruptReason:
        'central directory entry count does not match local file header count',
    }
  }

  // Step 5: Reconcile filenames and flags between CD and local headers.
  for (let i = 0; i < centralDirectoryEntries.length; i += 1) {
    const cdEntry = centralDirectoryEntries[i]
    const localHeader = localHeaders[i]
    if (!cdEntry || !localHeader) {
      return {
        centralDirectoryEntries,
        endOfCentralDirectory: record,
        localHeaders,
        zip64,
        encrypted,
        corrupt: true,
        corruptReason:
          'central directory and local file header counts are inconsistent',
      }
    }
    if (cdEntry.filename !== localHeader.filename) {
      return {
        centralDirectoryEntries,
        endOfCentralDirectory: record,
        localHeaders,
        zip64,
        encrypted,
        corrupt: true,
        corruptReason:
          'central directory filename does not match local file header filename',
      }
    }
    if (cdEntry.encrypted !== localHeader.encrypted) {
      return {
        centralDirectoryEntries,
        endOfCentralDirectory: record,
        localHeaders,
        zip64,
        encrypted,
        corrupt: true,
        corruptReason:
          'encryption flag mismatch between central directory and local file header',
      }
    }
  }

  return {
    centralDirectoryEntries,
    endOfCentralDirectory: record,
    localHeaders,
    zip64,
    encrypted,
    corrupt: false,
    corruptReason: null,
  }
}

/**
 * Detect whether a ZIP contains XLSX-specific parts (entry names only — no inflation).
 */
function isXlsxPackage(entries: CentralDirectoryEntry[]): boolean {
  const names = new Set(entries.map((e) => e.filename))
  return XLSX_REQUIRED_PARTS.every((part) => names.has(part))
}

function isDocxPackage(entries: CentralDirectoryEntry[]): boolean {
  return entries.some((e) => e.filename === DOCX_PART)
}

function isPptxPackage(entries: CentralDirectoryEntry[]): boolean {
  return entries.some((e) => e.filename === PPTX_PART)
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
