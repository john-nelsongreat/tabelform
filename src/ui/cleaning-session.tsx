import { useEffect, useMemo, useReducer, type ReactNode } from 'react'

import { applyOperations, previewStep } from '../core/operations/applyOperations'
import type { ApplyOperationsResult, OperationError } from '../core/operations/types'
import type { Operation } from '../core/schemas/operations'
import type { Dataset } from '../core/types'
import {
  CleaningSessionContext,
  type CleaningSessionValue,
  type StepPreview,
} from './cleaning-session-context'
import { useImportSession } from './import-session-context'

export const CLEARED_STEPS_NOTICE = 'Steps were cleared because the imported data changed.'

interface State {
  /** Import revision the stored steps belong to. */
  revision: number
  operations: Operation[]
  result: ApplyOperationsResult | null
  isApplying: boolean
  /** Increments per application request so an older result can never overwrite a newer one. */
  requestId: number
  preview: StepPreview | null
  previewErrors: OperationError[] | null
  clearedNotice: string | null
}

type Action =
  | { type: 'add-step'; operation: Operation; revision: number }
  | { type: 'remove-step'; index: number; revision: number }
  | { type: 'clear-steps'; revision: number }
  | {
      type: 'show-preview'
      preview: StepPreview | null
      errors: OperationError[] | null
      revision: number
    }
  | { type: 'dismiss-notice'; revision: number }
  | { type: 'applied'; revision: number; requestId: number; result: ApplyOperationsResult }

function initialState(revision: number): State {
  return {
    revision,
    operations: [],
    result: null,
    isApplying: false,
    requestId: 0,
    preview: null,
    previewErrors: null,
    clearedNotice: null,
  }
}

/** Any action from a newer import starts from a clean slate and keeps the clearing notice. */
function forRevision(state: State, revision: number): State {
  if (revision === state.revision) return state
  return {
    ...initialState(revision),
    clearedNotice: state.operations.length > 0 ? CLEARED_STEPS_NOTICE : state.clearedNotice,
  }
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'add-step': {
      const base = forRevision(state, action.revision)
      return {
        ...base,
        operations: [...base.operations, action.operation],
        result: null,
        isApplying: true,
        requestId: base.requestId + 1,
        preview: null,
        previewErrors: null,
      }
    }
    case 'remove-step': {
      const base = forRevision(state, action.revision)
      const operations = base.operations.filter((_, index) => index !== action.index)
      return {
        ...base,
        operations,
        result: null,
        isApplying: operations.length > 0,
        requestId: base.requestId + 1,
        preview: null,
        previewErrors: null,
      }
    }
    case 'clear-steps': {
      const base = forRevision(state, action.revision)
      return {
        ...base,
        operations: [],
        result: null,
        isApplying: false,
        requestId: base.requestId + 1,
        preview: null,
        previewErrors: null,
      }
    }
    case 'show-preview': {
      const base = forRevision(state, action.revision)
      return { ...base, preview: action.preview, previewErrors: action.errors }
    }
    case 'dismiss-notice': {
      const base = forRevision(state, action.revision)
      return { ...base, clearedNotice: null }
    }
    case 'applied': {
      // A completion from an older request or an older import must not replace current state.
      if (action.revision !== state.revision || action.requestId !== state.requestId) return state
      return { ...state, result: action.result, isApplying: false }
    }
  }
}

function importedOnlyResult(dataset: Dataset): ApplyOperationsResult {
  return {
    ok: true,
    dataset,
    rowSources: dataset.rows.map((_, index) => index + 1),
    steps: [],
    cumulative: { rowsRemoved: 0, valuesChanged: 0, columnsAffected: [] },
  }
}

export function CleaningSessionProvider({ children }: { children: ReactNode }) {
  const { result: importResult, importRevision } = useImportSession()
  const [state, dispatch] = useReducer(reducer, importRevision, initialState)

  const imported = importResult !== null && importResult.ok ? importResult.dataset : null
  const stale = state.revision !== importRevision
  const operations = useMemo(
    () => (stale ? [] : state.operations),
    [stale, state.operations],
  )
  const isApplying = operations.length > 0 && state.isApplying

  const result = useMemo<ApplyOperationsResult | null>(() => {
    if (imported === null) return null
    if (!stale && state.operations.length > 0) return state.result
    return importedOnlyResult(imported)
  }, [imported, stale, state.operations, state.result])

  const preview = stale ? null : state.preview
  const previewErrors = stale ? null : state.previewErrors
  const clearedNotice = stale
    ? state.operations.length > 0
      ? CLEARED_STEPS_NOTICE
      : state.clearedNotice
    : state.clearedNotice

  const { requestId } = state
  useEffect(() => {
    if (imported === null || operations.length === 0) return
    let cancelled = false
    // A macrotask lets the "Applying steps…" status paint before the synchronous apply.
    const timer = window.setTimeout(() => {
      if (cancelled) return
      dispatch({
        type: 'applied',
        revision: importRevision,
        requestId,
        result: applyOperations(imported, operations),
      })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [imported, importRevision, operations, requestId])

  const value = useMemo<CleaningSessionValue>(
    () => ({
      operations,
      result,
      isApplying,
      preview,
      previewErrors,
      clearedNotice,
      addStep: (operation) =>
        dispatch({ type: 'add-step', operation, revision: importRevision }),
      removeStep: (index) => dispatch({ type: 'remove-step', index, revision: importRevision }),
      clearSteps: () => dispatch({ type: 'clear-steps', revision: importRevision }),
      cancelPreview: () =>
        dispatch({ type: 'show-preview', preview: null, errors: null, revision: importRevision }),
      dismissNotice: () => dispatch({ type: 'dismiss-notice', revision: importRevision }),
      showPreview: (operation) => {
        if (imported === null) return
        const previewResult = previewStep(imported, operations, operation)
        if (previewResult.ok) {
          dispatch({
            type: 'show-preview',
            preview: { operation, step: previewResult.step },
            errors: null,
            revision: importRevision,
          })
        } else {
          dispatch({
            type: 'show-preview',
            preview: null,
            errors: previewResult.errors,
            revision: importRevision,
          })
        }
      },
    }),
    [
      operations,
      result,
      isApplying,
      preview,
      previewErrors,
      clearedNotice,
      imported,
      importRevision,
    ],
  )

  return <CleaningSessionContext.Provider value={value}>{children}</CleaningSessionContext.Provider>
}
