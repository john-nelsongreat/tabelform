import { createContext, useContext } from 'react'

import type { Delimiter, Encoding, ImportResult } from '../core/types'

/**
 * What the user has chosen in the import screen. `delimiter: 'auto'` means no override, so
 * the core keeps guessing; the other two always have a value because the selects show one.
 */
export interface SessionSettings {
  delimiter: Delimiter | 'auto'
  encoding: Encoding
  headerRecordIndex: number
}

export interface ImportSessionValue {
  fileName: string
  /** The uploaded bytes, kept for re-import and for the original-file download. Never mutated. */
  bytes: Uint8Array | null
  sizeBytes: number
  settings: SessionSettings
  /** Null while no file is open or while an import is running; never a stale result. */
  result: ImportResult | null
  /**
   * Increments whenever the imported data may change: a new file or a changed setting.
   * Derived state (such as cleaning steps) uses it to notice that its source was replaced.
   */
  importRevision: number
  /** True from the moment an input change is accepted until its result is committed. */
  isReading: boolean
  /** Set when the compute engine itself failed; the import did not produce a result. */
  engineError: string | null
  openFile: (fileName: string, bytes: Uint8Array) => void
  setDelimiter: (delimiter: SessionSettings['delimiter']) => void
  setEncoding: (encoding: Encoding) => void
  setHeaderRecordIndex: (headerRecordIndex: number) => void
}

export const ImportSessionContext = createContext<ImportSessionValue | null>(null)

export function useImportSession(): ImportSessionValue {
  const value = useContext(ImportSessionContext)
  if (value === null) {
    throw new Error('useImportSession must be used inside an ImportSessionProvider')
  }
  return value
}
