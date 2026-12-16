// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { WorkerEngine } from '../../src/compute/WorkerEngine'
import type { ComputeRequest, ComputeResponse } from '../../src/compute/protocol'
import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations, previewStep } from '../../src/core/operations/applyOperations'
import type { Operation } from '../../src/core/schemas/operations'
import type { Dataset } from '../../src/core/types'
import { handle, initialWorkerState, prepareXlsxExport, type WorkerState } from '../../src/worker/handle-message'
import { createXlsxWorkbook } from '../../src/worker/xlsx-writer'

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
    if (message.type === 'cancelXlsxExport') return
    if (message.type === 'exportXlsx') {
      const prepared = prepareXlsxExport(this.state, message)
      this.state = prepared.state
      if (prepared.response !== undefined) {
        this.respond(prepared.response)
        return
      }
      void createXlsxWorkbook(prepared.dataset).then((result) => {
        this.respond({
          id: message.id,
          type: 'exportXlsxResult',
          revision: message.revision,
          result,
        })
      })
      return
    }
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

  corruptMessage(): void {
    this.onmessageerror?.({} as MessageEvent)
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

  it('creates an XLSX workbook from the cached dataset inside the worker', async () => {
    const fake = new FakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const bytes = encode('id,name\n001,Ada\n')
    const dataset = await importDataset(engine, bytes, 6)

    const result = await engine.exportXlsx({ revision: 6, dataset, operations: [TRIM_ALL] })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.byteLength).toBeGreaterThan(0)
    expect(result.blob.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(fake.received.at(-1)?.message.type).toBe('exportXlsx')
  })

  it('sends an explicit cancellation message to the worker for an in-flight XLSX export', async () => {
    const fake = new FakeWorker()
    fake.autoRespond = false
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const bytes = encode('id,name\\n001,Ada\\n')
    const dataset = await importDataset(engine, bytes, 7)
    const controller = new AbortController()

    const pending = engine.exportXlsx({
      revision: 7,
      dataset,
      operations: [],
      signal: controller.signal,
    })
    await flush()
    const exportRequest = lastRequest(fake)
    expect(exportRequest.type).toBe('exportXlsx')

    controller.abort()
    const cancelRequest = lastRequest(fake)
    expect(cancelRequest.type).toBe('cancelXlsxExport')
    if (cancelRequest.type !== 'cancelXlsxExport') return
    expect(cancelRequest.targetId).toBe(exportRequest.id)

    fake.respond({
      id: exportRequest.id,
      type: 'exportXlsxResult',
      revision: 7,
      result: { ok: false, code: 'cancelled', message: 'The XLSX export was cancelled.' },
    })
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'cancelled' })
  })

  it('does not fall back to main-thread XLSX generation when Workers are unavailable', async () => {
    const engine = new WorkerEngine({ createWorker: () => {
      throw new Error('worker unavailable')
    } })
    const dataset = {
      columns: [{ id: 'id', name: 'id', occurrence: 1, rawHeader: 'id', synthetic: false }],
      rows: [['1']],
    }
    const result = await engine.exportXlsx({ revision: 1, dataset, operations: [] })
    expect(result).toMatchObject({ ok: false, code: 'writer-failed' })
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

describe('WorkerEngine staged imports', () => {
  beforeEach(() => {
    FakeWorker.instances = []
  })

  it("sends a transferred copy of the staged bytes and never touches the caller's buffer", async () => {
    const fake = new FakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const original = encode('id,city\n1,London\n')
    const snapshot = Array.from(original)

    await engine.stageImport({ revision: 1, bytes: original, settings: {} })

    const entry = fake.received[0]
    if (entry === undefined || entry.message.type !== 'stageImport') {
      throw new Error('no staged import was posted')
    }
    expect(entry.message.bytes).not.toBe(original)
    expect(entry.message.bytes.buffer).not.toBe(original.buffer)
    expect(Array.from(entry.message.bytes)).toEqual(snapshot)
    expect(entry.transfer).toEqual([entry.message.bytes.buffer])
    expect(original.buffer.byteLength).toBe(snapshot.length)
    expect(Array.from(original)).toEqual(snapshot)
  })

  it('resends the retained staged import once when the worker lost it', async () => {
    const fake = new FakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    const stagedBytes = encode('id, city \n1, London \n')
    const staged = await engine.stageImport({ revision: 2, bytes: stagedBytes, settings: {} })
    if (!staged.ok) throw new Error('the staged import should succeed')

    fake.state = { current: fake.state.current, staged: null }

    const projected = await engine.projectReplay({ revision: 2, operations: [TRIM_ALL] })

    expect(fake.received.map((entry) => entry.message.type)).toEqual([
      'stageImport',
      'projectReplay',
      'stageImport',
      'projectReplay',
    ])
    const resent = fake.received[2]?.message
    if (resent === undefined || resent.type !== 'stageImport') {
      throw new Error('no staged import was resent')
    }
    expect(resent.revision).toBe(2)
    expect(Array.from(resent.bytes)).toEqual(Array.from(stagedBytes))
    expect(projected).toEqual(applyOperations(staged.dataset, [TRIM_ALL]))
  })

  it('rejects when the worker asks for the staged import a second time', async () => {
    const fake = new FakeWorker()
    fake.autoRespond = false
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })

    const staging = engine.stageImport({
      revision: 2,
      bytes: encode('id, city \n1, London \n'),
      settings: {},
    })
    replyWithHandle(fake, lastRequest(fake))
    const staged = await staging
    if (!staged.ok) throw new Error('the staged import should succeed')

    const projection = engine.projectReplay({ revision: 2, operations: [TRIM_ALL] })
    const rejected = expect(projection).rejects.toThrow('a second time')

    fake.respond({ id: lastRequest(fake).id, type: 'needStagedImport', revision: 2 })
    await flush()
    const resend = lastRequest(fake)
    expect(resend.type).toBe('stageImport')
    replyWithHandle(fake, resend)
    await flush()

    const repeated = lastRequest(fake)
    expect(repeated.type).toBe('projectReplay')
    fake.respond({ id: repeated.id, type: 'needStagedImport', revision: 2 })
    await rejected
  })

  it('releases the staged bytes after a commit', async () => {
    const fake = new FakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    await engine.stageImport({
      revision: 2,
      bytes: encode('id,city\n1,London\n'),
      settings: {},
    })
    await engine.commitStaged({ revision: 2 })

    await expect(engine.projectReplay({ revision: 2, operations: [] })).rejects.toThrow(
      'no copy was kept',
    )
  })

  it('releases the staged bytes after a discard', async () => {
    const fake = new FakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    await engine.stageImport({
      revision: 2,
      bytes: encode('id,city\n1,London\n'),
      settings: {},
    })
    await engine.discardStaged()

    await expect(engine.projectReplay({ revision: 2, operations: [] })).rejects.toThrow(
      'no copy was kept',
    )
  })

  it('rejects a superseded staged import and delivers only the latest', async () => {
    const fake = new FakeWorker()
    fake.autoRespond = false
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })

    const first = engine.stageImport({ revision: 1, bytes: encode('id\n1\n'), settings: {} })
    const firstRequest = lastRequest(fake)
    const second = engine.stageImport({ revision: 2, bytes: encode('id\n2\n'), settings: {} })
    const secondRequest = lastRequest(fake)
    const rejectedFirst = expect(first).rejects.toThrow(
      'A newer staged import replaced this one.',
    )

    // The superseded request's response arrives late and must be ignored.
    replyWithHandle(fake, firstRequest)
    replyWithHandle(fake, secondRequest)

    await rejectedFirst
    const latest = await second
    if (!latest.ok) throw new Error('the latest staged import should succeed')
    expect(latest.dataset.rows).toEqual([['2']])
  })

  it('rejects a pending staged import as a plain error when the worker stops', async () => {
    const fake = new FakeWorker()
    fake.autoRespond = false
    const onFallback = vi.fn()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker(), onFallback })

    const staging = engine.stageImport({ revision: 1, bytes: encode('id\n1\n'), settings: {} })
    const rejected = expect(staging).rejects.toThrow(
      'The background worker stopped unexpectedly: boom',
    )
    fake.crash('boom')
    await rejected
    expect(onFallback).toHaveBeenCalledTimes(1)
  })

  it('rejects pending staged work as a plain error when a message cannot be read', async () => {
    const fake = new FakeWorker()
    const engine = new WorkerEngine({ createWorker: () => fake.asWorker() })
    await engine.stageImport({
      revision: 1,
      bytes: encode('id, city \n1, London \n'),
      settings: {},
    })

    fake.autoRespond = false
    const projection = engine.projectReplay({ revision: 1, operations: [TRIM_ALL] })
    const rejected = expect(projection).rejects.toThrow(
      'The background worker sent a message that could not be read.',
    )
    fake.corruptMessage()
    await rejected
  })
})
