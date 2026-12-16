import type { ComputeRequest, ComputeResponse } from '../compute/protocol'
import type { ExportXlsxRequest } from '../compute/xlsx-export-protocol'
import type { XlsxWriterResult } from '../core/export/xlsx-result'
import { createXlsxWorkbook } from './xlsx-writer'
import { handle, initialWorkerState, prepareXlsxExport } from './handle-message'
import { postResponse } from './post-response'

interface WorkerScope {
  onmessage: ((event: MessageEvent<ComputeRequest>) => void) | null
  postMessage: (message: ComputeResponse, transfer?: Transferable[]) => void
}

const scope = self as unknown as WorkerScope

let state = initialWorkerState
const activeXlsxExports = new Map<number, AbortController>()

function failedXlsxResult(message: string): XlsxWriterResult {
  return { ok: false, code: 'writer-failed', message }
}

function exportXlsx(request: ExportXlsxRequest): void {
  const prepared = prepareXlsxExport(state, request)
  state = prepared.state
  if (prepared.response !== undefined) {
    postResponse(scope, prepared.response)
    return
  }

  const controller = new AbortController()
  activeXlsxExports.set(request.id, controller)
  void createXlsxWorkbook(prepared.dataset, { signal: controller.signal })
    .then((result) => {
      activeXlsxExports.delete(request.id)
      const currentRevision = state.current?.revision
      const finalResult =
        currentRevision === request.revision
          ? result
          : failedXlsxResult('The workspace changed while the XLSX export was running. Run the export again.')
      postResponse(scope, {
        id: request.id,
        type: 'exportXlsxResult',
        revision: request.revision,
        result: finalResult,
      })
    })
    .catch((error: unknown) => {
      activeXlsxExports.delete(request.id)
      postResponse(scope, {
        id: request.id,
        type: 'exportXlsxResult',
        revision: request.revision,
        result: failedXlsxResult(
          error instanceof Error ? error.message : 'The XLSX export failed unexpectedly.',
        ),
      })
    })
}

scope.onmessage = (event) => {
  const request = event.data
  if (request.type === 'cancelXlsxExport') {
    activeXlsxExports.get(request.targetId)?.abort()
    return
  }
  if (request.type === 'exportXlsx') {
    exportXlsx(request)
    return
  }

  // A new workspace revision invalidates any in-flight output snapshot.
  if (request.type === 'import' || request.type === 'commitStaged') {
    for (const controller of activeXlsxExports.values()) controller.abort()
  }

  let response: ComputeResponse
  try {
    const outcome = handle(state, request)
    state = outcome.state
    response = outcome.response
  } catch (error) {
    response = {
      id: request.id,
      type: 'failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
  postResponse(scope, response)
}
