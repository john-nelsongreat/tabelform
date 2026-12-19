// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { MainThreadEngine } from '../../src/compute/MainThreadEngine'
import { WorkerEngine } from '../../src/compute/WorkerEngine'
import type { ComputeEngine } from '../../src/compute/compute-engine'
import type { ComputeRequest, ComputeResponse } from '../../src/compute/protocol'
import { createExportFile } from '../../src/core/export/result'
import type { SerializeOptions } from '../../src/core/export/serialize'
import { serializeCsv } from '../../src/core/export/serialize'
import { applyOperations } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import type { Dataset } from '../../src/core/types'
import { handle, initialWorkerState } from '../../src/worker/handle-message'

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }
const FAILING: Operation[] = [
  { type: 'trim', scope: { kind: 'columns', columns: [{ name: 'missing', occurrence: 1 }] } },
]
const FORMULA_FIXTURE = readFileSync('fixtures/formula-like.csv')

interface InProcessWorker {
  onmessage: ((event: MessageEvent<ComputeResponse>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: ((event: MessageEvent) => void) | null
  postMessage(message: ComputeRequest, transfer?: Transferable[]): void
  terminate(): void
}

/** Answers every request through the pure handler, so both engines share one contract. */
function createInProcessWorker(): Worker {
  let state = initialWorkerState
  const worker: InProcessWorker = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message) {
      const outcome = handle(state, message)
      state = outcome.state
      queueMicrotask(() => {
        worker.onmessage?.({ data: outcome.response } as MessageEvent<ComputeResponse>)
      })
    },
    terminate() {},
  }
  return worker as unknown as Worker
}

const engines: [string, () => ComputeEngine][] = [
  ['MainThreadEngine', () => new MainThreadEngine()],
  ['WorkerEngine', () => new WorkerEngine({ createWorker: createInProcessWorker })],
]

async function importFormulaFixture(engine: ComputeEngine): Promise<Dataset> {
  const imported = await engine.import({ revision: 1, bytes: FORMULA_FIXTURE, settings: {} })
  if (!imported.ok) throw new Error('the formula fixture should import')
  return imported.dataset
}

const OPTION_COMBINATIONS: SerializeOptions[] = [
  { bom: false, newline: 'crlf', mitigateFormulaLike: false, delimiter: ',' },
  { bom: true, newline: 'crlf', mitigateFormulaLike: false, delimiter: ',' },
  { bom: false, newline: 'lf', mitigateFormulaLike: false, delimiter: ',' },
  { bom: true, newline: 'lf', mitigateFormulaLike: true, delimiter: ',' },
]

describe.each(engines)('%s export contract', (_name, createEngine) => {
  it('reports the summary of the final working data', async () => {
    const engine = createEngine()
    const dataset = await importFormulaFixture(engine)

    const analyzed = await engine.analyzeExport({ revision: 1, dataset, operations: [] })

    expect(analyzed).toEqual({
      ok: true,
      summary: {
        rowCount: 4,
        columnCount: 2,
        headerNotes: { emptyHeaderCount: 0, duplicateHeaderCount: 0, generatedHeaderCount: 0 },
        nonAsciiCellCount: 0,
        formula: {
          flaggedCellCount: 2,
          flaggedHeaderCount: 0,
          flaggedColumnIds: ['col2'],
          examples: [
            { rowSource: 1, columnId: 'col2', value: '=1+2' },
            { rowSource: 2, columnId: 'col2', value: '@SUM(A1)' },
          ],
        },
      },
    })
  })

  it('reports the non-ASCII cell count of the final working data', async () => {
    const engine = createEngine()
    const bytes = new TextEncoder().encode('id,name\n1,José\n2,Adékúnlé\n3,Grace\n')
    const imported = await engine.import({ revision: 1, bytes, settings: {} })
    if (!imported.ok) throw new Error('the fixture should import')

    const analyzed = await engine.analyzeExport({
      revision: 1,
      dataset: imported.dataset,
      operations: [TRIM_ALL],
    })
    if (!analyzed.ok) throw new Error('the analysis should succeed')
    expect(analyzed.summary.nonAsciiCellCount).toBe(2)

    const exported = await engine.exportCsv({
      revision: 1,
      dataset: imported.dataset,
      operations: [TRIM_ALL],
      options: OPTION_COMBINATIONS[0]!,
    })
    if (!exported.ok) throw new Error('the export should succeed')
    expect(exported.summary.nonAsciiCellCount).toBe(2)
  })

  it('produces identical bytes and figures for every option combination', async () => {
    const engine = createEngine()
    const dataset = await importFormulaFixture(engine)
    const applied = applyOperations(dataset, [TRIM_ALL])
    if (!applied.ok) throw new Error('the fixture should apply')

    for (const options of OPTION_COMBINATIONS) {
      const exported = await engine.exportCsv({
        revision: 1,
        dataset,
        operations: [TRIM_ALL],
        options,
      })

      expect(exported).toEqual(createExportFile(applied.dataset, applied.rowSources, options))
      if (!exported.ok) throw new Error('the export should succeed')
      expect(exported.bytes.slice(0, 3)).toBeInstanceOf(Uint8Array)
      expect(new TextDecoder().decode(exported.bytes)).toBe(
        serializeCsv(applied.dataset, options),
      )
    }
  })

  it('returns the same plain errors for failed operations', async () => {
    const engine = createEngine()
    const dataset = await importFormulaFixture(engine)
    const applied = applyOperations(dataset, FAILING)
    if (applied.ok) throw new Error('the failing operations should fail')

    await expect(
      engine.analyzeExport({ revision: 1, dataset, operations: FAILING }),
    ).resolves.toEqual({ ok: false, errors: applied.errors })
    await expect(
      engine.exportCsv({
        revision: 1,
        dataset,
        operations: FAILING,
        options: OPTION_COMBINATIONS[0]!,
      }),
    ).resolves.toEqual({ ok: false, errors: applied.errors })
  })

  it('never mutates the supplied dataset or operations', async () => {
    const engine = createEngine()
    const dataset = await importFormulaFixture(engine)
    const datasetSnapshot = structuredClone(dataset)
    const operations: Operation[] = [TRIM_ALL, { type: 'removeEmptyRows' }]
    const operationsSnapshot = structuredClone(operations)

    await engine.analyzeExport({ revision: 1, dataset, operations })
    await engine.exportCsv({
      revision: 1,
      dataset,
      operations,
      options: OPTION_COMBINATIONS[3]!,
    })

    expect(dataset).toEqual(datasetSnapshot)
    expect(operations).toEqual(operationsSnapshot)
  })
})
