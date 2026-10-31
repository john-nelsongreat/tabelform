// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { WorkerEngine } from '../../src/compute/WorkerEngine'
import type { ComputeRequest, ComputeResponse } from '../../src/compute/protocol'
import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations, previewStep } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import type { Dataset } from '../../src/core/types'
import { handle, initialWorkerState, type WorkerState } from '../../src/worker/handle-message'

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** Runs the real worker handler, so the engine is exercised against genuine results. */
class FakeWorker {
  static instances: FakeWorker[] = []

  onmessage: ((event: MessageEvent<ComputeResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent) => void) | null = null
  state: WorkerState = initialWorkerState
  readonly received: { message: ComputeRequest; transfer: Transferable[] }[] = []
  autoRespond = true
  terminated = false

  constructor() {
    FakeWorker.instances.push(this)
  }

  postMessage(message: ComputeRequest, transfer: Transferable[] = []): void {
    this.received.push({ message, transfer })
    if (!this.autoRespond) return
    const outcome = handle(this.state, message)
    this.state = outcome.state
    this.respond(outcome.response)
  }

  respond(response: ComputeResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<ComputeResponse>)
  }

  crash(message = 'boom'): void {
    this.onerror?.({ message } as ErrorEvent)
  }

  terminate(): void {
    this.terminated = true
  }

  asWorker(): Worker {
    return this as unknown as Worker
  }
}

function lastRequest(fake: FakeWorker): ComputeRequest {
  const entry = fake.received.at(-1)
  if (entry === undefined) throw new Error('no request was posted')
  return entry.message
}

function replyWithHandle(fake: FakeWorker, request: ComputeRequest): void {
  const outcome = handle(fake.state, request)
  fake.state = outcome.state
  fake.respond(outcome.response)
}

async function importDataset(engine: WorkerEngine, bytes: Uint8Array, revision = 1): Promise<Dataset> {
  const result = await engine.import({ revision, bytes, settings: {} })
  if (!result.ok) throw new Error('the test import failed')
  return result.dataset
}

