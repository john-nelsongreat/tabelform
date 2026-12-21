import { describe, expect, test, vi } from 'vitest'

import {
  ExistingWorkbookWriterCancelledError,
  ExistingWorkbookWriterEngine,
  ExistingWorkbookWritebackDisabledError,
} from '../../src/compute/existing-workbook-writer-engine'
import type {
  ExistingWorkbookWriterRequest,
  ExistingWorkbookWriterResponse,
} from '../../src/compute/existing-workbook-writer-protocol'
import { isExistingWorkbookWritebackEnabled } from '../../src/core/excel/existing-workbook-writer-gate'

class FakeWorker {
  onmessage: ((event: MessageEvent<ExistingWorkbookWriterResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent) => void) | null = null
  terminated = false
  readonly sent: { message: ExistingWorkbookWriterRequest; transfer: Transferable[] }[] = []
  throwOnPostMessage: Error | null = null

  postMessage(message: ExistingWorkbookWriterRequest, transfer: Transferable[] = []): void {
    if (this.throwOnPostMessage) throw this.throwOnPostMessage
    this.sent.push({ message, transfer })
  }

  terminate(): void {
    this.terminated = true
  }

  respond(response: ExistingWorkbookWriterResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<ExistingWorkbookWriterResponse>)
  }

  fail(message: string): void {
    this.onerror?.({ message } as ErrorEvent)
  }

  messageError(): void {
    this.onmessageerror?.({} as MessageEvent)
  }
}

const EDITS = [
  { sheet: 'Data', cell: 'A1', valueType: 'text' as const, value: 'updated' },
]

function setup() {
  const workers: FakeWorker[] = []
  const engine = new ExistingWorkbookWriterEngine({
    enableForTests: true,
    wasmModuleUrl: new URL('/pkg/preservation_writer.js', window.location.origin).href,
    createWorker: () => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker as unknown as Worker
    },
  })
  return { engine, workers, worker: () => workers[workers.length - 1]! }
}

async function initialize(worker: FakeWorker): Promise<void> {
  const init = worker.sent[0]!
  expect(init.message.type).toBe('init')
  worker.respond({ type: 'ready', ok: true })
  await Promise.resolve()
}

