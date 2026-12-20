import { describe, expect, test, vi } from 'vitest'

import {
  ExcelRequestCancelledError,
  isExcelRequestCancelled,
} from '../../src/compute/excel-engine'
import { ExcelWorkerEngine } from '../../src/compute/ExcelWorkerEngine'
import type { ExcelRequest, ExcelResponse } from '../../src/compute/excel-protocol'
import type { ExcelWorkbookInspectionResult } from '../../src/core/excel/inspect'

class FakeWorker {
  onmessage: ((event: MessageEvent<ExcelResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent) => void) | null = null
  terminated = false
  readonly sent: { message: ExcelRequest; transfer: Transferable[] }[] = []

  postMessage(message: ExcelRequest, transfer: Transferable[] = []): void {
    this.sent.push({ message, transfer })
  }

  terminate(): void {
    this.terminated = true
  }

  respond(response: ExcelResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<ExcelResponse>)
  }

  fail(message: string): void {
    this.onerror?.({ message } as ErrorEvent)
  }

  messageError(): void {
    this.onmessageerror?.({} as MessageEvent)
  }
}

const INSPECTION: ExcelWorkbookInspectionResult = {
  ok: false,
  errors: [{ code: 'not-xlsx', message: 'not a workbook' }],
}

function setup() {
  const workers: FakeWorker[] = []
  const engine = new ExcelWorkerEngine({
    createWorker: () => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker as unknown as Worker
    },
  })
  return { engine, workers, worker: () => workers[workers.length - 1]! }
}

