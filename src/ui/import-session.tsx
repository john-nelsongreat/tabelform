import { useEffect, useMemo, useReducer, type ReactNode } from 'react'

import { importCsv } from '../core/import/import-csv'
import type { Encoding, ImportResult, ImportSettings } from '../core/types'
import {
  ImportSessionContext,
  type ImportSessionValue,
  type SessionSettings,
} from './import-session-context'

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
  result: ImportResult | null
  isReading: boolean
  requestId: number
}

const INITIAL_STATE: State = {
  fileName: '',
  bytes: null,
  sizeBytes: 0,
  settings: DEFAULT_SETTINGS,
  result: null,
  isReading: false,
  requestId: 0,
}

type Action =
  | { type: 'open-file'; fileName: string; bytes: Uint8Array; sizeBytes: number }
  | { type: 'set-delimiter'; delimiter: SessionSettings['delimiter'] }
  | { type: 'set-encoding'; encoding: Encoding }
  | { type: 'set-header-record'; headerRecordIndex: number }
  | { type: 'import-complete'; requestId: number; result: ImportResult }

/**
 * Every input change starts a new request and drops the old result immediately, so the screen
 * never shows a result that belongs to settings the user has already replaced.
 */
function beginImport(state: State, changes: Partial<State>, hasBytes: boolean): State {
  return {
    ...state,
    ...changes,
    result: null,
    isReading: hasBytes,
    requestId: state.requestId + 1,
  }
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'open-file':
      // A new file starts from the default settings. Carrying a manual delimiter or header
      // row over would silently read the new file with values picked for the old one.
      return beginImport(
        state,
        {
          fileName: action.fileName,
          bytes: action.bytes,
          sizeBytes: action.sizeBytes,
          settings: DEFAULT_SETTINGS,
        },
        true,
      )
    case 'set-delimiter':
      return beginImport(
        state,
        { settings: { ...state.settings, delimiter: action.delimiter } },
        state.bytes !== null,
      )
    case 'set-encoding':
      return beginImport(
        state,
        { settings: { ...state.settings, encoding: action.encoding } },
        state.bytes !== null,
      )
    case 'set-header-record':
      return beginImport(
        state,
        { settings: { ...state.settings, headerRecordIndex: action.headerRecordIndex } },
        state.bytes !== null,
      )
    case 'import-complete':
      // A completion from an older request must not replace the current input's result.
      if (action.requestId !== state.requestId) return state
      return { ...state, result: action.result, isReading: false }
  }
}

function toImportSettings(settings: SessionSettings): Partial<ImportSettings> {
  const withDefaults = { encoding: settings.encoding, headerRecordIndex: settings.headerRecordIndex }
  return settings.delimiter === 'auto' ? withDefaults : { ...withDefaults, delimiter: settings.delimiter }
}

export function ImportSessionProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE)
  const { bytes, isReading, requestId, settings } = state

  useEffect(() => {
    if (!isReading || bytes === null) return
    let cancelled = false
    // A macrotask gives the browser a chance to paint the reading status before the
    // synchronous parse takes the main thread.
    const timer = window.setTimeout(() => {
      if (cancelled) return
      const result = importCsv(bytes, toImportSettings(settings))
      dispatch({ type: 'import-complete', requestId, result })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [bytes, isReading, requestId, settings])

  const value = useMemo<ImportSessionValue>(
    () => ({
      fileName: state.fileName,
      bytes: state.bytes,
      sizeBytes: state.sizeBytes,
      settings: state.settings,
      result: state.result,
      importRevision: state.requestId,
      isReading: state.isReading,
      openFile: (fileName, bytes) =>
        dispatch({ type: 'open-file', fileName, bytes, sizeBytes: bytes.byteLength }),
      setDelimiter: (delimiter) => dispatch({ type: 'set-delimiter', delimiter }),
      setEncoding: (encoding) => dispatch({ type: 'set-encoding', encoding }),
      setHeaderRecordIndex: (headerRecordIndex) =>
        dispatch({ type: 'set-header-record', headerRecordIndex }),
    }),
    [state],
  )

  return <ImportSessionContext.Provider value={value}>{children}</ImportSessionContext.Provider>
}