describe('WorkerEngine', () => {
  beforeEach(() => {
    FakeWorker.instances = []
  })

  it('uses one lazily created worker for imports, applies and previews', async () => {
    const fake = new FakeWorker()
    const createWorker = vi.fn(() => fake.asWorker())
    const engine = new WorkerEngine({ createWorker })
    const bytes = encode('id,name\n1, Ada \n2,Grace\n')

    expect(createWorker).not.toHaveBeenCalled()

    const imported = await engine.import({ revision: 3, bytes, settings: {} })
    expect(imported).toEqual(importCsv(bytes, {}))
    expect(createWorker).toHaveBeenCalledTimes(1)

    if (!imported.ok) throw new Error('the test import failed')
    const dataset = imported.dataset
    const applied = await engine.apply({ revision: 3, dataset, operations: [TRIM_ALL] })
    expect(applied).toEqual(applyOperations(dataset, [TRIM_ALL]))
    const previewed = await engine.preview({
      revision: 3,
      dataset,
      operations: [],
      candidate: TRIM_ALL,
    })
    expect(previewed).toEqual(previewStep(dataset, [], TRIM_ALL))
    expect(createWorker).toHaveBeenCalledTimes(1)
    expect(FakeWorker.instances).toHaveLength(1)
  })

  it("sends the worker a transferred copy and never touches the caller's bytes", async () => {
    const fake = new FakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const original = encode('id,name\n1,Ada\n')
    const snapshot = Array.from(original)

    await engine.import({ revision: 1, bytes: original, settings: {} })

    const entry = fake.received[0]
    if (entry === undefined || entry.message.type !== 'import') throw new Error('no import was posted')
    expect(entry.message.bytes).not.toBe(original)
    expect(entry.message.bytes.buffer).not.toBe(original.buffer)
    expect(Array.from(entry.message.bytes)).toEqual(snapshot)
    expect(entry.transfer).toEqual([entry.message.bytes.buffer])
    expect(Array.from(original)).toEqual(snapshot)
  })

  it('matches responses by id when results arrive out of order', async () => {
    const fake = new FakeWorker()
    fake.autoRespond = false
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })

    const importPromise = engine.import({ revision: 1, bytes: encode('id,name\n1,Ada\n'), settings: {} })
    replyWithHandle(fake, lastRequest(fake))
    const imported = await importPromise
    if (!imported.ok) throw new Error('the test import failed')
    const dataset = imported.dataset

    const first = engine.apply({ revision: 1, dataset, operations: [TRIM_ALL] })
    const second = engine.apply({ revision: 1, dataset, operations: [] })

    const entries = fake.received.slice(-2).map((entry) => entry.message)
    const [firstRequest, secondRequest] = entries
    if (firstRequest === undefined || secondRequest === undefined) throw new Error('missing requests')
    expect(new Set(fake.received.map((entry) => entry.message.id)).size).toBe(3)

    // An unknown id must be ignored, not crash the engine.
    fake.respond({ id: 999, type: 'needImport', revision: 1 })
    replyWithHandle(fake, secondRequest)
    replyWithHandle(fake, firstRequest)

    expect(await first).toEqual(applyOperations(dataset, [TRIM_ALL]))
    expect(await second).toEqual(applyOperations(dataset, []))
  })

  it('resends the retained import once when the worker reports a missing dataset', async () => {
    const fake = new FakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const bytes = encode('id,name\n1, Ada \n2,Grace\n')
    const dataset = await importDataset(engine, bytes)

    // Simulate a worker that kept running but lost its cache.
    fake.state = initialWorkerState
    const applied = await engine.apply({ revision: 1, dataset, operations: [TRIM_ALL] })

    expect(fake.received.map((entry) => entry.message.type)).toEqual([
      'import',
      'apply',
      'import',
      'apply',
    ])
    const resent = fake.received[2]?.message
    if (resent === undefined || resent.type !== 'import') throw new Error('no import was resent')
    expect(resent.revision).toBe(1)
    expect(Array.from(resent.bytes)).toEqual(Array.from(bytes))
    expect(applied).toEqual(applyOperations(dataset, [TRIM_ALL]))
  })

  it('rejects when the worker asks for the import a second time', async () => {
    const fake = new FakeWorker()
    fake.autoRespond = false
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })

    const importPromise = engine.import({ revision: 1, bytes: encode('id,name\n1,Ada\n'), settings: {} })
    replyWithHandle(fake, lastRequest(fake))
    const imported = await importPromise
    if (!imported.ok) throw new Error('the test import failed')
    const dataset = imported.dataset

    const applyPromise = engine.apply({ revision: 1, dataset, operations: [TRIM_ALL] })
    const rejected = expect(applyPromise).rejects.toThrow('a second time')

    fake.respond({ id: lastRequest(fake).id, type: 'needImport', revision: 1 })
    await flush()
    const resendImport = lastRequest(fake)
    expect(resendImport.type).toBe('import')
    replyWithHandle(fake, resendImport)
    await flush()

    const repeatedApply = lastRequest(fake)
    expect(repeatedApply.type).toBe('apply')
    fake.respond({ id: repeatedApply.id, type: 'needImport', revision: 1 })
    await rejected
  })

  it('rejects pending work on a worker error and runs later calls on the main thread', async () => {
    const fake = new FakeWorker()
    const onFallback = vi.fn()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker(), onFallback })
    const bytes = encode('id,name\n1, Ada \n2,Grace\n')
    const dataset = await importDataset(engine, bytes)

    fake.autoRespond = false
    const pending = engine.apply({ revision: 1, dataset, operations: [TRIM_ALL] })
    const rejected = expect(pending).rejects.toThrow(
      'The background worker stopped unexpectedly: boom',
    )
    fake.crash('boom')
    await rejected

    expect(fake.terminated).toBe(true)
    expect(onFallback).toHaveBeenCalledTimes(1)
    const fallbackError = onFallback.mock.calls[0]?.[0]
    expect(fallbackError).toBeInstanceOf(Error)
    expect((fallbackError as Error).message).toBe('The background worker stopped unexpectedly: boom')

    expect(await engine.apply({ revision: 1, dataset, operations: [TRIM_ALL] })).toEqual(
      applyOperations(dataset, [TRIM_ALL]),
    )
    expect(
      await engine.preview({ revision: 1, dataset, operations: [], candidate: TRIM_ALL }),
    ).toEqual(previewStep(dataset, [], TRIM_ALL))
    expect(onFallback).toHaveBeenCalledTimes(1)
    expect(FakeWorker.instances).toHaveLength(1)
  })

  it('falls back once when the worker constructor throws', async () => {
    const failure = new Error('worker start failed')
    const createWorker = vi.fn(() => {
      throw failure
    })
    const onFallback = vi.fn()
    const engine = new WorkerEngine({ createWorker, onFallback })
    const bytes = encode('id,name\n1,Ada\n')

    expect(await engine.import({ revision: 1, bytes, settings: {} })).toEqual(importCsv(bytes, {}))
    expect(onFallback).toHaveBeenCalledWith(failure)

    expect(await engine.import({ revision: 2, bytes, settings: {} })).toEqual(importCsv(bytes, {}))
    expect(createWorker).toHaveBeenCalledTimes(1)
    expect(onFallback).toHaveBeenCalledTimes(1)
  })

  it('falls back when the environment has no Worker constructor', async () => {
    const holder = globalThis as unknown as Record<string, unknown>
    const original = holder.Worker
    delete holder.Worker
    try {
      const onFallback = vi.fn()
      const engine = new WorkerEngine({ onFallback })
      const bytes = encode('id,name\n1,Ada\n')

      expect(await engine.import({ revision: 1, bytes, settings: {} })).toEqual(importCsv(bytes, {}))
      expect(onFallback).toHaveBeenCalledTimes(1)
      expect((onFallback.mock.calls[0]?.[0] as Error).message).toBe(
        'Web Workers are not available in this browser.',
      )
      await engine.import({ revision: 2, bytes, settings: {} })
      expect(onFallback).toHaveBeenCalledTimes(1)
    } finally {
      if (original !== undefined) holder.Worker = original
    }
  })

  it('surfaces a failed response without switching to the fallback', async () => {
    const fake = new FakeWorker()
    fake.autoRespond = false
    const onFallback = vi.fn()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker(), onFallback })

    const importPromise = engine.import({ revision: 1, bytes: encode('id,name\n1,Ada\n'), settings: {} })
    const rejected = expect(importPromise).rejects.toThrow('parse exploded')
    fake.respond({ id: lastRequest(fake).id, type: 'failed', message: 'parse exploded' })
    await rejected
    expect(onFallback).not.toHaveBeenCalled()

    fake.autoRespond = true
    const bytes = encode('id,name\n1,Ada\n')
    expect(await engine.import({ revision: 2, bytes, settings: {} })).toEqual(importCsv(bytes, {}))
  })
})
