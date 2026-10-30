import { createContext, useContext, useMemo, useReducer, type ReactNode } from 'react'

import { importCsv } from '../core/import/import-csv'
import type { Delimiter, Encoding, ImportResult, ImportSettings } from '../core/types'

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
  /** Derived from the retained bytes plus the settings, so it can never be stale. */
  result: ImportResult | null
  openFile: (fileName: string, bytes: Uint8Array) => void
  setDelimiter: (delimiter: SessionSettings['delimiter']) => void
  setEncoding: (encoding: Encoding) => void
  setHeaderRecordIndex: (headerRecordIndex: number) => void
}

const DEFAULT_SETTINGS: SessionSettings = {
  delimiter: 'auto',
  encoding: 'utf-8',
  headerRecordIndex: 1,
}

interface State {
  fileName: string
  bytes: Uint8Array | null
  sizeBytes: number
  settings: SessionSettings
}

const INITIAL_STATE: State = { fileName: '', bytes: null, sizeBytes: 0, settings: DEFAULT_SETTINGS }

type Action =
  | { type: 'open-file'; fileName: string; bytes: Uint8Array; sizeBytes: number }
  | { type: 'set-delimiter'; delimiter: SessionSettings['delimiter'] }
  | { type: 'set-encoding'; encoding: Encoding }
  | { type: 'set-header-record'; headerRecordIndex: number }

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'open-file':
      // A new file starts from the default settings. Carrying a manual delimiter or header
      // row over would silently read the new file with values picked for the old one.
      return {
        fileName: action.fileName,
        bytes: action.bytes,
        sizeBytes: action.sizeBytes,
        settings: DEFAULT_SETTINGS,
      }
    case 'set-delimiter':
      return { ...state, settings: { ...state.settings, delimiter: action.delimiter } }
    case 'set-encoding':
      return { ...state, settings: { ...state.settings, encoding: action.encoding } }
    case 'set-header-record':
      return { ...state, settings: { ...state.settings, headerRecordIndex: action.headerRecordIndex } }
  }
}

function toImportSettings(settings: SessionSettings): Partial<ImportSettings> {
  const withDefaults = { encoding: settings.encoding, headerRecordIndex: settings.headerRecordIndex }
  return settings.delimiter === 'auto' ? withDefaults : { ...withDefaults, delimiter: settings.delimiter }
}

const ImportSessionContext = createContext<ImportSessionValue | null>(null)

export function ImportSessionProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE)

  const result = useMemo(
    () => (state.bytes === null ? null : importCsv(state.bytes, toImportSettings(state.settings))),
    [state.bytes, state.settings],
  )

  const value = useMemo<ImportSessionValue>(
    () => ({
      fileName: state.fileName,
      bytes: state.bytes,
      sizeBytes: state.sizeBytes,
      settings: state.settings,
      result,
      openFile: (fileName, bytes) =>
        dispatch({ type: 'open-file', fileName, bytes, sizeBytes: bytes.byteLength }),
      setDelimiter: (delimiter) => dispatch({ type: 'set-delimiter', delimiter }),
      setEncoding: (encoding) => dispatch({ type: 'set-encoding', encoding }),
      setHeaderRecordIndex: (headerRecordIndex) =>
        dispatch({ type: 'set-header-record', headerRecordIndex }),
    }),
    [state, result],
  )

  return <ImportSessionContext.Provider value={value}>{children}</ImportSessionContext.Provider>
}

export function useImportSession(): ImportSessionValue {
  const value = useContext(ImportSessionContext)
  if (value === null) {
    throw new Error('useImportSession must be used inside an ImportSessionProvider')
  }
  return value
}
