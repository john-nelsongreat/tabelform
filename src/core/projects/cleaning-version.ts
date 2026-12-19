import packageJson from '../../../package.json'
import { OPERATION_SCHEMA_VERSION, type Operation } from '../schemas/operations'
import type { ImportSettings } from '../types'
import type { ProjectImportSettings } from './model'

/**
 * Recorded with every cleaning operation so a version can be audited later.
 * Kept in sync with package.json rather than duplicated by hand.
 */
export const TABELFORM_SOFTWARE_VERSION: string = packageJson.version

export interface CleaningOperationLogEntry {
  type: string
  parametersJson: string
  softwareVersion: string
  schemaVersion: number
}

/**
 * The operation list is the provenance, so its order and every parameter are preserved.
 * `type` is stored in its own column; `parametersJson` carries only that operation's settings.
 */
export function cleaningOperationLog(
  operations: readonly Operation[],
): CleaningOperationLogEntry[] {
  return operations.map((operation) => {
    const { type, ...parameters } = operation
    return {
      type,
      parametersJson: JSON.stringify(parameters),
      softwareVersion: TABELFORM_SOFTWARE_VERSION,
      schemaVersion: OPERATION_SCHEMA_VERSION,
    }
  })
}

/**
 * A saved cleaned result is always serialized as UTF-8 with its header on the first record.
 * The delimiter is inherited from the import that produced the data; the original settings
 * remain attached to the source-reference version and are never rewritten.
 */
export function snapshotImportSettings(settings: ImportSettings): ProjectImportSettings {
  return {
    delimiter: settings.delimiter,
    encoding: 'utf-8',
    headerRecordIndex: 1,
  }
}
