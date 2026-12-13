import { useCallback, useEffect, useMemo, useReducer, type ReactNode } from 'react'

import { isExcelRequestCancelled } from '../../compute/excel-engine'
import { nextRevision } from '../../compute/revisions'
import type { ExcelWorksheetExtractionResult } from '../../core/excel/extract'
import type { ExcelWorkbookInspectionResult } from '../../core/excel/inspect'
import type { ExcelWorkbook, ExcelWorksheet } from '../../core/excel/model'
import { useExcelEngine } from './excel-engine-context'
import {
  ExcelSessionContext,
  type ExcelSessionError,
  type ExcelSessionValue,
} from './excel-session-context'

type Inspection = Extract<ExcelWorkbookInspectionResult, { ok: true }>

interface State {
  phase: ExcelSessionValue['phase']
  fileName: string
  bytes: Uint8Array | null
  sizeBytes: number
  workbookRevision: number | null
  workbookId: string | null
  sourceFileId: string | null
  workbook: ExcelWorkbook | null
  worksheets: readonly ExcelWorksheet[]
  inspectionWarnings: readonly string[]
  selectedWorksheetId: string | null
  headerRowIndex: number
  selectionRevision: number | null
  extraction: ExcelWorksheetExtractionResult | null
  error: ExcelSessionError | null
}

const INITIAL_STATE: State = {
  phase: 'idle',
  fileName: '',
  bytes: null,
  sizeBytes: 0,
  workbookRevision: null,
  workbookId: null,
  sourceFileId: null,
  workbook: null,
  worksheets: [],
  inspectionWarnings: [],
  selectedWorksheetId: null,
  headerRowIndex: 1,
  selectionRevision: null,
  extraction: null,
  error: null,
}

type Action =
  | {
      type: 'inspect-start'
      fileName: string
      bytes: Uint8Array
      sizeBytes: number
      revision: number
    }
  | {
      type: 'inspect-complete'
      revision: number
      outcome: Inspection
      extractionRevision: number
    }
  | {
      type: 'inspect-failed'
      revision: number
      kind: 'inspection' | 'engine'
      message: string
      details: readonly string[]
    }
  | { type: 'select-worksheet'; worksheetId: string; extractionRevision: number }
  | { type: 'set-header-row'; headerRowIndex: number; extractionRevision: number }
  | {
      type: 'extract-complete'
      revision: number
      result: ExcelWorksheetExtractionResult
    }
  | {
      type: 'extract-failed'
      revision: number
      kind: 'extraction' | 'engine'
      message: string
      details: readonly string[]
    }

