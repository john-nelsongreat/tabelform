// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComputeRequest } from '../../src/compute/protocol'
import { createExportFile, createExportSummary } from '../../src/core/export/result'
import type { SerializeOptions } from '../../src/core/export/serialize'
import { serializeCsv } from '../../src/core/export/serialize'
import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import type { Dataset } from '../../src/core/types'
import { handle, initialWorkerState, type WorkerState } from '../../src/worker/handle-message'

vi.mock('../../src/core/operations/applyOperations', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/core/operations/applyOperations')>()
  return { ...actual, applyOperations: vi.fn(actual.applyOperations) }
})

const applySpy = vi.mocked(applyOperations)

const CSV = 'id, name \n1, =1+1 \n2,Ada\n3,  \n'
const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }
const OPTIONS: SerializeOptions = {
  bom: false,
  newline: 'crlf',
  mitigateFormulaLike: false,
  delimiter: ',',
}
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

function importedState(revision = 7): { state: WorkerState; dataset: Dataset } {
  const outcome = handle(initialWorkerState, {
    id: 1,
    type: 'import',
    revision,
    bytes: encode(CSV),
    settings: {},
  })
  if (outcome.response.type !== 'importResult' || !outcome.response.result.ok) {
    throw new Error('the test import did not produce a dataset')
  }
  return { state: outcome.state, dataset: outcome.response.result.dataset }
}

function expectedAnalysis(dataset: Dataset, operations: Operation[]) {
  const applied = applyOperations(dataset, operations)
  return applied.ok
    ? { ok: true as const, summary: createExportSummary(applied.dataset, applied.rowSources) }
    : { ok: false as const, errors: applied.errors }
}

function analyze(state: WorkerState, id: number, revision: number, operations: Operation[]) {
  return handle(state, { id, type: 'analyzeExport', revision, operations })
}

function exportCsv(
  state: WorkerState,
  id: number,
  revision: number,
  operations: Operation[],
  options: SerializeOptions = OPTIONS,
) {
  return handle(state, { id, type: 'exportCsv', revision, operations, options })
}

describe('worker analyzeExport', () => {
  beforeEach(() => {
    applySpy.mockClear()
  })

  it('reports the summary of the applied dataset exactly like the core functions', () => {
    const { state, dataset } = importedState()
    const expected = expectedAnalysis(dataset, [TRIM_ALL])

    const outcome = analyze(state, 2, 7, [TRIM_ALL])

    expect(outcome.response).toEqual({
      id: 2,
      type: 'analyzeResult',
      revision: 7,
      result: expected,
    })
    expect(outcome.state.current).toBe(state.current)
    expect(outcome.state.staged).toBe(state.staged)
  })

  it('reports formula-like values from the final working data', () => {
    const { state } = importedState()

    const outcome = analyze(state, 3, 7, [TRIM_ALL])

    if (outcome.response.type !== 'analyzeResult' || !outcome.response.result.ok) {
      throw new Error('the export analysis should succeed')
    }
    expect(outcome.response.result.summary.rowCount).toBe(3)
    expect(outcome.response.result.summary.columnCount).toBe(2)
    expect(outcome.response.result.summary.formula).toEqual({
      flaggedCellCount: 1,
      flaggedHeaderCount: 0,
      flaggedColumnIds: ['col2'],
      examples: [{ rowSource: 1, columnId: 'col2', value: '=1+1' }],
    })
  })

  it('reports the non-ASCII cell count in the analysis and export summaries', () => {
    const bytes = encode('id,name\n1,José\n2,Adékúnlé\n3,Grace\n')
    const imported = handle(initialWorkerState, {
      id: 35,
      type: 'import',
      revision: 7,
      bytes,
      settings: {},
    })
    if (imported.response.type !== 'importResult' || !imported.response.result.ok) {
      throw new Error('the non-ASCII fixture should import')
    }

    const analyzed = analyze(imported.state, 36, 7, [TRIM_ALL])
    if (analyzed.response.type !== 'analyzeResult' || !analyzed.response.result.ok) {
      throw new Error('the export analysis should succeed')
    }
    expect(analyzed.response.result.summary.nonAsciiCellCount).toBe(2)

    const exported = exportCsv(imported.state, 37, 7, [TRIM_ALL])
    if (exported.response.type !== 'exportResult' || !exported.response.result.ok) {
      throw new Error('the export should succeed')
    }
    expect(exported.response.result.summary.nonAsciiCellCount).toBe(2)
  })

  it('answers needImport for an unknown revision and leaves the state untouched', () => {
    const { state } = importedState()

    const outcome = analyze(state, 4, 99, [TRIM_ALL])

    expect(outcome.response).toEqual({ id: 4, type: 'needImport', revision: 99 })
    expect(outcome.state).toBe(state)
  })

  it('returns the plain operation errors when the apply fails', () => {
    const { state, dataset } = importedState()
    const failing: Operation[] = [
      { type: 'trim', scope: { kind: 'columns', columns: [{ name: 'missing', occurrence: 1 }] } },
    ]
    const expected = expectedAnalysis(dataset, failing)
    expect(expected.ok).toBe(false)

    const outcome = analyze(state, 5, 7, failing)

    expect(outcome.response).toEqual({
      id: 5,
      type: 'analyzeResult',
      revision: 7,
      result: expected,
    })
  })
})

