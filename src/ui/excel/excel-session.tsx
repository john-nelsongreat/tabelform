import { useCallback, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'

import { isExcelRequestCancelled } from '../../compute/excel-engine'
import { nextRevision } from '../../compute/revisions'
import type { ExcelWorksheetExtractionResult } from '../../core/excel/extract'
import type { ExcelWorkbookInspectionResult } from '../../core/excel/inspect'
import type { ExcelWorksheetDatasetProjection, ExcelWorkbook, ExcelWorksheet } from '../../core/excel/model'
import { applyExcelWorksheetOperation } from '../../core/excel/operations'
import { useExcelEngine } from './excel-engine-context'
import {
  ExcelSessionContext,
  type ExcelSelectedWorksheet,
  type ExcelSelectedWorksheetOperations,
  type ExcelWorksheetOperationHistoryEntry,
  type ExcelSessionError,
  type ExcelSessionValue,
  type ExcelWorksheetExtractionStatus,
} from './excel-session-context'

type Inspection = Extract<ExcelWorkbookInspectionResult, { ok: true }>
type SuccessfulExtraction = Extract<ExcelWorksheetExtractionResult, { ok: true }>

interface WorksheetSelectionState {
  worksheetId: string
  headerRowIndex: number
  status: ExcelWorksheetExtractionStatus
  requestRevision: number
  extraction: SuccessfulExtraction | null
  operations: ExcelSelectedWorksheetOperations
  error: ExcelSessionError | null
}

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
  selections: readonly WorksheetSelectionState[]
  activeWorksheetId: string | null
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
  selections: [],
  activeWorksheetId: null,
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
      type: 'open-validated-file'
      fileName: string
      bytes: Uint8Array
      sizeBytes: number
      revision: number
      extractionRevision: number
      outcome: Inspection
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
  | {
      type: 'select-worksheet'
      worksheetId: string
      selected: boolean
      extractionRevision: number
    }
  | { type: 'preview-worksheet'; worksheetId: string }
  | {
      type: 'set-header-row'
      worksheetId: string
      headerRowIndex: number
      extractionRevision: number
    }
  | {
      type: 'retry-extraction'
      worksheetId: string
      extractionRevision: number
    }
  | {
      type: 'restore-selections'
      selections: Array<{ worksheetId: string; headerRowIndex: number; requestRevision: number }>
    }
  | {
      type: 'extract-complete'
      workbookRevision: number
      worksheetId: string
      revision: number
      result: ExcelWorksheetExtractionResult
    }
  | {
      type: 'extract-failed'
      workbookRevision: number
      worksheetId: string
      revision: number
      kind: 'extraction' | 'engine'
      message: string
      details: readonly string[]
    }
  | {
      type: 'set-operation-preview'
      worksheetId: string
      expectedVersion: number
      preview: NonNullable<ExcelSelectedWorksheetOperations['pendingPreview']>
    }
  | { type: 'confirm-operation'; worksheetId: string; expectedVersion: number }
  | { type: 'cancel-operation-preview'; worksheetId: string }
  | { type: 'undo-operation'; worksheetId: string }
  | { type: 'redo-operation'; worksheetId: string }
  | { type: 'reset-operations'; worksheetId: string }

function newSelection(
  worksheetId: string,
  headerRowIndex: number,
  requestRevision: number,
): WorksheetSelectionState {
  return {
    worksheetId,
    headerRowIndex,
    status: 'extracting',
    requestRevision,
    extraction: null,
    operations: {
      projection: null,
      history: [],
      historyCursor: 0,
      version: 0,
      pendingPreview: null,
    },
    error: null,
  }
}

function replaceSelection(
  state: State,
  worksheetId: string,
  update: (selection: WorksheetSelectionState) => WorksheetSelectionState,
): State {
  let changed = false
  const selections = state.selections.map((selection) => {
    if (selection.worksheetId !== worksheetId) return selection
    const next = update(selection)
    if (next !== selection) changed = true
    return next
  })
  return changed ? { ...state, selections } : state
}

const MAX_EXCEL_OPERATION_HISTORY = 50

function replayOperationHistory(
  base: ExcelWorksheetDatasetProjection,
  history: readonly ExcelWorksheetOperationHistoryEntry[],
  count: number,
  workbook: ExcelWorkbook,
  worksheet: ExcelWorksheet,
): ExcelWorksheetDatasetProjection | null {
  let projection = base
  for (const entry of history.slice(0, count)) {
    const result = applyExcelWorksheetOperation(projection, entry.operation, workbook, worksheet)
    if (!result.ok) return null
    projection = result.projection
  }
  return projection
}

function emptyOperations(): ExcelSelectedWorksheetOperations {
  return {
    projection: null,
    history: [],
    historyCursor: 0,
    version: 0,
    pendingPreview: null,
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

    case 'open-validated-file': {
      const firstSelected =
        action.outcome.worksheets.find((worksheet) => worksheet.visibility === 'visible') ??
        action.outcome.worksheets[0]
      if (firstSelected === undefined) {
        return {
          ...INITIAL_STATE,
          phase: 'failed',
          fileName: action.fileName,
          bytes: action.bytes,
          sizeBytes: action.sizeBytes,
          workbookRevision: action.revision,
          workbookId: `excel-workbook-${action.revision}`,
          sourceFileId: `excel-source-${action.revision}`,
          workbook: action.outcome.workbook,
          inspectionWarnings: action.outcome.warnings,
          error: {
            kind: 'inspection',
            message: 'The workbook contains no worksheets that can be previewed.',
            details: [],
          },
        }
      }
      return {
        ...INITIAL_STATE,
        phase: 'ready',
        fileName: action.fileName,
        bytes: action.bytes,
        sizeBytes: action.sizeBytes,
        workbookRevision: action.revision,
        workbookId: `excel-workbook-${action.revision}`,
        sourceFileId: `excel-source-${action.revision}`,
        workbook: action.outcome.workbook,
        worksheets: action.outcome.worksheets,
        inspectionWarnings: action.outcome.warnings,
        selections: [newSelection(firstSelected.id, 1, action.extractionRevision)],
        activeWorksheetId: firstSelected.id,
        error: null,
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
          workbook: action.outcome.workbook,
          worksheets: [],
          inspectionWarnings: action.outcome.warnings,
          selections: [],
          activeWorksheetId: null,
          error: {
            kind: 'inspection',
            message: 'The workbook contains no worksheets that can be previewed.',
            details: [],
          },
        }
      }
      return {
        ...state,
        phase: 'ready',
        workbook: action.outcome.workbook,
        worksheets: action.outcome.worksheets,
        inspectionWarnings: action.outcome.warnings,
        selections: [
          newSelection(firstSelected.id, 1, action.extractionRevision),
        ],
        activeWorksheetId: firstSelected.id,
        error: null,
      }
    }

    case 'inspect-failed':
      if (action.revision !== state.workbookRevision) return state
      return {
        ...state,
        phase: 'failed',
        workbook: null,
        worksheets: [],
        inspectionWarnings: [],
        selections: [],
        activeWorksheetId: null,
        error: {
          kind: action.kind,
          message: action.message,
          details: action.details,
        },
      }

    case 'select-worksheet': {
      if (state.worksheets.every((worksheet) => worksheet.id !== action.worksheetId)) {
        return state
      }
      const index = state.selections.findIndex(
        (selection) => selection.worksheetId === action.worksheetId,
      )
      if (action.selected) {
        if (index >= 0) return state
        return {
          ...state,
          phase: 'ready',
          selections: [
            ...state.selections,
            newSelection(action.worksheetId, 1, action.extractionRevision),
          ],
          activeWorksheetId: action.worksheetId,
        }
      }
      if (index < 0) return state
      const selections = state.selections.filter(
        (selection) => selection.worksheetId !== action.worksheetId,
      )
      if (state.activeWorksheetId !== action.worksheetId) {
        return { ...state, selections }
      }
      const nextActive =
        selections[Math.min(index, selections.length - 1)]?.worksheetId ?? null
      return { ...state, selections, activeWorksheetId: nextActive }
    }

    case 'preview-worksheet':
      if (
        state.selections.every((selection) => selection.worksheetId !== action.worksheetId)
      ) {
        return state
      }
      return { ...state, activeWorksheetId: action.worksheetId }

    case 'set-header-row': {
      if (!Number.isInteger(action.headerRowIndex) || action.headerRowIndex < 1) return state
      const selection = state.selections.find(
        (candidate) => candidate.worksheetId === action.worksheetId,
      )
      if (selection === undefined || selection.headerRowIndex === action.headerRowIndex) {
        return state
      }
      return replaceSelection(state, action.worksheetId, (current) => ({
        ...current,
        headerRowIndex: action.headerRowIndex,
        status: 'extracting',
        requestRevision: action.extractionRevision,
        extraction: null,
        operations: { ...emptyOperations(), version: current.operations.version + 1 },
        error: null,
      }))
    }

    case 'retry-extraction': {
      const selection = state.selections.find(
        (candidate) => candidate.worksheetId === action.worksheetId,
      )
      if (selection === undefined) return state
      return replaceSelection(state, action.worksheetId, (current) => ({
        ...current,
        status: 'extracting',
        requestRevision: action.extractionRevision,
        extraction: null,
        operations: { ...emptyOperations(), version: current.operations.version + 1 },
        error: null,
      }))
    }

    case 'restore-selections': {
      if (state.phase !== 'ready' || action.selections.length === 0) return state
      const available = new Set(state.worksheets.map((worksheet) => worksheet.id))
      if (
        new Set(action.selections.map((selection) => selection.worksheetId)).size !== action.selections.length
        || action.selections.some((selection) => (
          !available.has(selection.worksheetId)
          || !Number.isInteger(selection.headerRowIndex)
          || selection.headerRowIndex < 1
        ))
      ) return state
      return {
        ...state,
        selections: action.selections.map((selection) =>
          newSelection(selection.worksheetId, selection.headerRowIndex, selection.requestRevision),
        ),
        activeWorksheetId: action.selections[0]!.worksheetId,
      }
    }

    case 'extract-complete': {
      if (action.workbookRevision !== state.workbookRevision) return state
      return replaceSelection(state, action.worksheetId, (selection) => {
        if (selection.requestRevision !== action.revision) return selection
        if (action.result.ok) {
          return {
            ...selection,
            status: 'ready',
            extraction: action.result,
            operations: {
              projection: action.result.projection,
              history: [],
              historyCursor: 0,
              version: selection.operations.version + 1,
              pendingPreview: null,
            },
            error: null,
          }
        }
        const worksheetName =
          state.worksheets.find((worksheet) => worksheet.id === action.worksheetId)?.name ??
          'the selected worksheet'
        return {
          ...selection,
          status: 'failed',
          extraction: null,
          operations: { ...emptyOperations(), version: selection.operations.version + 1 },
          error: {
            kind: 'extraction',
            message: `Worksheet "${worksheetName}" could not be previewed safely.`,
            details: action.result.errors.map((error) => error.message),
          },
        }
      })
    }

    case 'extract-failed': {
      if (action.workbookRevision !== state.workbookRevision) return state
      return replaceSelection(state, action.worksheetId, (selection) => {
        if (selection.requestRevision !== action.revision) return selection
        return {
          ...selection,
          status: 'failed',
          extraction: null,
          operations: { ...emptyOperations(), version: selection.operations.version + 1 },
          error: {
            kind: action.kind,
            message: action.message,
            details: action.details,
          },
        }
      })
    }

    case 'set-operation-preview': {
      return replaceSelection(state, action.worksheetId, (selection) => {
        const current = selection.operations
        if (
          selection.status !== 'ready'
          || current.projection === null
          || current.version !== action.expectedVersion
          || action.preview.sourceRevision !== current.projection.view.provenance.revision
          || action.preview.candidateProjection.workbookId !== current.projection.workbookId
          || action.preview.candidateProjection.worksheetId !== current.projection.worksheetId
        ) return selection
        return {
          ...selection,
          operations: { ...current, pendingPreview: action.preview },
        }
      })
    }

    case 'confirm-operation': {
      return replaceSelection(state, action.worksheetId, (selection) => {
        const current = selection.operations
        const preview = current.pendingPreview
        if (
          selection.status !== 'ready'
          || current.projection === null
          || preview === null
          || current.version !== action.expectedVersion
          || current.history.length >= MAX_EXCEL_OPERATION_HISTORY
        ) return selection
        const history = [
          ...current.history.slice(0, current.historyCursor),
          {
            operation: preview.operation,
            report: preview.report,
            workbookId: preview.candidateProjection.workbookId,
            worksheetId: preview.candidateProjection.worksheetId,
            sourceRevision: preview.sourceRevision,
            resultingVersion: current.version + 1,
          },
        ]
        return {
          ...selection,
          operations: {
            projection: preview.candidateProjection,
            history,
            historyCursor: history.length,
            version: current.version + 1,
            pendingPreview: null,
          },
        }
      })
    }

    case 'cancel-operation-preview': {
      return replaceSelection(state, action.worksheetId, (selection) => (
        selection.operations.pendingPreview === null
          ? selection
          : { ...selection, operations: { ...selection.operations, pendingPreview: null } }
      ))
    }

    case 'undo-operation': {
      if (state.workbook === null) return state
      const worksheet = state.worksheets.find((item) => item.id === action.worksheetId)
      if (worksheet === undefined) return state
      return replaceSelection(state, action.worksheetId, (selection) => {
        const current = selection.operations
        const base = selection.extraction?.projection
        if (base === undefined || current.historyCursor === 0) return selection
        const cursor = current.historyCursor - 1
        const projection = replayOperationHistory(base, current.history, cursor, state.workbook!, worksheet)
        if (projection === null) return selection
        return {
          ...selection,
          operations: {
            ...current,
            projection,
            historyCursor: cursor,
            version: current.version + 1,
            pendingPreview: null,
          },
        }
      })
    }

    case 'redo-operation': {
      if (state.workbook === null) return state
      const worksheet = state.worksheets.find((item) => item.id === action.worksheetId)
      if (worksheet === undefined) return state
      return replaceSelection(state, action.worksheetId, (selection) => {
        const current = selection.operations
        const base = selection.extraction?.projection
        if (base === undefined || current.historyCursor >= current.history.length) return selection
        const cursor = current.historyCursor + 1
        const projection = replayOperationHistory(base, current.history, cursor, state.workbook!, worksheet)
        if (projection === null) return selection
        return {
          ...selection,
          operations: {
            ...current,
            projection,
            historyCursor: cursor,
            version: current.version + 1,
            pendingPreview: null,
          },
        }
      })
    }

    case 'reset-operations': {
      return replaceSelection(state, action.worksheetId, (selection) => {
        const base = selection.extraction?.projection
        if (base === undefined) return selection
        return {
          ...selection,
          operations: {
            projection: base,
            history: [],
            historyCursor: 0,
            version: selection.operations.version + 1,
            pendingPreview: null,
          },
        }
      })
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function ExcelSessionProvider({ children }: { children: ReactNode }) {
  const engine = useExcelEngine()
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE)
  const startedExtractions = useRef(new Set<string>())
  const workerLifecycle = useRef(0)
  const {
    phase,
    bytes,
    workbookRevision,
    workbookId,
    sourceFileId,
    fileName,
    selections,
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

  // Every selected worksheet has its own sequential Worker request and request revision.
  // A late result can only update the selection revision it was started for, so changing
  // a header, removing a worksheet, or starting a different workbook cannot replace newer
  // data. The shared Worker executes extraction requests one at a time.
  useEffect(() => {
    if (phase !== 'ready' || workbookRevision === null || workbookId === null) return
    for (const selection of selections) {
      if (selection.status !== 'extracting') continue
      const worksheet = state.worksheets.find(
        (candidate) => candidate.id === selection.worksheetId,
      )
      if (worksheet === undefined) continue
      const key = `${selection.worksheetId}:${selection.requestRevision}`
      if (startedExtractions.current.has(key)) continue
      startedExtractions.current.add(key)

      const requestRevision = selection.requestRevision
      const worksheetId = selection.worksheetId
      const datasetId = `excel-dataset-${workbookRevision}-${worksheet.index}`
      void (async () => {
        try {
          const result = await engine.extract({
            workbookRevision,
            revision: requestRevision,
            workbookId,
            datasetId,
            worksheetId,
            headerRowIndex: selection.headerRowIndex,
          })
          startedExtractions.current.delete(key)
          dispatch({
            type: 'extract-complete',
            workbookRevision,
            worksheetId,
            revision: requestRevision,
            result,
          })
        } catch (error) {
          startedExtractions.current.delete(key)
          dispatch({
            type: 'extract-failed',
            workbookRevision,
            worksheetId,
            revision: requestRevision,
            kind: 'engine',
            message: isExcelRequestCancelled(error)
              ? `Reading worksheet "${worksheet.name}" was cancelled before it completed.`
              : `The Excel background worker could not read worksheet "${worksheet.name}".`,
            details: isExcelRequestCancelled(error) ? [] : [errorMessage(error)],
          })
        }
      })()
    }
  }, [
    engine,
    phase,
    selections,
    state.worksheets,
    workbookId,
    workbookRevision,
  ])

  // Defer disposal by one microtask so React StrictMode's effect replay can reattach
  // before the Worker is released. A real unmount has no next setup, so it is disposed.
  useEffect(() => {
    const lifecycle = ++workerLifecycle.current
    return () => {
      queueMicrotask(() => {
        if (workerLifecycle.current === lifecycle) engine.dispose()
      })
    }
  }, [engine])

  const openFile = useCallback(
    (nextFileName: string, fileBytes: Uint8Array) => {
      engine.cancelPending()
      startedExtractions.current.clear()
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

  const openValidatedFile = useCallback((
    nextFileName: string,
    fileBytes: Uint8Array,
    revision: number,
    outcome: Inspection,
  ) => {
    engine.cancelPending()
    startedExtractions.current.clear()
    dispatch({
      type: 'open-validated-file',
      fileName: nextFileName,
      bytes: fileBytes,
      sizeBytes: fileBytes.byteLength,
      revision,
      extractionRevision: nextRevision(),
      outcome,
    })
  }, [engine])

  const retryInspection = useCallback(() => {
    if (state.bytes === null) return
    engine.cancelPending()
    startedExtractions.current.clear()
    dispatch({
      type: 'inspect-start',
      fileName: state.fileName,
      bytes: state.bytes,
      sizeBytes: state.sizeBytes,
      revision: nextRevision(),
    })
  }, [engine, state.bytes, state.fileName, state.sizeBytes])

  const selectWorksheet = useCallback((worksheetId: string, selected: boolean) => {
    dispatch({
      type: 'select-worksheet',
      worksheetId,
      selected,
      extractionRevision: nextRevision(),
    })
  }, [])

  const previewWorksheet = useCallback((worksheetId: string) => {
    dispatch({ type: 'preview-worksheet', worksheetId })
  }, [])

  const setHeaderRowIndex = useCallback(
    (worksheetId: string, headerRowIndex: number) => {
      dispatch({
        type: 'set-header-row',
        worksheetId,
        headerRowIndex,
        extractionRevision: nextRevision(),
      })
    },
    [],
  )

  const restoreSelection = useCallback((
    worksheets: readonly { worksheetId: string; headerRowIndex: number }[],
  ) => {
    dispatch({
      type: 'restore-selections',
      selections: worksheets.map((selection) => ({
        ...selection,
        requestRevision: nextRevision(),
      })),
    })
  }, [])

  const retryWorksheet = useCallback((worksheetId: string) => {
    dispatch({
      type: 'retry-extraction',
      worksheetId,
      extractionRevision: nextRevision(),
    })
  }, [])

  const selectedWorksheets = useMemo<ExcelSelectedWorksheet[]>(() => {
    const worksheetsById = new Map(
      state.worksheets.map((worksheet) => [worksheet.id, worksheet]),
    )
    return state.selections.flatMap((selection) => {
      const worksheet = worksheetsById.get(selection.worksheetId)
      if (worksheet === undefined) return []
      return [
        {
          worksheet,
          headerRowIndex: selection.headerRowIndex,
          status: selection.status,
          extraction: selection.extraction,
          dataset: selection.operations.projection?.view ?? null,
          operations: selection.operations,
          error: selection.error,
        },
      ]
    })
  }, [state.selections, state.worksheets])

  const activeWorksheet =
    selectedWorksheets.find(
      (selection) => selection.worksheet.id === state.activeWorksheetId,
    ) ??
    selectedWorksheets[0] ??
    null

  const setOperationPreview = useCallback((
    worksheetId: string,
    expectedVersion: number,
    preview: NonNullable<ExcelSelectedWorksheetOperations['pendingPreview']>,
  ) => dispatch({ type: 'set-operation-preview', worksheetId, expectedVersion, preview }), [])

  const confirmOperation = useCallback((worksheetId: string, expectedVersion: number) => {
    dispatch({ type: 'confirm-operation', worksheetId, expectedVersion })
  }, [])

  const cancelOperationPreview = useCallback((worksheetId: string) => {
    dispatch({ type: 'cancel-operation-preview', worksheetId })
  }, [])

  const undoOperation = useCallback((worksheetId: string) => {
    dispatch({ type: 'undo-operation', worksheetId })
  }, [])

  const redoOperation = useCallback((worksheetId: string) => {
    dispatch({ type: 'redo-operation', worksheetId })
  }, [])

  const resetOperations = useCallback((worksheetId: string) => {
    dispatch({ type: 'reset-operations', worksheetId })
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
      selectedWorksheets,
      activeWorksheet,
      error: state.error,
      isBusy:
        state.phase === 'inspecting' ||
        selectedWorksheets.some((selection) => selection.status === 'extracting'),
      openFile,
      openValidatedFile,
      selectWorksheet,
      previewWorksheet,
      setHeaderRowIndex,
      retryWorksheet,
      restoreSelection,
      retryInspection,
      setOperationPreview,
      confirmOperation,
      cancelOperationPreview,
      undoOperation,
      redoOperation,
      resetOperations,
    }),
    [
      activeWorksheet,
      openFile,
      openValidatedFile,
      previewWorksheet,
      retryInspection,
      retryWorksheet,
      setOperationPreview,
      confirmOperation,
      cancelOperationPreview,
      undoOperation,
      redoOperation,
      resetOperations,
      restoreSelection,
      selectWorksheet,
      selectedWorksheets,
      setHeaderRowIndex,
      state.bytes,
      state.error,
      state.fileName,
      state.inspectionWarnings,
      state.phase,
      state.sizeBytes,
      state.workbook,
      state.worksheets,
    ],
  )

  return <ExcelSessionContext.Provider value={value}>{children}</ExcelSessionContext.Provider>
}
