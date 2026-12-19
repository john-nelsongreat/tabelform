import type { ImportError, ImportWarning } from '../types.ts'

// BEHAVIOR §2 states the limits in MB; this implementation reads them as MiB (1024-based),
// which is stricter than decimal MB.
export const WARN_FILE_BYTES = 20 * 1024 * 1024
export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const WARN_RECORD_COUNT = 200_000
export const MAX_RECORD_COUNT = 500_000

export interface LimitCheck {
  warnings: ImportWarning[]
  errors: ImportError[]
}

export function evaluateByteLimits(byteLength: number): LimitCheck {
  if (byteLength > MAX_FILE_BYTES) {
    return {
      warnings: [],
      errors: [
        {
          code: 'file-too-large',
          message:
            'The file is larger than the 50 MiB limit. Split it and try again; nothing was imported.',
        },
      ],
    }
  }
  if (byteLength > WARN_FILE_BYTES) {
    return {
      warnings: [
        {
          code: 'large-file',
          message: 'The file is larger than 20 MiB; parsing and cleaning may be slow.',
        },
      ],
      errors: [],
    }
  }
  return { warnings: [], errors: [] }
}

export function evaluateRowLimits(recordCount: number): LimitCheck {
  if (recordCount > MAX_RECORD_COUNT) {
    return {
      warnings: [],
      errors: [
        {
          code: 'too-many-rows',
          message: `The file has ${recordCount} records, above the 500,000-row limit. Nothing was imported.`,
        },
      ],
    }
  }
  if (recordCount > WARN_RECORD_COUNT) {
    return {
      warnings: [
        {
          code: 'many-rows',
          message: `The file has ${recordCount} records, above the 200,000-row warning threshold.`,
        },
      ],
      errors: [],
    }
  }
  return { warnings: [], errors: [] }
}
