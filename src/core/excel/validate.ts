import { Unzip, UnzipInflate, UnzipPassThrough, type UnzipFile } from 'fflate'

import { detectFormat, inspectZipArchive } from '../import/detect-format'
import { MAX_FILE_BYTES } from '../import/limits'

export const MAX_XLSX_ARCHIVE_ENTRIES = 10_000
export const MAX_XLSX_EXPANDED_BYTES = 200 * 1024 * 1024
export const MAX_XLSX_ENTRY_EXPANDED_BYTES = 50 * 1024 * 1024
export const MAX_XLSX_COMPRESSION_RATIO = 200

export type ExcelValidationErrorCode =
  | 'file-too-large'
  | 'empty-file'
  | 'not-xlsx'
  | 'legacy-xls-unsupported'
  | 'macro-enabled-not-yet-supported'
  | 'encrypted'
  | 'corrupt-archive'
  | 'unsupported-archive'
  | 'too-many-entries'
  | 'expanded-size-limit'
  | 'entry-size-limit'
  | 'compression-ratio-limit'
  | 'unsafe-package-path'
  | 'duplicate-package-part'
  | 'unsupported-compression'
  | 'workbook-metadata-invalid'

export interface ExcelValidationError {
  code: ExcelValidationErrorCode
  message: string
}

export type ExcelValidationResult = {
  ok: true
  archive: ReturnType<typeof inspectZipArchive>
  warnings: string[]
} | {
  ok: false
  errors: ExcelValidationError[]
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot < 0 ? '' : fileName.slice(dot).toLowerCase()
}

function isSafePackagePath(path: string): boolean {
  if (path.length === 0 || path.length > 1024 || path.includes('\\') || path.includes('\0')) return false
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.startsWith('//')) return false
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return false
  }
  if (
    decoded.includes('\\') ||
    decoded.includes('\0') ||
    decoded.startsWith('/') ||
    /^[a-zA-Z]:/.test(decoded) ||
    /%[0-9a-f]{2}/i.test(decoded)
  ) return false
  const segments = decoded.split('/')
  if (segments.some((segment) => segment === '.' || segment === '..')) return false
  return !decoded.includes('://')
}

function updateCrc32(crc: number, bytes: Uint8Array): number {
  let value = crc
  for (const byte of bytes) {
    value ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value >>> 1) ^ (0xedb88320 & -(value & 1))
    }
  }
  return value
}

const XML_DECLARATION_PATTERNS = ['<!DOCTYPE', '<!ENTITY'].flatMap((word) => {
  const codes = [...word].map((character) => character.charCodeAt(0))
  return [
    new TextEncoder().encode(word),
    Uint8Array.from(codes.flatMap((code) => [code, 0])),
    Uint8Array.from(codes.flatMap((code) => [0, code])),
  ]
})
const XML_DECLARATION_SCAN_TAIL = 17

function containsBytePattern(bytes: Uint8Array, pattern: Uint8Array): boolean {
  for (let offset = 0; offset <= bytes.length - pattern.length; offset += 1) {
    let matches = true
    for (let index = 0; index < pattern.length; index += 1) {
      const value = bytes[offset + index]!
      const upper = value >= 0x61 && value <= 0x7a ? value - 0x20 : value
      if (upper !== pattern[index]) {
        matches = false
        break
      }
    }
    if (matches) return true
  }
  return false
}

function scanXmlDeclaration(tail: Uint8Array, chunk: Uint8Array): {
  found: boolean
  tail: Uint8Array
} {
  const combined = new Uint8Array(tail.length + chunk.length)
  combined.set(tail)
  combined.set(chunk, tail.length)
  const found = XML_DECLARATION_PATTERNS.some((pattern) => containsBytePattern(combined, pattern))
  return {
    found,
    tail: combined.slice(Math.max(0, combined.length - XML_DECLARATION_SCAN_TAIL)),
  }
}

