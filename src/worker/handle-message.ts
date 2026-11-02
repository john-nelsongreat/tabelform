import type {
  AnalyzeResultResponse,
  ComputeRequest,
  ComputeResponse,
  ExportResultResponse,
} from '../compute/protocol'
import { createExportFile, createExportSummary } from '../core/export/result'
import { importCsv } from '../core/import/import-csv'
import { applyOperations, previewStep } from '../core/operations/applyOperations'
import type { ApplyOperationsResult } from '../core/operations/types'
import type { Operation } from '../core/schemas/operations'
import type { Dataset } from '../core/types'

export interface WorkerDatasetSlot {
  revision: number
  dataset: Dataset
}

export interface ExportCacheEntry {
  revision: number
  operationsKey: string
  result: ApplyOperationsResult
}

/**
 * Two independent dataset slots. `current` is the workspace file that import writes and
 * apply, preview and export read. `staged` is the replay candidate that stageImport writes
 * and projectReplay reads; commitStaged moves it into `current` and clears it, discardStaged
 * clears it. No request ever touches both slots, so a staged replay cannot disturb the
 * current workspace before it is confirmed.
 */
export interface WorkerState {
  current: WorkerDatasetSlot | null
  staged: WorkerDatasetSlot | null
  /** Last apply result for export requests; never reused across a current change. */
  exportCache?: ExportCacheEntry
}

export const initialWorkerState: WorkerState = { current: null, staged: null }

export interface HandleResult {
  state: WorkerState
  response: ComputeResponse
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, canonicalize(record[key])]),
    )
  }
  return value
}

export function operationsCacheKey(operations: readonly Operation[]): string {
  return JSON.stringify(canonicalize(operations)) ?? '[]'
}

interface WorkingResult {
  result: ApplyOperationsResult
  state: WorkerState
}

function workingResult(
  state: WorkerState,
  revision: number,
  operations: Operation[],
): WorkingResult | null {
  const current = state.current
  if (current === null || current.revision !== revision) return null

  const operationsKey = operationsCacheKey(operations)
  const cached = state.exportCache
  if (
    cached !== undefined &&
    cached.revision === revision &&
    cached.operationsKey === operationsKey
  ) {
    return { result: cached.result, state }
  }

  const result = applyOperations(current.dataset, operations)
  return {
    result,
    state: { ...state, exportCache: { revision, operationsKey, result } },
  }
}

/**
 * One request at a time. Bytes reach the worker only through import and stageImport;
 * apply, preview and projectReplay send operations alone.
 */
export function handle(state: WorkerState, request: ComputeRequest): HandleResult {
  switch (request.type) {
    case 'import': {
      const result = importCsv(request.bytes, request.settings)
      return {
        state: {
          current: result.ok
            ? { revision: request.revision, dataset: result.dataset }
            : null,
          staged: state.staged,
        },
        response: { id: request.id, type: 'importResult', revision: request.revision, result },
      }
    }

    case 'apply': {
      const current = state.current
      if (current === null || current.revision !== request.revision) {
        return {
          state,
          response: { id: request.id, type: 'needImport', revision: request.revision },
        }
      }
      return {
        state,
        response: {
          id: request.id,
          type: 'applyResult',
          revision: request.revision,
          result: applyOperations(current.dataset, request.operations),
        },
      }
    }

    case 'preview': {
      const current = state.current
      if (current === null || current.revision !== request.revision) {
        return {
          state,
          response: { id: request.id, type: 'needImport', revision: request.revision },
        }
      }
      return {
        state,
        response: {
          id: request.id,
          type: 'previewResult',
          revision: request.revision,
          result: previewStep(current.dataset, request.operations, request.candidate),
        },
      }
    }

    case 'stageImport': {
      const result = importCsv(request.bytes, request.settings)
      return {
        state: {
          ...state,
          staged: result.ok
            ? { revision: request.revision, dataset: result.dataset }
            : null,
        },
        response: {
          id: request.id,
          type: 'stagedImportResult',
          revision: request.revision,
          result,
        },
      }
    }

    case 'projectReplay': {
      const staged = state.staged
      if (staged === null || staged.revision !== request.revision) {
        return {
          state,
          response: { id: request.id, type: 'needStagedImport', revision: request.revision },
        }
      }
      return {
        state,
        response: {
          id: request.id,
          type: 'projectResult',
          revision: request.revision,
          result: applyOperations(staged.dataset, request.operations),
        },
      }
    }

    case 'commitStaged': {
      const staged = state.staged
      if (staged === null || staged.revision !== request.revision) {
        return {
          state,
          response: { id: request.id, type: 'needStagedImport', revision: request.revision },
        }
      }
      // The current dataset changes, so any cached export apply is stale.
      return {
        state: { current: staged, staged: null },
        response: { id: request.id, type: 'committed', revision: request.revision },
      }
    }

    case 'discardStaged':
      return {
        state: { ...state, staged: null },
        response: { id: request.id, type: 'discarded' },
      }

    case 'analyzeExport': {
      const working = workingResult(state, request.revision, request.operations)
      if (working === null) {
        return {
          state,
          response: { id: request.id, type: 'needImport', revision: request.revision },
        }
      }
      const { result } = working
      const response: AnalyzeResultResponse = result.ok
        ? {
            id: request.id,
            type: 'analyzeResult',
            revision: request.revision,
            ok: true,
            summary: createExportSummary(result.dataset, result.rowSources),
          }
        : {
            id: request.id,
            type: 'analyzeResult',
            revision: request.revision,
            ok: false,
            errors: result.errors,
          }
      return { state: working.state, response }
    }

    case 'exportCsv': {
      const working = workingResult(state, request.revision, request.operations)
      if (working === null) {
        return {
          state,
          response: { id: request.id, type: 'needImport', revision: request.revision },
        }
      }
      const { result } = working
      const response: ExportResultResponse = result.ok
        ? {
            id: request.id,
            type: 'exportResult',
            revision: request.revision,
            ...createExportFile(result.dataset, result.rowSources, request.options),
          }
        : {
            id: request.id,
            type: 'exportResult',
            revision: request.revision,
            ok: false,
            errors: result.errors,
          }
      return { state: working.state, response }
    }
  }
}
