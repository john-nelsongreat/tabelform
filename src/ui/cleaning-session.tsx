import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react'

import type { ApplyOperationsResult, OperationError } from '../core/operations/types'
import type { Operation } from '../core/schemas/operations'
import type { Dataset } from '../core/types'
import { useComputeEngine } from './compute/compute-engine-context'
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
  /** Identifies the latest preview request; older results are ignored. */
  previewId: number
  previewPending: boolean
  clearedNotice: string | null
  engineError: string | null
}

type Action =
  | { type: 'add-step'; operation: Operation; revision: number }
  | { type: 'remove-step'; index: number; revision: number }
  | { type: 'clear-steps'; revision: number }
  | { type: 'preview-started'; previewId: number; revision: number }
  | {
      type: 'preview-finished'
      previewId: number
      preview: StepPreview | null
      errors: OperationError[] | null
      revision: number
    }
  | { type: 'clear-preview'; revision: number }
  | { type: 'dismiss-notice'; revision: number }
  | { type: 'adopt-steps'; operations: Operation[]; revision: number }
  | { type: 'applied'; revision: number; requestId: number; result: ApplyOperationsResult }
  | { type: 'engine-failed'; revision: number; requestId: number; message: string }

function initialState(revision: number): State {
  return {
    revision,
    operations: [],
    result: null,
    isApplying: false,
    requestId: 0,
    preview: null,
    previewErrors: null,
    previewId: 0,
    previewPending: false,
    clearedNotice: null,
    engineError: null,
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
        previewPending: false,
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
        previewPending: false,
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
        previewPending: false,
      }
    }
    case 'preview-started': {
      const base = forRevision(state, action.revision)
      return {
        ...base,
        preview: null,
        previewErrors: null,
        previewId: action.previewId,
        previewPending: true,
      }
    }
    case 'preview-finished': {
      // A completion from an older import is stale input, not a reason to reset the session.
      if (action.revision !== state.revision) return state
      if (!state.previewPending || state.previewId !== action.previewId) return state
      return {
        ...state,
        preview: action.preview,
        previewErrors: action.errors,
        previewPending: false,
      }
    }
    case 'clear-preview': {
      const base = forRevision(state, action.revision)
      return { ...base, preview: null, previewErrors: null, previewPending: false }
    }
    case 'dismiss-notice': {
      const base = forRevision(state, action.revision)
      return { ...base, clearedNotice: null }
    }
    case 'adopt-steps': {
      // The steps arrived with the data they belong to, so nothing was cleared for the user.
      const base = initialState(action.revision)
      return {
        ...base,
        operations: action.operations,
        isApplying: action.operations.length > 0,
        requestId: base.requestId + 1,
      }
    }
    case 'applied': {
      // A completion from an older request or an older import must not replace current state.
      if (action.revision !== state.revision || action.requestId !== state.requestId) return state
      return { ...state, result: action.result, isApplying: false, engineError: null }
    }
    case 'engine-failed':
      if (action.revision !== state.revision || action.requestId !== state.requestId) return state
      return { ...state, result: null, isApplying: false, engineError: action.message }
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
  const engine = useComputeEngine()
  const { result: importResult, importRevision } = useImportSession()
  const [state, dispatch] = useReducer(reducer, importRevision, initialState)
  const previewCounter = useRef(0)

  const imported = importResult !== null && importResult.ok ? importResult.dataset : null
  const stale = state.revision !== importRevision
  const operations = useMemo(
    () => (stale ? [] : state.operations),
    [stale, state.operations],
  )
  const operationsKey = useMemo(() => JSON.stringify(operations), [operations])
  const liveResult = useRef({ revision: importRevision, operationsKey })
  // A layout effect updates the checker in the same commit that replaces an import or edits the
  // step list, so a completion that arrives while the panel unmounts cannot claim the new work.
  useLayoutEffect(() => {
    liveResult.current = { revision: importRevision, operationsKey }
  }, [importRevision, operationsKey])
  const isCurrentResult = useCallback((revision: number, key: string): boolean => {
    const live = liveResult.current
    return live.revision === revision && live.operationsKey === key
  }, [])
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
    // A macrotask lets the "Applying steps…" status paint before the apply starts.
    const timer = window.setTimeout(() => {
      if (cancelled) return
      void engine.apply({ revision: importRevision, dataset: imported, operations }).then(
        (result) => {
          if (!cancelled) {
            dispatch({ type: 'applied', revision: importRevision, requestId, result })
          }
        },
        (error: unknown) => {
          if (!cancelled) {
            dispatch({
              type: 'engine-failed',
              revision: importRevision,
              requestId,
              message: error instanceof Error ? error.message : String(error),
            })
          }
        },
      )
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [engine, imported, importRevision, operations, requestId])

  const value = useMemo<CleaningSessionValue>(
    () => ({
      operations,
      result,
      isApplying,
      preview,
      previewErrors,
      clearedNotice,
      engineError: state.engineError,
      isCurrentResult,
      addStep: (operation) =>
        dispatch({ type: 'add-step', operation, revision: importRevision }),
      removeStep: (index) => dispatch({ type: 'remove-step', index, revision: importRevision }),
      clearSteps: () => dispatch({ type: 'clear-steps', revision: importRevision }),
      adoptSteps: (operations, revision) =>
        dispatch({ type: 'adopt-steps', operations, revision }),
      cancelPreview: () => dispatch({ type: 'clear-preview', revision: importRevision }),
      dismissNotice: () => dispatch({ type: 'dismiss-notice', revision: importRevision }),
      showPreview: (operation) => {
        if (imported === null) return
        previewCounter.current += 1
        const previewId = previewCounter.current
        const input = {
          revision: importRevision,
          dataset: imported,
          operations,
          candidate: operation,
        }
        dispatch({ type: 'preview-started', previewId, revision: importRevision })

        if (engine.previewNow !== undefined) {
          const previewResult = engine.previewNow(input)
          dispatch({
            type: 'preview-finished',
            previewId,
            preview: previewResult.ok ? { operation, step: previewResult.step } : null,
            errors: previewResult.ok ? null : previewResult.errors,
            revision: importRevision,
          })
          return
        }

        void engine.preview(input).then(
          (previewResult) => {
            dispatch({
              type: 'preview-finished',
              previewId,
              preview: previewResult.ok ? { operation, step: previewResult.step } : null,
              errors: previewResult.ok ? null : previewResult.errors,
              revision: importRevision,
            })
          },
          (error: unknown) => {
            dispatch({
              type: 'preview-finished',
              previewId,
              preview: null,
              errors: [
                {
                  stepIndex: operations.length,
                  code: 'invalid-operation',
                  message: error instanceof Error ? error.message : String(error),
                },
              ],
              revision: importRevision,
            })
          },
        )
      },
    }),
    [
      engine,
      operations,
      result,
      isApplying,
      preview,
      previewErrors,
      clearedNotice,
      state.engineError,
      isCurrentResult,
      imported,
      importRevision,
    ],
  )

  return <CleaningSessionContext.Provider value={value}>{children}</CleaningSessionContext.Provider>
}
