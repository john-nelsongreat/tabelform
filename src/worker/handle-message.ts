import type { ComputeRequest, ComputeResponse } from '../compute/protocol'
import { importCsv } from '../core/import/import-csv'
import { applyOperations, previewStep } from '../core/operations/applyOperations'
import type { Dataset } from '../core/types'

export interface WorkerDatasetSlot {
  revision: number
  dataset: Dataset
}

/**
 * Two independent dataset slots. `current` is the workspace file that import writes and
 * apply and preview read. `staged` is the replay candidate that stageImport writes and
 * projectReplay reads; commitStaged moves it into `current` and clears it, discardStaged
 * clears it. No request ever touches both slots, so a staged replay cannot disturb the
 * current workspace before it is confirmed.
 */
export interface WorkerState {
  current: WorkerDatasetSlot | null
  staged: WorkerDatasetSlot | null
}

export const initialWorkerState: WorkerState = { current: null, staged: null }

export interface HandleResult {
  state: WorkerState
  response: ComputeResponse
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
          current: state.current,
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
      return {
        state: { current: staged, staged: null },
        response: { id: request.id, type: 'committed', revision: request.revision },
      }
    }

    case 'discardStaged':
      return {
        state: { current: state.current, staged: null },
        response: { id: request.id, type: 'discarded' },
      }
  }
}
