import { createContext, useContext } from 'react'

import type { ExcelWorksheetExtractionResult } from '../../core/excel/extract'
import type { ExcelWorkbook, ExcelWorksheet } from '../../core/excel/model'

export type ExcelSessionPhase = 'idle' | 'inspecting' | 'extracting' | 'ready' | 'failed'

export interface ExcelSessionError {
  kind: 'inspection' | 'extraction' | 'engine'
  message: string
  details: readonly string[]
}

export interface ExcelSessionValue {
  phase: ExcelSessionPhase
  fileName: string
  /** The immutable uploaded bytes, retained for retries and the original-file download. */
  bytes: Uint8Array | null
  sizeBytes: number
  workbook: ExcelWorkbook | null
  worksheets: readonly ExcelWorksheet[]
  inspectionWarnings: readonly string[]
  selectedWorksheetId: string | null
  headerRowIndex: number
  /** Null while extraction is running or after an error; never a stale projection. */
  extraction: ExcelWorksheetExtractionResult | null
  error: ExcelSessionError | null
  isBusy: boolean
  openFile: (fileName: string, bytes: Uint8Array) => void
  selectWorksheet: (worksheetId: string) => void
  setHeaderRowIndex: (headerRowIndex: number) => void
  /** Restarts full inspection after a Worker failure without discarding the file. */
  retryInspection: () => void
}

export const ExcelSessionContext = createContext<ExcelSessionValue | null>(null)

export function useExcelSession(): ExcelSessionValue {
  const value = useContext(ExcelSessionContext)
  if (value === null) {
    throw new Error('useExcelSession must be used inside an ExcelSessionProvider')
  }
  return value
}
