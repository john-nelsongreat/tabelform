import type { ExcelRequest, ExcelResponse } from '../compute/excel-protocol'
import {
  handleExcelRequest,
  initialExcelWorkerState,
  type ExcelWorkerState,
} from './excel-handler'

interface WorkerScope {
  onmessage: ((event: MessageEvent<ExcelRequest>) => void) | null
  postMessage: (message: ExcelResponse, transfer?: Transferable[]) => void
}

const scope = self as unknown as WorkerScope

let state: ExcelWorkerState = initialExcelWorkerState
let queue: Promise<void> = Promise.resolve()

/**
 * A dedicated module Worker for the Excel preflight, metadata and cell-data path.
 * There is deliberately no main-thread fallback: if this worker cannot be created or
 * fails, the UI reports the failure and no worksheet cells are read elsewhere.
 */
scope.onmessage = (event) => {
  const request = event.data
  queue = queue.then(async () => {
    let response: ExcelResponse
    try {
      const outcome = await handleExcelRequest(state, request)
      state = outcome.state
      response = outcome.response
    } catch (error) {
      response = {
        id: request.id,
        type: 'excelFailed',
        message: error instanceof Error ? error.message : String(error),
      }
    }
    scope.postMessage(response)
  })
}