describe('ExistingWorkbookWriterEngine', () => {
  test('release gate is hard-disabled by default and creates no Worker', async () => {
    expect(isExistingWorkbookWritebackEnabled()).toBe(false)
    const createWorker = vi.fn(() => new FakeWorker() as unknown as Worker)
    const engine = new ExistingWorkbookWriterEngine({ createWorker })

    await expect(engine.editCells(new Uint8Array([1, 2]), EDITS)).rejects.toBeInstanceOf(
      ExistingWorkbookWritebackDisabledError,
    )
    expect(createWorker).not.toHaveBeenCalled()
  })

  test('stages validated output in a Worker without transferring or mutating source bytes', async () => {
    const { engine, worker } = setup()
    const source = new Uint8Array([1, 2, 3, 4])
    const promise = engine.editCells(source, EDITS)

    expect(worker().sent[0]!.message).toEqual({
      type: 'init',
      wasmModuleUrl: new URL('/pkg/preservation_writer.js', window.location.origin).href,
    })
    await initialize(worker())

    const request = worker().sent[1]!
    expect(request.message.type).toBe('editCells')
    if (request.message.type !== 'editCells') throw new Error('unreachable')
    expect([...new Uint8Array(request.message.bytes)]).toEqual([1, 2, 3, 4])
    expect(request.message.bytes).not.toBe(source.buffer)
    expect(request.transfer).toEqual([request.message.bytes])
    expect([...source]).toEqual([1, 2, 3, 4])

    const output = new Uint8Array([9, 8, 7]).buffer
    worker().respond({
      type: 'editResult',
      id: request.message.id,
      ok: true,
      bytes: output,
      sourceBytes: 4,
      outputBytes: 3,
      editCount: 1,
      reopened: { ok: true, sheetCount: 1 },
    })

    const staged = await promise
    expect(staged).toMatchObject({
      sourceBytes: 4,
      outputBytes: 3,
      editsApplied: 1,
      reopened: { ok: true, sheetCount: 1 },
    })
    expect([...staged.bytes]).toEqual([9, 8, 7])
    expect([...source]).toEqual([1, 2, 3, 4])
  })

  test('typed writer refusals return no staged output', async () => {
    const { engine, worker } = setup()
    const promise = engine.editCells(new Uint8Array([1, 2]), EDITS)
    await initialize(worker())
    const request = worker().sent[1]!
    if (request.message.type !== 'editCells') throw new Error('unreachable')

    worker().respond({
      type: 'editResult',
      id: request.message.id,
      ok: false,
      code: 'formula-cell',
      message: 'formula-cell: target formula cannot be replaced',
    })
    await expect(promise).rejects.toMatchObject({
      name: 'ExistingWorkbookWriterError',
      code: 'formula-cell',
    })
  })

  test('cancellation terminates the Worker and rejects without partial bytes', async () => {
    const { engine, worker } = setup()
    const promise = engine.editCells(new Uint8Array([1, 2]), EDITS)
    await initialize(worker())
    expect(worker().sent[1]!.message.type).toBe('editCells')

    engine.cancelPending()
    await expect(promise).rejects.toBeInstanceOf(ExistingWorkbookWriterCancelledError)
    expect(worker().terminated).toBe(true)
  })

  test('Worker failure rejects pending work and the next request starts a fresh Worker', async () => {
    const { engine, workers, worker } = setup()
    const first = engine.editCells(new Uint8Array([1]), EDITS)
    await initialize(worker())
    worker().fail('worker crashed')
    await expect(first).rejects.toMatchObject({
      name: 'ExistingWorkbookWriterError',
      code: 'worker-failed',
    })
    expect(worker().terminated).toBe(true)

    const second = engine.editCells(new Uint8Array([2]), EDITS)
    expect(workers).toHaveLength(2)
    await initialize(worker())
    const request = worker().sent[1]!
    if (request.message.type !== 'editCells') throw new Error('unreachable')
    worker().respond({
      type: 'editResult',
      id: request.message.id,
      ok: true,
      bytes: new Uint8Array([3]).buffer,
      sourceBytes: 1,
      outputBytes: 1,
      editCount: 1,
      reopened: { ok: true },
    })
    await expect(second).resolves.toMatchObject({ outputBytes: 1 })
  })

  test('rejects output metadata mismatch and never resolves a staged workbook', async () => {
    const { engine, worker } = setup()
    const promise = engine.editCells(new Uint8Array([1, 2]), EDITS)
    await initialize(worker())
    const request = worker().sent[1]!
    if (request.message.type !== 'editCells') throw new Error('unreachable')
    worker().respond({
      type: 'editResult',
      id: request.message.id,
      ok: true,
      bytes: new Uint8Array([3]).buffer,
      sourceBytes: 99,
      outputBytes: 1,
      editCount: 1,
      reopened: { ok: true },
    })
    await expect(promise).rejects.toMatchObject({
      name: 'ExistingWorkbookWriterError',
      code: 'worker-result-mismatch',
    })
  })

  test('rejects source mutation while the staged result is being produced', async () => {
    const { engine, worker } = setup()
    const source = new Uint8Array([1, 2])
    const promise = engine.editCells(source, EDITS)
    await initialize(worker())
    const request = worker().sent[1]!
    if (request.message.type !== 'editCells') throw new Error('unreachable')
    source[0] = 9
    worker().respond({
      type: 'editResult',
      id: request.message.id,
      ok: true,
      bytes: new Uint8Array([3]).buffer,
      sourceBytes: 2,
      outputBytes: 1,
      editCount: 1,
      reopened: { ok: true },
    })
    await expect(promise).rejects.toMatchObject({
      name: 'ExistingWorkbookWriterError',
      code: 'source-mutated',
    })
  })

  test('postMessage failure rejects the request and dispose terminates the Worker', async () => {
    const worker = new FakeWorker()
    const engine = new ExistingWorkbookWriterEngine({
      enableForTests: true,
      wasmModuleUrl: new URL('/pkg/preservation_writer.js', window.location.origin).href,
      createWorker: () => worker as unknown as Worker,
    })
    worker.throwOnPostMessage = new Error('init post failed')
    await expect(engine.editCells(new Uint8Array([1]), EDITS)).rejects.toThrow('init post failed')
    expect(worker.terminated).toBe(true)
    engine.dispose()
  })
})
