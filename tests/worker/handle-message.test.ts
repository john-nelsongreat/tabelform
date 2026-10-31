// @vitest-environment node

import { describe, expect, it } from 'vitest'

import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations, previewStep } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import type { ImportSettings } from '../../src/core/types'
import type { ComputeRequest } from '../../src/compute/protocol'
import { handle, initialWorkerState, type WorkerState } from '../../src/worker/handle-message'

const CSV = 'id, name \n1, Ada \n2,Grace\n'
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const SETTINGS: Partial<ImportSettings> = {}
const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }

function importedState(): { state: WorkerState; result: ReturnType<typeof importCsv> } {
  const bytes = encode(CSV)
  const outcome = handle(initialWorkerState, {
    id: 1,
    type: 'import',
    revision: 4,
    bytes,
    settings: SETTINGS,
  })
  if (outcome.response.type !== 'importResult' || !outcome.response.result.ok) {
    throw new Error('the test import did not produce a dataset')
  }
  return { state: outcome.state, result: outcome.response.result }
}

describe('worker import', () => {
  it('matches a direct import and caches the dataset for the revision', () => {
    const bytes = encode(CSV)
    const direct = importCsv(bytes, SETTINGS)

    const outcome = handle(initialWorkerState, {
      id: 7,
      type: 'import',
      revision: 3,
      bytes,
      settings: SETTINGS,
    })

    expect(outcome.response).toEqual({
      id: 7,
      type: 'importResult',
      revision: 3,
      result: direct,
    })
    expect(outcome.state.revision).toBe(3)
    if (!direct.ok) throw new Error('the fixture must import')
    expect(outcome.state.dataset).toEqual(direct.dataset)
  })

  it('caches nothing after a failed import and still reports the failure', () => {
    const bytes = encode('id,name\n1,"oops')
    const direct = importCsv(bytes, SETTINGS)

    const outcome = handle(initialWorkerState, {
      id: 8,
      type: 'import',
      revision: 5,
      bytes,
      settings: SETTINGS,
    })

    expect(outcome.response).toEqual({
      id: 8,
      type: 'importResult',
      revision: 5,
      result: direct,
    })
    expect(outcome.state.revision).toBeNull()
    expect(outcome.state.dataset).toBeNull()
  })

  it('replaces the cached dataset when a newer revision is imported', () => {
    const first = importedState()
    const secondBytes = encode('id, name \n1, Grace\n')
    const second = handle(first.state, {
      id: 2,
      type: 'import',
      revision: 9,
      bytes: secondBytes,
      settings: SETTINGS,
    })

    expect(second.state.revision).toBe(9)
    expect(second.state.dataset?.rows).toEqual([['1', ' Grace']])

    const staleApply = handle(second.state, {
      id: 3,
      type: 'apply',
      revision: 4,
      operations: [],
    })
    expect(staleApply.response).toEqual({ id: 3, type: 'needImport', revision: 4 })
  })
})

describe('worker apply and preview', () => {
  it('applies operations on the cached dataset exactly like the core function', () => {
    const { state, result } = importedState()
    if (!result.ok) throw new Error('the fixture must import')

    const outcome = handle(state, {
      id: 10,
      type: 'apply',
      revision: 4,
      operations: [TRIM_ALL],
    })

    expect(outcome.response).toEqual({
      id: 10,
      type: 'applyResult',
      revision: 4,
      result: applyOperations(result.dataset, [TRIM_ALL]),
    })
    expect(outcome.state).toBe(state)
  })

  it('previews a candidate exactly like the core function', () => {
    const { state, result } = importedState()
    if (!result.ok) throw new Error('the fixture must import')
    const existing: Operation[] = [{ type: 'removeEmptyRows' }]

    const outcome = handle(state, {
      id: 11,
      type: 'preview',
      revision: 4,
      operations: existing,
      candidate: TRIM_ALL,
    })

    expect(outcome.response).toEqual({
      id: 11,
      type: 'previewResult',
      revision: 4,
      result: previewStep(result.dataset, existing, TRIM_ALL),
    })
    expect(outcome.state).toBe(state)
  })

  it('answers needImport for a revision the worker does not hold', () => {
    const { state } = importedState()

    const apply = handle(state, {
      id: 12,
      type: 'apply',
      revision: 99,
      operations: [TRIM_ALL],
    })
    const preview = handle(state, {
      id: 13,
      type: 'preview',
      revision: 99,
      operations: [],
      candidate: TRIM_ALL,
    })

    expect(apply.response).toEqual({ id: 12, type: 'needImport', revision: 99 })
    expect(preview.response).toEqual({ id: 13, type: 'needImport', revision: 99 })
    expect(apply.state).toBe(state)
    expect(preview.state).toBe(state)
  })

  it('answers needImport before any import', () => {
    const outcome = handle(initialWorkerState, {
      id: 14,
      type: 'apply',
      revision: 1,
      operations: [],
    })

    expect(outcome.response).toEqual({ id: 14, type: 'needImport', revision: 1 })
    expect(outcome.state).toBe(initialWorkerState)
  })
})

describe('worker data safety', () => {
  it('produces responses that survive a structured-clone round trip unchanged', () => {
    const bytes = encode(CSV)
    const imported = handle(initialWorkerState, {
      id: 20,
      type: 'import',
      revision: 6,
      bytes,
      settings: SETTINGS,
    })
    const applied = handle(imported.state, {
      id: 21,
      type: 'apply',
      revision: 6,
      operations: [TRIM_ALL],
    })
    const previewed = handle(imported.state, {
      id: 22,
      type: 'preview',
      revision: 6,
      operations: [],
      candidate: TRIM_ALL,
    })
    const missing = handle(imported.state, {
      id: 23,
      type: 'apply',
      revision: 7,
      operations: [],
    })

    for (const outcome of [imported, applied, previewed, missing]) {
      expect(structuredClone(outcome.response)).toEqual(outcome.response)
    }
  })

  it('never mutates the request bytes or the cached dataset', () => {
    const bytes = encode(CSV)
    const bytesSnapshot = Array.from(bytes)
    const imported = handle(initialWorkerState, {
      id: 30,
      type: 'import',
      revision: 8,
      bytes,
      settings: SETTINGS,
    })
    expect(Array.from(bytes)).toEqual(bytesSnapshot)

    const datasetSnapshot = structuredClone(imported.state.dataset)
    const operations: Operation[] = [TRIM_ALL, { type: 'removeEmptyRows' }]

    handle(imported.state, { id: 31, type: 'apply', revision: 8, operations })
    handle(imported.state, {
      id: 32,
      type: 'preview',
      revision: 8,
      operations,
      candidate: TRIM_ALL,
    })

    expect(imported.state.dataset).toEqual(datasetSnapshot)
    expect(operations).toEqual([TRIM_ALL, { type: 'removeEmptyRows' }])
  })

  it('keeps the request shape free of anything but plain data', () => {
    const request: ComputeRequest = {
      id: 40,
      type: 'preview',
      revision: 2,
      operations: [TRIM_ALL],
      candidate: TRIM_ALL,
    }

    const { id, ...payload } = request
    expect(id).toBe(40)
    expect(structuredClone(payload)).toEqual(payload)
  })
})
