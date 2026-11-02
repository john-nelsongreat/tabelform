import type { ComputeRequest, ComputeResponse } from '../compute/protocol'
import { handle, initialWorkerState } from './handle-message'
import { postResponse } from './post-response'

interface WorkerScope {
  onmessage: ((event: MessageEvent<ComputeRequest>) => void) | null
  postMessage: (message: ComputeResponse, transfer?: Transferable[]) => void
}

const scope = self as unknown as WorkerScope

let state = initialWorkerState

scope.onmessage = (event) => {
  let response: ComputeResponse
  try {
    const outcome = handle(state, event.data)
    state = outcome.state
    response = outcome.response
  } catch (error) {
    response = {
      id: event.data.id,
      type: 'failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
  postResponse(scope, response)
}
