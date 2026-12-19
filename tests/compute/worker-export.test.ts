// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'

import type { ComputeEngine } from '../../src/compute/compute-engine'
import type { ComputeRequest, ComputeResponse } from '../../src/compute/protocol'
import { WorkerEngine } from '../../src/compute/WorkerEngine'
import { createExportFile } from '../../src/core/export/result'
import type { SerializeOptions } from '../../src/core/export/serialize'
import { applyOperations } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import type { Dataset } from '../../src/core/types'
import { handle, initialWorkerState, type WorkerState } from '../../src/worker/handle-message'
import { responseTransfer } from '../../src/worker/post-response'

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }
const OPTIONS: SerializeOptions = {
  bom: true,
  newline: 'lf',
  mitigateFormulaLike: true,
  delimiter: ',',
}
const CSV = 'id, name \n1, =1+1 \n2,Ada\n'
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** Runs the real handler and delivers every response through the real transfer helper. */
class TransferringFakeWorker {
  static instances: TransferringFakeWorker[] = []

  onmessage: ((event: MessageEvent<ComputeResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent) => void) | null = null
  state: WorkerState = initialWorkerState
  readonly received: { message: ComputeRequest; transfer: Transferable[] }[] = []
  readonly responseTransferSizes: number[] = []
  autoRespond = true
  terminated = false

  constructor() {
    TransferringFakeWorker.instances.push(this)
  }

  postMessage(message: ComputeRequest, transfer: Transferable[] = []): void {
    this.received.push({ message, transfer })
    if (!this.autoRespond) return
    const outcome = handle(this.state, message)
    this.state = outcome.state
    this.deliver(outcome.response)
  }

  deliver(response: ComputeResponse): void {
    const transfer = responseTransfer(response)
    this.responseTransferSizes.push(transfer.length)
    this.respond(structuredClone(response, { transfer }))
  }

  respond(response: ComputeResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<ComputeResponse>)
  }

  terminate(): void {
    this.terminated = true
  }

  asWorker(): Worker {
    return this as unknown as Worker
  }
}

function lastRequest(fake: TransferringFakeWorker): ComputeRequest {
  const entry = fake.received.at(-1)
  if (entry === undefined) throw new Error('no request was posted')
  return entry.message
}

function replyWithHandle(fake: TransferringFakeWorker, request: ComputeRequest): void {
  const outcome = handle(fake.state, request)
  fake.state = outcome.state
  fake.deliver(outcome.response)
}

async function importDataset(engine: ComputeEngine): Promise<Dataset> {
  const imported = await engine.import({ revision: 1, bytes: encode(CSV), settings: {} })
  if (!imported.ok) throw new Error('the test import failed')
  return imported.dataset
}

function expectedExport(dataset: Dataset) {
  const applied = applyOperations(dataset, [TRIM_ALL])
  if (!applied.ok) throw new Error('the fixture should apply')
  return createExportFile(applied.dataset, applied.rowSources, OPTIONS)
}

describe('WorkerEngine export requests', () => {
  beforeEach(() => {
    TransferringFakeWorker.instances = []
  })

  it('receives transferred export bytes intact', async () => {
    const fake = new TransferringFakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const dataset = await importDataset(engine)
    const expected = expectedExport(dataset)

    const exported = await engine.exportCsv({
      revision: 1,
      dataset,
      operations: [TRIM_ALL],
      options: OPTIONS,
    })

    expect(exported).toEqual(expected)
    if (!exported.ok) throw new Error('the export should succeed')
    expect(exported.bytes).toBeInstanceOf(Uint8Array)
    expect(Array.from(exported.bytes)).toEqual(Array.from(expected.bytes))
    expect(fake.responseTransferSizes.at(-1)).toBe(1)
  })

  it('ignores a stale export response', async () => {
    const fake = new TransferringFakeWorker()
    fake.autoRespond = false
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const imported = engine.import({ revision: 1, bytes: encode(CSV), settings: {} })
    replyWithHandle(fake, lastRequest(fake))
    const result = await imported
    if (!result.ok) throw new Error('the test import failed')
    const expected = expectedExport(result.dataset)

    const exporting = engine.exportCsv({
      revision: 1,
      dataset: result.dataset,
      operations: [TRIM_ALL],
      options: OPTIONS,
    })
    const request = lastRequest(fake)
    let settled = false
    void exporting.finally(() => {
      settled = true
    })

    fake.respond({ id: 999, type: 'needImport', revision: 1 })
    await flush()
    expect(settled).toBe(false)

    replyWithHandle(fake, request)
    expect(await exporting).toEqual(expected)
  })

  it('resends the retained import once when the worker lost the dataset', async () => {
    const fake = new TransferringFakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const dataset = await importDataset(engine)
    const bytes = encode(CSV)
    fake.state = initialWorkerState

    const exported = await engine.exportCsv({
      revision: 1,
      dataset,
      operations: [TRIM_ALL],
      options: OPTIONS,
    })

    expect(fake.received.map((entry) => entry.message.type)).toEqual([
      'import',
      'exportCsv',
      'import',
      'exportCsv',
    ])
    const resent = fake.received[2]?.message
    if (resent === undefined || resent.type !== 'import') throw new Error('no import was resent')
    expect(resent.revision).toBe(1)
    expect(Array.from(resent.bytes)).toEqual(Array.from(bytes))
    expect(exported).toEqual(expectedExport(dataset))
  })

  it('surfaces a failed export response as a plain error', async () => {
    const fake = new TransferringFakeWorker()
    fake.autoRespond = false
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const imported = engine.import({ revision: 1, bytes: encode(CSV), settings: {} })
    replyWithHandle(fake, lastRequest(fake))
    const result = await imported
    if (!result.ok) throw new Error('the test import failed')

    const exporting = engine.exportCsv({
      revision: 1,
      dataset: result.dataset,
      operations: [TRIM_ALL],
      options: OPTIONS,
    })
    const rejected = expect(exporting).rejects.toThrow('export exploded')
    fake.respond({ id: lastRequest(fake).id, type: 'failed', message: 'export exploded' })
    await rejected
    expect(fake.responseTransferSizes.at(-1)).toBe(0)
  })
})
