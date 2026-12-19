import { createContext, useContext } from 'react'

import type { ExcelWorksheetExtractionResult } from '../../core/excel/extract'
import type { ExcelWorkbookInspectionResult } from '../../core/excel/inspect'
import type {
  ExcelWorksheetDatasetProjection,
  ExcelWorkbook,
  ExcelWorksheet,
} from '../../core/excel/model'
import type {
  ExcelWorksheetOperation,
  ExcelWorksheetOperationPreview,
  ExcelWorksheetOperationReport,
} from '../../core/excel/operations'
import type { DatasetView } from '../../core/types'

export type ExcelSessionPhase = 'idle' | 'inspecting' | 'ready' | 'failed'

export type ExcelWorksheetExtractionStatus = 'extracting' | 'ready' | 'failed'

export interface ExcelSessionError {
  kind: 'inspection' | 'extraction' | 'engine'
  message: string
  details: readonly string[]
}

/**
 * One selected worksheet. It owns its header choice, extraction state and independent
 * DatasetView; selected worksheets are never concatenated into one dataset.
 */
export interface ExcelSelectedWorksheet {
  worksheet: ExcelWorksheet
  headerRowIndex: number
  status: ExcelWorksheetExtractionStatus
  /** Present only after a successful extraction for this worksheet revision. */
  extraction: Extract<ExcelWorksheetExtractionResult, { ok: true }> | null
  /** The independent view for this worksheet, or null while extraction is pending/failed. */
  dataset: DatasetView | null
  operations: ExcelSelectedWorksheetOperations
  error: ExcelSessionError | null
}

export interface ExcelWorksheetOperationHistoryEntry {
  operation: ExcelWorksheetOperation
  report: ExcelWorksheetOperationReport
  workbookId: string
  worksheetId: string
  sourceRevision: number
  resultingVersion: number
}

export interface ExcelSelectedWorksheetOperations {
  projection: ExcelWorksheetDatasetProjection | null
  history: readonly ExcelWorksheetOperationHistoryEntry[]
  historyCursor: number
  version: number
  pendingPreview: ExcelWorksheetOperationPreview | null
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
  /** Selected worksheets in selection order, each with its own extraction result. */
  selectedWorksheets: readonly ExcelSelectedWorksheet[]
  /** The worksheet currently shown in the preview panel. */
  activeWorksheet: ExcelSelectedWorksheet | null
  /** Inspection or fatal Worker error. Worksheet extraction errors live on the selection. */
  error: ExcelSessionError | null
  isBusy: boolean
  openFile: (fileName: string, bytes: Uint8Array) => void
  /** Commits a file only after its workbook package has passed inspection. */
  openValidatedFile: (fileName: string, bytes: Uint8Array, revision: number, outcome: Extract<ExcelWorkbookInspectionResult, { ok: true }>) => void
  selectWorksheet: (worksheetId: string, selected: boolean) => void
  previewWorksheet: (worksheetId: string) => void
  setHeaderRowIndex: (worksheetId: string, headerRowIndex: number) => void
  /** Re-runs extraction for one selected worksheet with its current header row. */
  retryWorksheet: (worksheetId: string) => void
  restoreSelection: (worksheets: readonly { worksheetId: string; headerRowIndex: number }[]) => void
  /** Restarts full inspection after a Worker failure without discarding the file. */
  retryInspection: () => void
  setOperationPreview: (worksheetId: string, expectedVersion: number, preview: ExcelWorksheetOperationPreview) => void
  confirmOperation: (worksheetId: string, expectedVersion: number) => void
  cancelOperationPreview: (worksheetId: string) => void
  undoOperation: (worksheetId: string) => void
  redoOperation: (worksheetId: string) => void
  resetOperations: (worksheetId: string) => void
}

export const ExcelSessionContext = createContext<ExcelSessionValue | null>(null)

export function useExcelSession(): ExcelSessionValue {
  const value = useContext(ExcelSessionContext)
  if (value === null) {
    throw new Error('useExcelSession must be used inside an ExcelSessionProvider')
  }
  return value
}
