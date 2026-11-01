// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { MainThreadEngine } from '../../src/compute/MainThreadEngine'
import { WorkerEngine } from '../../src/compute/WorkerEngine'
import type { ComputeEngine } from '../../src/compute/compute-engine'
import type { ComputeRequest, ComputeResponse } from '../../src/compute/protocol'
import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import { handle, initialWorkerState } from '../../src/worker/handle-message'

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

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

describe.each(engines)('%s replay contract', (_name, createEngine) => {
  it('stages, projects, commits and applies on the new current dataset', async () => {
    const engine = createEngine()
    const currentBytes = encode('id,name\n1, Ada \n2,Grace\n')
    const current = await engine.import({ revision: 1, bytes: currentBytes, settings: {} })
    if (!current.ok) throw new Error('the current import should succeed')
    expect(current).toEqual(importCsv(currentBytes, {}))

    const stagedBytes = encode('id, city \n1, London \n2,Paris\n')
    const staged = await engine.stageImport({ revision: 2, bytes: stagedBytes, settings: {} })
    if (!staged.ok) throw new Error('the staged import should succeed')
    expect(staged).toEqual(importCsv(stagedBytes, {}))

    const projected = await engine.projectReplay({ revision: 2, operations: [TRIM_ALL] })
    expect(projected).toEqual(applyOperations(staged.dataset, [TRIM_ALL]))

    await engine.commitStaged({ revision: 2 })

    const applied = await engine.apply({
      revision: 2,
      dataset: staged.dataset,
      operations: [TRIM_ALL],
    })
    expect(applied).toEqual(applyOperations(staged.dataset, [TRIM_ALL]))
  })

  it('discards a staged replay and leaves the current dataset unchanged', async () => {
    const engine = createEngine()
    const currentBytes = encode('id,name\n1, Ada \n2,Grace\n')
    const current = await engine.import({ revision: 1, bytes: currentBytes, settings: {} })
    if (!current.ok) throw new Error('the current import should succeed')

    const staged = await engine.stageImport({
      revision: 2,
      bytes: encode('id, city \n1, London \n'),
      settings: {},
    })
    if (!staged.ok) throw new Error('the staged import should succeed')
    await expect(engine.projectReplay({ revision: 2, operations: [] })).resolves.toEqual(
      applyOperations(staged.dataset, []),
    )

    await engine.discardStaged()

    const applied = await engine.apply({
      revision: 1,
      dataset: current.dataset,
      operations: [TRIM_ALL],
    })
    expect(applied).toEqual(applyOperations(current.dataset, [TRIM_ALL]))
  })

  it('returns identical results for repeated staged imports and projections', async () => {
    const engine = createEngine()
    const bytes = encode('id, city \n1, London \n')

    const firstStage = await engine.stageImport({ revision: 1, bytes, settings: {} })
    const secondStage = await engine.stageImport({ revision: 1, bytes, settings: {} })
    expect(secondStage).toEqual(firstStage)
    if (!firstStage.ok) throw new Error('the staged import should succeed')

    const firstProjection = await engine.projectReplay({ revision: 1, operations: [TRIM_ALL] })
    const secondProjection = await engine.projectReplay({ revision: 1, operations: [TRIM_ALL] })
    expect(secondProjection).toEqual(firstProjection)
    expect(firstProjection).toEqual(applyOperations(firstStage.dataset, [TRIM_ALL]))
  })
})