describe('ExcelWorkerEngine', () => {
  test('sends inspection bytes as an owned transfer and leaves the caller copy intact', async () => {
    const { engine, worker } = setup()
    const bytes = new Uint8Array([1, 2, 3, 4])
    const promise = engine.inspect({
      revision: 5,
      workbookId: 'workbook-5',
      sourceFileId: 'source-5',
      fileName: 'workbook.xlsx',
      bytes,
    })

    const sent = worker().sent[0]!
    expect(sent.message).toMatchObject({
      type: 'excelInspect',
      revision: 5,
      workbookId: 'workbook-5',
      fileName: 'workbook.xlsx',
    })
    if (sent.message.type !== 'excelInspect') throw new Error('unreachable')
    expect(sent.message.bytes).not.toBe(bytes)
    expect([...sent.message.bytes]).toEqual([1, 2, 3, 4])
    expect(sent.transfer).toHaveLength(1)
    expect(sent.transfer[0]).toBe(sent.message.bytes.buffer)
    expect([...bytes]).toEqual([1, 2, 3, 4])

    worker().respond({
      id: sent.message.id,
      type: 'excelInspectResult',
      revision: 5,
      result: INSPECTION,
    })
    await expect(promise).resolves.toEqual(INSPECTION)
  })

  test('reuses the inspection Worker for worksheet extraction', async () => {
    const { engine, workers, worker } = setup()
    const inspection = engine.inspect({
      revision: 1,
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'workbook.xlsx',
      bytes: new Uint8Array([1, 2, 3]),
    })
    const inspectionRequest = worker().sent[0]!
    worker().respond({
      id: inspectionRequest.message.id,
      type: 'excelInspectResult',
      revision: 1,
      result: INSPECTION,
    })
    await inspection

    const extraction = engine.extract({
      workbookRevision: 1,
      revision: 2,
      workbookId: 'workbook-1',
      datasetId: 'dataset-2',
      worksheetId: 'sheet-1',
      headerRowIndex: 1,
    })
    expect(workers).toHaveLength(1)
    expect(worker().sent).toHaveLength(2)
    const extractionRequest = worker().sent[1]!
    worker().respond({
      id: extractionRequest.message.id,
      type: 'excelExtractResult',
      revision: 2,
      result: { ok: false, errors: [{ code: 'empty-worksheet', message: 'empty' }] },
    })
    await expect(extraction).resolves.toMatchObject({ ok: false })
  })

  test('sends extraction selection and resolves the extraction outcome', async () => {
    const { engine, worker } = setup()
    const promise = engine.extract({
      workbookRevision: 5,
      revision: 6,
      workbookId: 'workbook-5',
      datasetId: 'dataset-6',
      worksheetId: '2',
      headerRowIndex: 3,
    })

    const sent = worker().sent[0]!
    expect(sent.message).toMatchObject({
      type: 'excelExtract',
      workbookRevision: 5,
      revision: 6,
      workbookId: 'workbook-5',
      datasetId: 'dataset-6',
      worksheetId: '2',
      headerRowIndex: 3,
    })
    expect(sent.transfer).toEqual([])

    worker().respond({
      id: sent.message.id,
      type: 'excelExtractResult',
      revision: 6,
      result: { ok: false, errors: [{ code: 'empty-worksheet', message: 'empty' }] },
    })
    await expect(promise).resolves.toEqual({
      ok: false,
      errors: [{ code: 'empty-worksheet', message: 'empty' }],
    })
  })

  test('an excelFailed response rejects that request only', async () => {
    const { engine, worker } = setup()
    const failing = engine.extract({
      workbookRevision: 1,
      revision: 2,
      workbookId: 'workbook-1',
      datasetId: 'dataset-2',
      worksheetId: '1',
      headerRowIndex: 1,
    })
    const succeeding = engine.extract({
      workbookRevision: 1,
      revision: 3,
      workbookId: 'workbook-1',
      datasetId: 'dataset-3',
      worksheetId: '2',
      headerRowIndex: 1,
    })
    const [first, second] = worker().sent

    worker().respond({ id: first!.message.id, type: 'excelFailed', message: 'worker failed safely' })
    await expect(failing).rejects.toThrow('worker failed safely')

    worker().respond({
      id: second!.message.id,
      type: 'excelExtractResult',
      revision: 3,
      result: { ok: false, errors: [{ code: 'worksheet-not-found', message: 'missing' }] },
    })
    await expect(succeeding).resolves.toMatchObject({ ok: false })
  })

  test('an unexpected response type is rejected instead of being misread', async () => {
    const { engine, worker } = setup()
    const promise = engine.inspect({
      revision: 1,
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'workbook.xlsx',
      bytes: new Uint8Array([1]),
    })
    const sent = worker().sent[0]!
    worker().respond({
      id: sent.message.id,
      type: 'excelExtractResult',
      revision: 1,
      result: { ok: false, errors: [] },
    })
    await expect(promise).rejects.toThrow('unexpected response')
  })

  test('a worker failure rejects every pending request and the next request uses a fresh worker', async () => {
    const { engine, workers, worker } = setup()
    const first = engine.inspect({
      revision: 1,
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'first.xlsx',
      bytes: new Uint8Array([1]),
    })
    const second = engine.inspect({
      revision: 2,
      workbookId: 'workbook-2',
      sourceFileId: 'source-2',
      fileName: 'second.xlsx',
      bytes: new Uint8Array([2]),
    })

    worker().fail('boom')
    await expect(first).rejects.toThrow('stopped unexpectedly: boom')
    await expect(second).rejects.toThrow('stopped unexpectedly: boom')
    expect(worker().terminated).toBe(true)

    const third = engine.inspect({
      revision: 3,
      workbookId: 'workbook-3',
      sourceFileId: 'source-3',
      fileName: 'third.xlsx',
      bytes: new Uint8Array([3]),
    })
    expect(workers).toHaveLength(2)
    expect(worker().sent).toHaveLength(1)
    const sent = worker().sent[0]!
    worker().respond({
      id: sent.message.id,
      type: 'excelInspectResult',
      revision: 3,
      result: INSPECTION,
    })
    await expect(third).resolves.toEqual(INSPECTION)
  })

  test('a message that cannot be read fails the worker rather than resolving stale data', async () => {
    const { engine, worker } = setup()
    const promise = engine.inspect({
      revision: 1,
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'first.xlsx',
      bytes: new Uint8Array([1]),
    })
    worker().messageError()
    await expect(promise).rejects.toThrow('could not be read')
  })

  test('cancelling terminates the worker and rejects pending requests with a typed cancellation', async () => {
    const { engine, workers, worker } = setup()
    const promise = engine.extract({
      workbookRevision: 1,
      revision: 2,
      workbookId: 'workbook-1',
      datasetId: 'dataset-2',
      worksheetId: '1',
      headerRowIndex: 1,
    })
    const old = worker()
    engine.cancelPending()

    await expect(promise).rejects.toBeInstanceOf(ExcelRequestCancelledError)
    await promise.catch((error: unknown) => {
      expect(isExcelRequestCancelled(error)).toBe(true)
    })
    expect(old.terminated).toBe(true)
    expect(workers).toHaveLength(1)

    const next = engine.inspect({
      revision: 3,
      workbookId: 'workbook-3',
      sourceFileId: 'source-3',
      fileName: 'next.xlsx',
      bytes: new Uint8Array([3]),
    })
    expect(workers).toHaveLength(2)
    const sent = worker().sent[0]!
    worker().respond({
      id: sent.message.id,
      type: 'excelInspectResult',
      revision: 3,
      result: INSPECTION,
    })
    await next
  })

  test('a worker that cannot be created rejects; there is no main-thread fallback', async () => {
    const engine = new ExcelWorkerEngine({
      createWorker: () => {
        throw new Error('workers blocked')
      },
    })
    await expect(
      engine.inspect({
        revision: 1,
        workbookId: 'workbook-1',
        sourceFileId: 'source-1',
        fileName: 'workbook.xlsx',
        bytes: new Uint8Array([1]),
      }),
    ).rejects.toThrow('could not be started: workers blocked')
  })

  test('dispose cancels pending work', async () => {
    const { engine, worker } = setup()
    const promise = engine.inspect({
      revision: 1,
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'workbook.xlsx',
      bytes: new Uint8Array([1]),
    })
    engine.dispose()
    await expect(promise).rejects.toBeInstanceOf(ExcelRequestCancelledError)
    expect(worker().terminated).toBe(true)
  })

  test('dispose terminates an idle Worker after completed inspection', async () => {
    const { engine, worker } = setup()
    const inspection = engine.inspect({
      revision: 1,
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'workbook.xlsx',
      bytes: new Uint8Array([1]),
    })
    const sent = worker().sent[0]!
    worker().respond({
      id: sent.message.id,
      type: 'excelInspectResult',
      revision: 1,
      result: INSPECTION,
    })
    await inspection

    engine.dispose()
    expect(worker().terminated).toBe(true)
  })

  test('a response for an unknown request ID is ignored', async () => {
    const { engine, worker } = setup()
    const promise = engine.inspect({
      revision: 1,
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'workbook.xlsx',
      bytes: new Uint8Array([1]),
    })
    const sent = worker().sent[0]!
    worker().respond({
      id: 999,
      type: 'excelInspectResult',
      revision: 1,
      result: INSPECTION,
    })
    worker().respond({
      id: sent.message.id,
      type: 'excelInspectResult',
      revision: 1,
      result: INSPECTION,
    })
    await expect(promise).resolves.toEqual(INSPECTION)
  })

  test('postMessage failures reject that request without poisoning the engine', async () => {
    const worker = new FakeWorker()
    const postMessage = vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => {
      throw new Error('clone failed')
    })
    const engine = new ExcelWorkerEngine({ createWorker: () => worker as unknown as Worker })
    await expect(
      engine.extract({
        workbookRevision: 1,
        revision: 2,
        workbookId: 'workbook-1',
        datasetId: 'dataset-2',
        worksheetId: '1',
        headerRowIndex: 1,
      }),
    ).rejects.toThrow('clone failed')
    expect(postMessage).toHaveBeenCalledTimes(1)

    const promise = engine.extract({
      workbookRevision: 1,
      revision: 3,
      workbookId: 'workbook-1',
      datasetId: 'dataset-3',
      worksheetId: '2',
      headerRowIndex: 1,
    })
    const sent = worker.sent[0]!
    worker.respond({
      id: sent.message.id,
      type: 'excelExtractResult',
      revision: 3,
      result: { ok: false, errors: [{ code: 'empty-worksheet', message: 'empty' }] },
    })
    await promise
  })
})