describe('worker exportCsv', () => {
  beforeEach(() => {
    applySpy.mockClear()
  })

  it('returns the same bytes and figures as the core export functions', () => {
    const { state, dataset } = importedState()
    const applied = applyOperations(dataset, [TRIM_ALL])
    if (!applied.ok) throw new Error('the fixture should apply')
    const expected = createExportFile(applied.dataset, applied.rowSources, OPTIONS)

    const outcome = exportCsv(state, 6, 7, [TRIM_ALL])

    expect(outcome.response).toEqual({
      id: 6,
      type: 'exportResult',
      revision: 7,
      result: expected,
    })
    if (outcome.response.type !== 'exportResult' || !outcome.response.result.ok) {
      throw new Error('the export should succeed')
    }
    expect(new TextDecoder().decode(outcome.response.result.bytes)).toBe(
      serializeCsv(applied.dataset, OPTIONS),
    )
    expect(outcome.response.result.byteLength).toBe(expected.byteLength)
  })

  it('adds the UTF-8 BOM only when requested', () => {
    const { state } = importedState()

    const without = exportCsv(state, 7, 7, [TRIM_ALL], { ...OPTIONS, bom: false })
    const withBom = exportCsv(state, 8, 7, [TRIM_ALL], { ...OPTIONS, bom: true })
    if (
      without.response.type !== 'exportResult' ||
      !without.response.result.ok ||
      withBom.response.type !== 'exportResult' ||
      !withBom.response.result.ok
    ) {
      throw new Error('both exports should succeed')
    }

    expect(Array.from(without.response.result.bytes.slice(0, 3))).not.toEqual([0xef, 0xbb, 0xbf])
    expect(Array.from(withBom.response.result.bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    expect(withBom.response.result.byteLength).toBe(without.response.result.byteLength + 3)
    expect(new TextDecoder().decode(withBom.response.result.bytes)).toBe(
      new TextDecoder().decode(without.response.result.bytes),
    )
    expect(
      new TextDecoder('utf-8', { ignoreBOM: true })
        .decode(withBom.response.result.bytes)
        .charCodeAt(0),
    ).toBe(0xfeff)
  })

  it('answers needImport for an unknown revision and leaves the state untouched', () => {
    const { state } = importedState()

    const outcome = exportCsv(state, 9, 99, [TRIM_ALL])

    expect(outcome.response).toEqual({ id: 9, type: 'needImport', revision: 99 })
    expect(outcome.state).toBe(state)
  })

  it('returns the plain operation errors without bytes when the apply fails', () => {
    const { state, dataset } = importedState()
    const failing: Operation[] = [
      { type: 'trim', scope: { kind: 'columns', columns: [{ name: 'missing', occurrence: 1 }] } },
    ]
    const expected = expectedAnalysis(dataset, failing)

    const outcome = exportCsv(state, 10, 7, failing)

    expect(outcome.response).toEqual({
      id: 10,
      type: 'exportResult',
      revision: 7,
      result: expected,
    })
    if (outcome.response.type !== 'exportResult') throw new Error('unexpected response type')
    expect('bytes' in outcome.response.result).toBe(false)
  })
})

describe('worker export cache', () => {
  beforeEach(() => {
    applySpy.mockClear()
  })

  it('applies the same revision and operations once for analyze and export', () => {
    const { state } = importedState()
    applySpy.mockClear()

    const analyzed = analyze(state, 11, 7, [TRIM_ALL])
    const exported = exportCsv(analyzed.state, 12, 7, [TRIM_ALL])

    expect(applySpy).toHaveBeenCalledTimes(1)
    if (
      analyzed.response.type !== 'analyzeResult' ||
      !analyzed.response.result.ok ||
      exported.response.type !== 'exportResult' ||
      !exported.response.result.ok
    ) {
      throw new Error('both export requests should succeed')
    }
    expect(exported.response.result.summary).toEqual(analyzed.response.result.summary)
  })

  it('treats operations with the same content but a different key order as a cache hit', () => {
    const { state } = importedState()
    const columnsFirst: Operation[] = [
      { type: 'trim', scope: { kind: 'columns', columns: [{ name: 'id', occurrence: 1 }] } },
    ]
    const scopeFirst = [
      { scope: { columns: [{ occurrence: 1, name: 'id' }], kind: 'columns' }, type: 'trim' },
    ] as Operation[]
    applySpy.mockClear()

    const first = analyze(state, 13, 7, columnsFirst)
    analyze(first.state, 14, 7, scopeFirst)

    expect(applySpy).toHaveBeenCalledTimes(1)
  })

  it('applies again when the operations differ', () => {
    const { state } = importedState()
    applySpy.mockClear()

    const first = analyze(state, 15, 7, [TRIM_ALL])
    analyze(first.state, 16, 7, [])

    expect(applySpy).toHaveBeenCalledTimes(2)
  })

  it('never serves a cached result after a new import', () => {
    const { state } = importedState()
    const analyzed = analyze(state, 17, 7, [TRIM_ALL])
    const reimported = handle(analyzed.state, {
      id: 18,
      type: 'import',
      revision: 8,
      bytes: encode('id,name\n9, Grace \n'),
      settings: {},
    })
    expect(reimported.state.exportCache).toBeUndefined()
    if (reimported.response.type !== 'importResult' || !reimported.response.result.ok) {
      throw new Error('the second import should succeed')
    }
    const expected = expectedAnalysis(reimported.response.result.dataset, [TRIM_ALL])

    applySpy.mockClear()
    const fresh = analyze(reimported.state, 19, 8, [TRIM_ALL])

    expect(applySpy).toHaveBeenCalledTimes(1)
    expect(fresh.response).toEqual({
      id: 19,
      type: 'analyzeResult',
      revision: 8,
      result: expected,
    })
  })

  it('never serves a cached result after commitStaged', () => {
    const { state } = importedState()
    const analyzed = analyze(state, 20, 7, [TRIM_ALL])
    const stagedBytes = encode('id,name\n1,Staged\n')
    const staged = handle(analyzed.state, {
      id: 21,
      type: 'stageImport',
      revision: 9,
      bytes: stagedBytes,
      settings: {},
    })
    const committed = handle(staged.state, { id: 22, type: 'commitStaged', revision: 9 })
    expect(committed.state.exportCache).toBeUndefined()
    const stagedImport = importCsv(stagedBytes, {})
    if (!stagedImport.ok) throw new Error('the staged fixture should import')
    const expected = expectedAnalysis(stagedImport.dataset, [TRIM_ALL])

    applySpy.mockClear()
    const fresh = analyze(committed.state, 23, 9, [TRIM_ALL])

    expect(applySpy).toHaveBeenCalledTimes(1)
    expect(fresh.response).toEqual({
      id: 23,
      type: 'analyzeResult',
      revision: 9,
      result: expected,
    })
  })

  it('keeps the cache across a staged import because the current dataset is unchanged', () => {
    const { state } = importedState()
    const analyzed = analyze(state, 24, 7, [TRIM_ALL])
    const staged = handle(analyzed.state, {
      id: 25,
      type: 'stageImport',
      revision: 9,
      bytes: encode('id,name\n1,Staged\n'),
      settings: {},
    })

    applySpy.mockClear()
    analyze(staged.state, 26, 7, [TRIM_ALL])

    expect(applySpy).toHaveBeenCalledTimes(0)
  })

  it('does not let apply or preview populate the cache', () => {
    const { state } = importedState()

    const applied = handle(state, { id: 27, type: 'apply', revision: 7, operations: [TRIM_ALL] })
    const previewed = handle(state, {
      id: 28,
      type: 'preview',
      revision: 7,
      operations: [],
      candidate: TRIM_ALL,
    })

    expect(applied.state).toBe(state)
    expect(previewed.state).toBe(state)
    expect(state.exportCache).toBeUndefined()
  })

  it('never mutates the request operations or the caller state', () => {
    const { state } = importedState()
    const snapshot = structuredClone(state)
    const operations: Operation[] = [
      TRIM_ALL,
      { type: 'removeEmptyRows' },
      { type: 'trim', scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] } },
    ]
    const operationsSnapshot = structuredClone(operations)

    analyze(state, 29, 7, operations)
    exportCsv(state, 30, 7, operations)

    expect(state).toEqual(snapshot)
    expect(state.exportCache).toBeUndefined()
    expect(operations).toEqual(operationsSnapshot)
  })
})

describe('worker export responses', () => {
  it('survive a structured-clone round trip unchanged', () => {
    const { state } = importedState()
    const analyzed = analyze(state, 31, 7, [TRIM_ALL])
    const exported = exportCsv(analyzed.state, 32, 7, [TRIM_ALL], {
      ...OPTIONS,
      bom: true,
      newline: 'lf',
      mitigateFormulaLike: true,
    })
    const failed = exportCsv(state, 33, 7, [
      { type: 'trim', scope: { kind: 'columns', columns: [{ name: 'missing', occurrence: 1 }] } },
    ])

    for (const outcome of [analyzed, exported, failed]) {
      expect(structuredClone(outcome.response)).toEqual(outcome.response)
    }
  })

  it('remain plain request data', () => {
    const request: ComputeRequest = {
      id: 34,
      type: 'exportCsv',
      revision: 2,
      operations: [TRIM_ALL],
      options: OPTIONS,
    }

    const { id, ...payload } = request
    expect(id).toBe(34)
    expect(structuredClone(payload)).toEqual(payload)
  })
})
