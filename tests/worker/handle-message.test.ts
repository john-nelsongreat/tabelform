// @vitest-environment node

import { describe, expect, it } from 'vitest'

import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations, previewStep } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import type { ImportSettings } from '../../src/core/types'
import type { ComputeRequest } from '../../src/compute/protocol'
import { handle, initialWorkerState, prepareXlsxExport, type WorkerState } from '../../src/worker/handle-message'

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
    expect(outcome.state.current?.revision).toBe(3)
    if (!direct.ok) throw new Error('the fixture must import')
    expect(outcome.state.current?.dataset).toEqual(direct.dataset)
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
    expect(outcome.state.current).toBeNull()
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

    expect(second.state.current?.revision).toBe(9)
    expect(second.state.current?.dataset.rows).toEqual([['1', ' Grace']])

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

const STAGED_CSV = 'id, city \n1, London \n2,Paris\n'

function stagedState(): { state: WorkerState; result: ReturnType<typeof importCsv> } {
  const current = importedState()
  const outcome = handle(current.state, {
    id: 50,
    type: 'stageImport',
    revision: 5,
    bytes: encode(STAGED_CSV),
    settings: SETTINGS,
  })
  if (outcome.response.type !== 'stagedImportResult' || !outcome.response.result.ok) {
    throw new Error('the test staged import did not produce a dataset')
  }
  return { state: outcome.state, result: outcome.response.result }
}

