import type { ComputeResponse } from '../compute/protocol'

export interface ResponseScope {
  postMessage(message: ComputeResponse, transfer?: Transferable[]): void
}

export function responseTransfer(response: ComputeResponse): Transferable[] {
  if (response.type === 'exportResult' && response.result.ok) {
    return [response.result.bytes.buffer as ArrayBuffer]
  }
  return []
}

export function postResponse(scope: ResponseScope, response: ComputeResponse): void {
  scope.postMessage(response, responseTransfer(response))
}
