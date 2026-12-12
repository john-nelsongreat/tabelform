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
  if (decoded.includes('\\') || decoded.includes('\0') || decoded.startsWith('/')) return false
  const segments = decoded.split('/')
  if (segments.some((segment) => segment === '.' || segment === '..')) return false
  return !decoded.includes('://')
}

/**
 * B5.2 preflight for an XLSX upload. This validates the ZIP container and declared
 * central-directory budgets only; it does not inflate XML, resolve relationships or
 * establish that a workbook is semantically valid. A parser must enforce actual
 * decompression limits and XML entity policy before reading any part.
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