function validateActualArchiveExpansion(
  bytes: Uint8Array,
  archive: ReturnType<typeof inspectZipArchive>,
): ExcelValidationError | null {
  const entriesByPath = new Map(archive.entries.map((entry) => [entry.path, entry]))
  const pending = new Set(entriesByPath.keys())
  let totalExpandedBytes = 0
  let hasDeclaredSizeMismatch = false
  let failure: ExcelValidationError | null = null

  const unzip = new Unzip((file: UnzipFile) => {
    if (failure) return
    const entry = entriesByPath.get(file.name)
    if (!entry) {
      failure = { code: 'corrupt-archive', message: 'The ZIP reader found a part absent from the validated central directory.' }
      return
    }

    let actualEntryBytes = 0
    let crc = 0xffffffff
    let xmlTail = new Uint8Array(0)
    const lowerName = file.name.toLowerCase()
    const isXmlPart = lowerName.endsWith('.xml') || lowerName.endsWith('.rels')
    file.ondata = (error, chunk, final) => {
      if (failure) return
      if (error) {
        failure = { code: 'corrupt-archive', message: 'A workbook package part could not be decompressed safely.' }
        file.terminate()
        return
      }

      actualEntryBytes += chunk.byteLength
      totalExpandedBytes += chunk.byteLength
      if (actualEntryBytes > MAX_XLSX_ENTRY_EXPANDED_BYTES) {
        failure = { code: 'entry-size-limit', message: 'A workbook package part exceeded the 50 MiB actual expansion limit.' }
        file.terminate()
        return
      }
      if (totalExpandedBytes > MAX_XLSX_EXPANDED_BYTES) {
        failure = { code: 'expanded-size-limit', message: 'The workbook exceeded the 200 MiB actual aggregate expansion limit.' }
        file.terminate()
        return
      }
      if (isXmlPart) {
        const scan = scanXmlDeclaration(xmlTail, chunk)
        if (scan.found) {
          failure = { code: 'workbook-metadata-invalid', message: 'DTD and entity declarations are not accepted in workbook XML.' }
          file.terminate()
          return
        }
        xmlTail = new Uint8Array(scan.tail)
      }

      crc = updateCrc32(crc, chunk)
      if (!final) return

      const actualCrc = (crc ^ 0xffffffff) >>> 0
      if (actualEntryBytes !== entry.expandedBytes) hasDeclaredSizeMismatch = true
      if (actualCrc !== (entry.crc32 >>> 0)) {
        failure = { code: 'corrupt-archive', message: 'A workbook package part did not match its declared CRC.' }
        return
      }
      pending.delete(file.name)
    }

    try {
      file.start()
    } catch {
      failure = { code: 'corrupt-archive', message: 'A workbook package part could not be started safely.' }
    }
  })

  unzip.register(UnzipPassThrough)
  unzip.register(UnzipInflate)
  try {
    unzip.push(bytes, true)
  } catch {
    failure ??= { code: 'corrupt-archive', message: 'The workbook ZIP stream could not be expanded safely.' }
  }

  if (failure) return failure
  if (pending.size > 0) {
    return { code: 'corrupt-archive', message: 'One or more workbook package parts were not fully expanded and verified.' }
  }
  if (hasDeclaredSizeMismatch) {
    return { code: 'corrupt-archive', message: 'A workbook package part did not match its declared expanded size.' }
  }
  return null
}

/**
 * B5.2 structural preflight validates ZIP metadata and declared budgets. This
 * second-stage preflight expands every entry as a stream, enforces actual per-entry
 * and aggregate budgets, and verifies actual size and CRC before any workbook parser
 * is invoked. Run it in the dedicated workbook Worker, not on the UI thread.
 */
