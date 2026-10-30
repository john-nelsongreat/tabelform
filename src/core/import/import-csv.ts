import type { ImportResult, ImportSettings, ImportWarning } from '../types.ts'
import { buildDataset } from './dataset.ts'
import { decodeBytes } from './decode.ts'
import { evaluateByteLimits, evaluateRowLimits } from './limits.ts'
import { detectDelimiter, isSingleColumnText, parseCsv } from './parse.ts'

const DEFAULT_ENCODING = 'utf-8'
const DEFAULT_HEADER_RECORD_INDEX = 1

export function importCsv(
  bytes: Uint8Array,
  partialSettings: Partial<ImportSettings> = {},
): ImportResult {
  const byteLimits = evaluateByteLimits(bytes.byteLength)
  if (byteLimits.errors.length > 0) {
    return { ok: false, errors: byteLimits.errors }
  }

  const headerRecordIndex = partialSettings.headerRecordIndex ?? DEFAULT_HEADER_RECORD_INDEX
  if (!Number.isInteger(headerRecordIndex) || headerRecordIndex < 1) {
    return {
      ok: false,
      errors: [
        {
          code: 'header-row-out-of-range',
          message: 'The header record index must be a whole number of 1 or more.',
        },
      ],
    }
  }

  const encoding = partialSettings.encoding ?? DEFAULT_ENCODING
  const decoded = decodeBytes(bytes, encoding)

  const delimiterResolution =
    partialSettings.delimiter === undefined
      ? detectDelimiter(decoded.text)
      : { delimiter: partialSettings.delimiter, source: 'override' as const }

  const parsed = parseCsv(decoded.text, delimiterResolution.delimiter)
  if (parsed.errors.length > 0) {
    return { ok: false, errors: parsed.errors }
  }

  if (parsed.records.length === 0) {
    return {
      ok: false,
      errors: [{ code: 'empty-file', message: 'The file contains no CSV records.' }],
    }
  }

  if (headerRecordIndex > parsed.records.length) {
    return {
      ok: false,
      errors: [
        {
          code: 'header-row-out-of-range',
          message:
            `Header record ${headerRecordIndex} does not exist; ` +
            `the file has ${parsed.records.length} record(s).`,
        },
      ],
    }
  }

  const rowLimits = evaluateRowLimits(parsed.records.length)
  if (rowLimits.errors.length > 0) {
    return { ok: false, errors: rowLimits.errors }
  }

  const built = buildDataset(parsed.records, headerRecordIndex)

  const warnings: ImportWarning[] = [...byteLimits.warnings, ...decoded.warnings]
  // A fallback is only worth reporting when a delimiter the user could have meant is present
  // but the guess could not decide on it. A file with no candidate character at all is
  // genuinely one column, so `delimiterSource` stays 'fallback' without a warning.
  if (delimiterResolution.source === 'fallback' && !isSingleColumnText(decoded.text)) {
    warnings.push({
      code: 'delimiter-undetectable',
      message:
        'Could not detect a delimiter; using ",". Choose a delimiter manually if the columns look wrong.',
    })
  }
  warnings.push(...rowLimits.warnings, ...built.warnings)

  return {
    ok: true,
    dataset: built.dataset,
    warnings,
    settingsUsed: {
      delimiter: delimiterResolution.delimiter,
      encoding,
      headerRecordIndex,
    },
    detected: {
      delimiter: delimiterResolution.delimiter,
      delimiterSource: delimiterResolution.source,
    },
    ignoredRecords: built.ignoredRecords,
  }
}