function beginExtraction(
  state: State,
  selection: { worksheetId: string; headerRowIndex: number },
  extractionRevision: number,
): State {
  return {
    ...state,
    phase: 'extracting',
    selectedWorksheetId: selection.worksheetId,
    headerRowIndex: selection.headerRowIndex,
    selectionRevision: extractionRevision,
    extraction: null,
    error: null,
  }
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'inspect-start': {
      return {
        ...INITIAL_STATE,
        phase: 'inspecting',
        fileName: action.fileName,
        bytes: action.bytes,
        sizeBytes: action.sizeBytes,
        workbookRevision: action.revision,
        workbookId: `excel-workbook-${action.revision}`,
        sourceFileId: `excel-source-${action.revision}`,
      }
    }

    case 'inspect-complete': {
      if (action.revision !== state.workbookRevision) return state
      const firstSelected =
        action.outcome.worksheets.find((worksheet) => worksheet.visibility === 'visible') ??
        action.outcome.worksheets[0]
      if (firstSelected === undefined) {
        return {
          ...state,
          phase: 'failed',
          error: {
            kind: 'inspection',
            message: 'The workbook contains no worksheets that can be previewed.',
            details: [],
          },
        }
      }
      return beginExtraction(
        {
          ...state,
          workbook: action.outcome.workbook,
          worksheets: action.outcome.worksheets,
          inspectionWarnings: action.outcome.warnings,
        },
        { worksheetId: firstSelected.id, headerRowIndex: 1 },
        action.extractionRevision,
      )
    }

    case 'inspect-failed':
      if (action.revision !== state.workbookRevision) return state
      return {
        ...state,
        phase: 'failed',
        workbook: null,
        worksheets: [],
        inspectionWarnings: [],
        selectedWorksheetId: null,
        selectionRevision: null,
        extraction: null,
        error: {
          kind: action.kind,
          message: action.message,
          details: action.details,
        },
      }

    case 'select-worksheet':
      if (state.worksheets.every((worksheet) => worksheet.id !== action.worksheetId)) {
        return state
      }
      return beginExtraction(
        state,
        { worksheetId: action.worksheetId, headerRowIndex: 1 },
        action.extractionRevision,
      )

    case 'set-header-row':
      if (
        state.selectedWorksheetId === null ||
        !Number.isInteger(action.headerRowIndex) ||
        action.headerRowIndex < 1
      ) {
        return state
      }
      return beginExtraction(
        state,
        {
          worksheetId: state.selectedWorksheetId,
          headerRowIndex: action.headerRowIndex,
        },
        action.extractionRevision,
      )

    case 'extract-complete':
      if (action.revision !== state.selectionRevision) return state
      if (action.result.ok) {
        return {
          ...state,
          phase: 'ready',
          extraction: action.result,
          error: null,
        }
      }
      return {
        ...state,
        phase: 'failed',
        extraction: null,
        error: {
          kind: 'extraction',
          message: 'The selected worksheet could not be previewed safely.',
          details: action.result.errors.map((error) => error.message),
        },
      }

    case 'extract-failed':
      if (action.revision !== state.selectionRevision) return state
      return {
        ...state,
        phase: 'failed',
        extraction: null,
        error: {
          kind: action.kind,
          message: action.message,
          details: action.details,
        },
      }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function ExcelSessionProvider({ children }: { children: ReactNode }) {
  const engine = useExcelEngine()
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE)
  const {
    phase,
    bytes,
    workbookRevision,
    workbookId,
    sourceFileId,
    fileName,
    selectedWorksheetId,
    headerRowIndex,
    selectionRevision,
  } = state

  // Inspection always runs in the dedicated Worker. A macrotask lets the status paint.
  useEffect(() => {
    if (
      phase !== 'inspecting' ||
      bytes === null ||
      workbookRevision === null ||
      workbookId === null ||
      sourceFileId === null
    ) {
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void engine
        .inspect({
          revision: workbookRevision,
          workbookId,
          sourceFileId,
          fileName,
          bytes,
        })
        .then(
          (outcome) => {
            if (cancelled) return
            if (outcome.ok) {
              dispatch({
                type: 'inspect-complete',
                revision: workbookRevision,
                outcome,
                extractionRevision: nextRevision(),
              })
            } else {
              dispatch({
                type: 'inspect-failed',
                revision: workbookRevision,
                kind: 'inspection',
                message: 'The workbook could not be inspected safely.',
                details: outcome.errors.map((error) => error.message),
              })
            }
          },
          (error: unknown) => {
            if (cancelled) return
            dispatch({
              type: 'inspect-failed',
              revision: workbookRevision,
              kind: 'engine',
              message: 'The Excel background worker could not inspect the workbook.',
              details: [errorMessage(error)],
            })
          },
        )
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [bytes, engine, fileName, phase, sourceFileId, workbookId, workbookRevision])

  // Extraction is a separate Worker request after inspection. Its selection revision
  // makes a late response from an older sheet or header choice unstateable.
  useEffect(() => {
    if (
      phase !== 'extracting' ||
      selectionRevision === null ||
      workbookRevision === null ||
      workbookId === null ||
      selectedWorksheetId === null
    ) {
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void engine
        .extract({
          workbookRevision,
          revision: selectionRevision,
          workbookId,
          datasetId: `excel-dataset-${selectionRevision}`,
          worksheetId: selectedWorksheetId,
          headerRowIndex,
        })
        .then(
          (result) => {
            if (!cancelled) {
              dispatch({ type: 'extract-complete', revision: selectionRevision, result })
            }
          },
          (error: unknown) => {
            if (cancelled || isExcelRequestCancelled(error)) return
            dispatch({
              type: 'extract-failed',
              revision: selectionRevision,
              kind: 'engine',
              message: 'The Excel background worker could not preview the selected worksheet.',
              details: [errorMessage(error)],
            })
          },
        )
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    engine,
    headerRowIndex,
    phase,
    selectedWorksheetId,
    selectionRevision,
    workbookId,
    workbookRevision,
  ])

  // Leaving the screen abandons in-flight Worker work. No main-thread parse exists.
  useEffect(() => () => engine.cancelPending(), [engine])

  const openFile = useCallback(
    (nextFileName: string, fileBytes: Uint8Array) => {
      engine.cancelPending()
      dispatch({
        type: 'inspect-start',
        fileName: nextFileName,
        bytes: fileBytes,
        sizeBytes: fileBytes.byteLength,
        revision: nextRevision(),
      })
    },
    [engine],
  )

  const retryInspection = useCallback(() => {
    if (state.bytes === null) return
    engine.cancelPending()
    dispatch({
      type: 'inspect-start',
      fileName: state.fileName,
      bytes: state.bytes,
      sizeBytes: state.sizeBytes,
      revision: nextRevision(),
    })
  }, [engine, state.bytes, state.fileName, state.sizeBytes])

  const selectWorksheet = useCallback((worksheetId: string) => {
    dispatch({
      type: 'select-worksheet',
      worksheetId,
      extractionRevision: nextRevision(),
    })
  }, [])

  const setHeaderRowIndex = useCallback((nextHeaderRowIndex: number) => {
    dispatch({
      type: 'set-header-row',
      headerRowIndex: nextHeaderRowIndex,
      extractionRevision: nextRevision(),
    })
  }, [])

  const value = useMemo<ExcelSessionValue>(
    () => ({
      phase: state.phase,
      fileName: state.fileName,
      bytes: state.bytes,
      sizeBytes: state.sizeBytes,
      workbook: state.workbook,
      worksheets: state.worksheets,
      inspectionWarnings: state.inspectionWarnings,
      selectedWorksheetId: state.selectedWorksheetId,
      headerRowIndex: state.headerRowIndex,
      extraction: state.extraction,
      error: state.error,
      isBusy: state.phase === 'inspecting' || state.phase === 'extracting',
      openFile,
      selectWorksheet,
      setHeaderRowIndex,
      retryInspection,
    }),
    [
      openFile,
      retryInspection,
      selectWorksheet,
      setHeaderRowIndex,
      state.bytes,
      state.error,
      state.extraction,
      state.fileName,
      state.headerRowIndex,
      state.inspectionWarnings,
      state.phase,
      state.selectedWorksheetId,
      state.sizeBytes,
      state.workbook,
      state.worksheets,
    ],
  )

  return <ExcelSessionContext.Provider value={value}>{children}</ExcelSessionContext.Provider>
}