export function validateXlsxFile(input: {
  fileName: string
  bytes: Uint8Array
}): ExcelValidationResult {
  const errors: ExcelValidationError[] = []
  const warnings: string[] = []
  const { fileName, bytes } = input
  const extension = extensionOf(fileName)

  if (bytes.byteLength === 0) {
    return { ok: false, errors: [{ code: 'empty-file', message: 'The selected file is empty.' }] }
  }
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return { ok: false, errors: [{ code: 'file-too-large', message: 'The workbook exceeds the existing 50 MiB upload limit.' }] }
  }
  if (extension === '.xls') {
    return { ok: false, errors: [{ code: 'legacy-xls-unsupported', message: 'Legacy .xls files are not supported. Save the workbook as .xlsx and try again.' }] }
  }
  if (extension === '.xlsm') {
    return { ok: false, errors: [{ code: 'macro-enabled-not-yet-supported', message: 'Macro-enabled workbooks are not accepted until macro preservation and macro-free handling are verified.' }] }
  }

  const detected = detectFormat(bytes, extension || null, null)
  if (detected.format === 'encrypted') {
    return { ok: false, errors: [{ code: 'encrypted', message: 'Encrypted or password-protected workbooks cannot be opened.' }] }
  }
  if (detected.format === 'corrupt') {
    return { ok: false, errors: [{ code: 'corrupt-archive', message: 'The workbook archive is corrupt or incomplete.' }] }
  }
  if (detected.format === 'unsupported') {
    return { ok: false, errors: [{ code: 'unsupported-archive', message: 'This workbook uses an unsupported ZIP64 archive structure.' }] }
  }
  if (detected.format !== 'xlsx') {
    return { ok: false, errors: [{ code: 'not-xlsx', message: 'The file contents are not a supported XLSX workbook. It was not parsed as CSV.' }] }
  }
  if (extension !== '.xlsx') {
    warnings.push('The file contents are XLSX, but the filename does not use the .xlsx extension.')
  }

  const archive = inspectZipArchive(bytes)
  if (!archive.valid) {
    return { ok: false, errors: [{ code: archive.zip64 ? 'unsupported-archive' : 'corrupt-archive', message: archive.reason ?? 'The workbook ZIP structure is invalid.' }] }
  }
  if (archive.encrypted) {
    return { ok: false, errors: [{ code: 'encrypted', message: 'Encrypted or password-protected workbooks cannot be opened.' }] }
  }
  if (archive.entries.length > MAX_XLSX_ARCHIVE_ENTRIES) {
    errors.push({ code: 'too-many-entries', message: 'The workbook contains too many archive entries to inspect safely.' })
  }
  if (archive.expandedBytes > MAX_XLSX_EXPANDED_BYTES) {
    errors.push({ code: 'expanded-size-limit', message: 'The workbook declares more than the 200 MiB expanded-size limit.' })
  }

  const seen = new Set<string>()
  for (const entry of archive.entries) {
    if (!isSafePackagePath(entry.path)) {
      errors.push({ code: 'unsafe-package-path', message: 'The workbook contains an unsafe internal package path.' })
      break
    }
    if (seen.has(entry.path)) {
      errors.push({ code: 'duplicate-package-part', message: 'The workbook contains duplicate internal package paths.' })
      break
    }
    seen.add(entry.path)
    if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
      errors.push({ code: 'unsupported-compression', message: 'The workbook uses an unsupported ZIP compression method.' })
      break
    }
    if (entry.expandedBytes > MAX_XLSX_ENTRY_EXPANDED_BYTES) {
      errors.push({ code: 'entry-size-limit', message: 'A workbook package part exceeds the 50 MiB expanded-size limit.' })
      break
    }
    if (entry.expandedBytes > 0 && entry.compressedBytes === 0) {
      errors.push({ code: 'compression-ratio-limit', message: 'A workbook package part declares an invalid compression ratio.' })
      break
    }
    if (entry.compressedBytes > 0 && entry.expandedBytes / entry.compressedBytes > MAX_XLSX_COMPRESSION_RATIO) {
      errors.push({ code: 'compression-ratio-limit', message: 'A workbook package part exceeds the 200:1 compression-ratio limit.' })
      break
    }
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, archive, warnings }
}


/**
 * Full safe preflight for an XLSX workbook. Every archive entry is streamed through
 * bounded decompression before a metadata or cell-data parser may inspect the file.
 */
export function validateXlsxArchiveContent(input: {
  fileName: string
  bytes: Uint8Array
}): ExcelValidationResult {
  const structural = validateXlsxFile(input)
  if (!structural.ok) return structural
  const expansionError = validateActualArchiveExpansion(input.bytes, structural.archive)
  return expansionError ? { ok: false, errors: [expansionError] } : structural
}