describe('worker staged imports', () => {
  it('stores a staged import without touching the current dataset', () => {
    const current = importedState()
    const stagedBytes = encode(STAGED_CSV)
    const direct = importCsv(stagedBytes, SETTINGS)

    const outcome = handle(current.state, {
      id: 51,
      type: 'stageImport',
      revision: 5,
      bytes: stagedBytes,
      settings: SETTINGS,
    })

    expect(outcome.response).toEqual({
      id: 51,
      type: 'stagedImportResult',
      revision: 5,
      result: direct,
    })
    if (!direct.ok) throw new Error('the staged fixture must import')
    expect(outcome.state.staged).toEqual({ revision: 5, dataset: direct.dataset })
    expect(outcome.state.current).toBe(current.state.current)
  })

  it('replaces an earlier staged import', () => {
    const staged = stagedState()
    const replacement = encode('id, city \n9,Paris\n')

    const outcome = handle(staged.state, {
      id: 52,
      type: 'stageImport',
      revision: 6,
      bytes: replacement,
      settings: SETTINGS,
    })

    expect(outcome.state.staged?.revision).toBe(6)
    expect(outcome.state.staged?.dataset.rows).toEqual([['9', 'Paris']])
    expect(outcome.state.current).toBe(staged.state.current)
  })

  it('clears the staged slot after a failed staged import and keeps current', () => {
    const staged = stagedState()

    const outcome = handle(staged.state, {
      id: 53,
      type: 'stageImport',
      revision: 6,
      bytes: encode('id,name\n1,"oops'),
      settings: SETTINGS,
    })

    if (outcome.response.type !== 'stagedImportResult') {
      throw new Error('a staged import should answer stagedImportResult')
    }
    expect(outcome.response.result.ok).toBe(false)
    expect(outcome.state.staged).toBeNull()
    expect(outcome.state.current).toBe(staged.state.current)
  })

  it('projects on the staged dataset exactly like the core function and leaves current alone', () => {
    const staged = stagedState()
    if (!staged.result.ok) throw new Error('the staged fixture must import')
    const operations: Operation[] = [TRIM_ALL, { type: 'removeEmptyRows' }]

    const outcome = handle(staged.state, {
      id: 54,
      type: 'projectReplay',
      revision: 5,
      operations,
    })

    expect(outcome.response).toEqual({
      id: 54,
      type: 'projectResult',
      revision: 5,
      result: applyOperations(staged.result.dataset, operations),
    })
    expect(outcome.state).toBe(staged.state)
    expect(outcome.state.current).toBe(staged.state.current)
  })

  it('answers needStagedImport for an unknown staged revision', () => {
    const staged = stagedState()

    const outcome = handle(staged.state, {
      id: 55,
      type: 'projectReplay',
      revision: 99,
      operations: [],
    })

    expect(outcome.response).toEqual({ id: 55, type: 'needStagedImport', revision: 99 })
    expect(outcome.state).toBe(staged.state)
  })

  it('answers needStagedImport before any staged import', () => {
    const outcome = handle(initialWorkerState, {
      id: 56,
      type: 'projectReplay',
      revision: 1,
      operations: [],
    })

    expect(outcome.response).toEqual({ id: 56, type: 'needStagedImport', revision: 1 })
    expect(outcome.state).toBe(initialWorkerState)
  })

  it('commits staged into current and later apply and preview use the new dataset', () => {
    const staged = stagedState()
    if (!staged.result.ok) throw new Error('the staged fixture must import')

    const committed = handle(staged.state, {
      id: 57,
      type: 'commitStaged',
      revision: 5,
    })

    expect(committed.response).toEqual({ id: 57, type: 'committed', revision: 5 })
    expect(committed.state.current).toEqual({ revision: 5, dataset: staged.result.dataset })
    expect(committed.state.staged).toBeNull()

    const applied = handle(committed.state, {
      id: 58,
      type: 'apply',
      revision: 5,
      operations: [TRIM_ALL],
    })
    expect(applied.response).toEqual({
      id: 58,
      type: 'applyResult',
      revision: 5,
      result: applyOperations(staged.result.dataset, [TRIM_ALL]),
    })

    const previewed = handle(committed.state, {
      id: 59,
      type: 'preview',
      revision: 5,
      operations: [],
      candidate: TRIM_ALL,
    })
    expect(previewed.response).toEqual({
      id: 59,
      type: 'previewResult',
      revision: 5,
      result: previewStep(staged.result.dataset, [], TRIM_ALL),
    })

    const oldRevision = handle(committed.state, {
      id: 60,
      type: 'apply',
      revision: 4,
      operations: [],
    })
    expect(oldRevision.response).toEqual({ id: 60, type: 'needImport', revision: 4 })
  })

  it('refuses to commit a revision the staged slot does not hold', () => {
    const staged = stagedState()

    const outcome = handle(staged.state, {
      id: 61,
      type: 'commitStaged',
      revision: 99,
    })

    expect(outcome.response).toEqual({ id: 61, type: 'needStagedImport', revision: 99 })
    expect(outcome.state).toBe(staged.state)
  })

  it('discards staged idempotently and keeps current', () => {
    const staged = stagedState()

    const first = handle(staged.state, { id: 62, type: 'discardStaged' })
    expect(first.response).toEqual({ id: 62, type: 'discarded' })
    expect(first.state.staged).toBeNull()
    expect(first.state.current).toBe(staged.state.current)

    const second = handle(first.state, { id: 63, type: 'discardStaged' })
    expect(second.response).toEqual({ id: 63, type: 'discarded' })
    expect(second.state.staged).toBeNull()
    expect(second.state.current).toBe(staged.state.current)
  })

  it('keeps the staged slot across imports, apply and preview', () => {
    const staged = stagedState()
    const stagedSnapshot = structuredClone(staged.state.staged)

    const reimported = handle(staged.state, {
      id: 64,
      type: 'import',
      revision: 7,
      bytes: encode('id\n7\n'),
      settings: SETTINGS,
    })
    expect(reimported.state.current?.revision).toBe(7)
    expect(reimported.state.staged).toEqual(stagedSnapshot)

    const applied = handle(reimported.state, {
      id: 65,
      type: 'apply',
      revision: 7,
      operations: [],
    })
    expect(applied.state.staged).toEqual(stagedSnapshot)

    const previewed = handle(reimported.state, {
      id: 66,
      type: 'preview',
      revision: 7,
      operations: [],
      candidate: TRIM_ALL,
    })
    expect(previewed.state.staged).toEqual(stagedSnapshot)

    const failed = handle(reimported.state, {
      id: 67,
      type: 'import',
      revision: 8,
      bytes: encode('id\n1,"oops'),
      settings: SETTINGS,
    })
    expect(failed.state.current).toBeNull()
    expect(failed.state.staged).toEqual(stagedSnapshot)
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

  it('produces staged responses that survive a structured-clone round trip unchanged', () => {
    const staged = handle(importedState().state, {
      id: 70,
      type: 'stageImport',
      revision: 5,
      bytes: encode(STAGED_CSV),
      settings: SETTINGS,
    })
    const projected = handle(staged.state, {
      id: 71,
      type: 'projectReplay',
      revision: 5,
      operations: [TRIM_ALL],
    })
    const missing = handle(staged.state, {
      id: 72,
      type: 'projectReplay',
      revision: 6,
      operations: [],
    })
    const committed = handle(staged.state, { id: 73, type: 'commitStaged', revision: 5 })
    const discarded = handle(staged.state, { id: 74, type: 'discardStaged' })

    for (const outcome of [staged, projected, missing, committed, discarded]) {
      expect(structuredClone(outcome.response)).toEqual(outcome.response)
    }
  })

  it('never mutates staged request inputs or the staged dataset', () => {
    const current = importedState()
    const bytes = encode(STAGED_CSV)
    const bytesSnapshot = Array.from(bytes)
    const staged = handle(current.state, {
      id: 80,
      type: 'stageImport',
      revision: 5,
      bytes,
      settings: SETTINGS,
    })
    expect(Array.from(bytes)).toEqual(bytesSnapshot)

    const stagedSnapshot = structuredClone(staged.state.staged)
    const operations: Operation[] = [TRIM_ALL, { type: 'removeEmptyRows' }]
    handle(staged.state, { id: 81, type: 'projectReplay', revision: 5, operations })

    expect(staged.state.staged).toEqual(stagedSnapshot)
    expect(staged.state.current).toBe(current.state.current)
    expect(operations).toEqual([TRIM_ALL, { type: 'removeEmptyRows' }])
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

    const datasetSnapshot = structuredClone(imported.state.current?.dataset)
    const operations: Operation[] = [TRIM_ALL, { type: 'removeEmptyRows' }]

    handle(imported.state, { id: 31, type: 'apply', revision: 8, operations })
    handle(imported.state, {
      id: 32,
      type: 'preview',
      revision: 8,
      operations,
      candidate: TRIM_ALL,
    })

    expect(imported.state.current?.dataset).toEqual(datasetSnapshot)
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

describe('worker XLSX export preparation', () => {
  it('captures the cleaned dataset in the worker without transferring source bytes again', () => {
    const { state } = importedState()
    const prepared = prepareXlsxExport(state, {
      id: 80,
      type: 'exportXlsx',
      revision: 4,
      operations: [TRIM_ALL],
    })

    expect(prepared.response).toBeUndefined()
    if (prepared.response !== undefined) return
    expect(prepared.dataset.columns).toHaveLength(2)
    expect(prepared.dataset.rows).toEqual([
      ['1', 'Ada'],
      ['2', 'Grace'],
    ])
    expect(prepared.state.current?.revision).toBe(4)
  })

  it('requires the matching workspace revision before starting a writer', () => {
    const { state } = importedState()
    const prepared = prepareXlsxExport(state, {
      id: 81,
      type: 'exportXlsx',
      revision: 99,
      operations: [],
    })

    expect(prepared.response).toEqual({ id: 81, type: 'needImport', revision: 99 })
    expect(prepared.dataset).toBeUndefined()
  })
})

