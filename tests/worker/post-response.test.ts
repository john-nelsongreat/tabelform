// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import type { ComputeResponse, ExportResultResponse } from '../../src/compute/protocol'
import type { ExportSummary } from '../../src/core/export/result'
import { postResponse, responseTransfer } from '../../src/worker/post-response'

const SUMMARY: ExportSummary = {
  rowCount: 0,
  columnCount: 0,
  headerNotes: { emptyHeaderCount: 0, duplicateHeaderCount: 0, generatedHeaderCount: 0 },
  nonAsciiCellCount: 0,
  formula: {
    flaggedCellCount: 0,
    flaggedHeaderCount: 0,
    flaggedColumnIds: [],
    examples: [],
  },
}

function successfulExport(bytes: Uint8Array): ExportResultResponse {
  return {
    id: 1,
    type: 'exportResult',
    revision: 1,
    result: {
      ok: true,
      bytes,
      byteLength: bytes.byteLength,
      rowCount: 0,
      columnCount: 0,
      mitigatedCount: 0,
      summary: SUMMARY,
    },
  }
}

describe('worker response transfer', () => {
  it('transfers only the bytes of a successful export response', () => {
    const bytes = new Uint8Array([1, 2, 3])

    expect(responseTransfer(successfulExport(bytes))).toEqual([bytes.buffer])
    expect(
      responseTransfer({
        id: 2,
        type: 'exportResult',
        revision: 1,
        result: { ok: false, errors: [] },
      }),
    ).toEqual([])
    expect(responseTransfer({ id: 3, type: 'discarded' })).toEqual([])
    expect(
      responseTransfer({ id: 4, type: 'needImport', revision: 1 }),
    ).toEqual([])
  })

  it('posts the response together with its transfer list and keeps the bytes intact', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x61])
    const snapshot = Array.from(bytes)
    const response = successfulExport(bytes)
    const received: { response: ComputeResponse | null } = { response: null }
    const scope = {
      postMessage: vi.fn((message: ComputeResponse, transfer: Transferable[] = []) => {
        received.response = structuredClone(message, { transfer })
      }),
    }

    postResponse(scope, response)

    expect(scope.postMessage).toHaveBeenCalledTimes(1)
    expect(scope.postMessage.mock.calls[0]?.[1]).toEqual([bytes.buffer])
    const delivered = received.response
    if (delivered === null || delivered.type !== 'exportResult' || !delivered.result.ok) {
      throw new Error('the scope should receive a successful export response')
    }
    expect(Array.from(delivered.result.bytes)).toEqual(snapshot)
    expect(delivered.result.byteLength).toBe(snapshot.length)
  })
})
