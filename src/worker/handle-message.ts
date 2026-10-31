import type { ComputeRequest, ComputeResponse } from '../compute/protocol'
import { importCsv } from '../core/import/import-csv'
import { applyOperations, previewStep } from '../core/operations/applyOperations'
import type { Dataset } from '../core/types'

export interface WorkerState {
  revision: number | null
  dataset: Dataset | null
}

export const initialWorkerState: WorkerState = { revision: null, dataset: null }

export interface HandleResult {
  state: WorkerState
  response: ComputeResponse
}

function needsImport(state: WorkerState, revision: number): boolean {
  return state.dataset === null || state.revision !== revision
}

/**
 * One request at a time, with the imported dataset cached for the current revision.
 * Bytes are only used by an import; apply and preview send operations alone.
 */
export function handle(state: WorkerState, request: ComputeRequest): HandleResult {
  if (request.type === 'import') {
    const result = importCsv(request.bytes, request.settings)
    const nextState = result.ok
      ? { revision: request.revision, dataset: result.dataset }
      : { revision: null, dataset: null }
    return {
      state: nextState,
      response: { id: request.id, type: 'importResult', revision: request.revision, result },
    }
  }

  if (needsImport(state, request.revision) || state.dataset === null) {
    return {
      state,
      response: { id: request.id, type: 'needImport', revision: request.revision },
    }
  }

  if (request.type === 'apply') {
    return {
      state,
      response: {
        id: request.id,
        type: 'applyResult',
        revision: request.revision,
        result: applyOperations(state.dataset, request.operations),
      },
    }
  }

  return {
    state,
    response: {
      id: request.id,
      type: 'previewResult',
      revision: request.revision,
      result: previewStep(state.dataset, request.operations, request.candidate),
    },
  }
}
