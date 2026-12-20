import type { ExcelWorkbookInspectionResult } from '../core/excel/inspect'
import {
  ExcelRequestCancelledError,
  type ExcelEngine,
  type ExcelExtractInput,
  type ExcelExtractionOutcome,
  type ExcelInspectInput,
} from './excel-engine'
import type {
  ExcelExtractRequest,
  ExcelInspectRequest,
  ExcelRequest,
  ExcelResponse,
} from './excel-protocol'

export interface ExcelWorkerEngineOptions {
  /** Test seam; production uses the bundled module worker. */
  createWorker?: () => Worker
}

interface PendingRequest {
  resolve: (response: ExcelResponse) => void
  reject: (error: Error) => void
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

const UNEXPECTED_RESPONSE = 'The Excel background worker returned an unexpected response.'
const WORKER_UNAVAILABLE =
  'Excel import requires a Web Worker, which is unavailable in this browser. No worksheet data was read on the main thread.'

/**
 * Dedicated-Worker Excel client. It never falls back to a main-thread parser. A worker
 * crash rejects every pending request; the next request creates a fresh worker, which
 * must inspect the workbook again before any cell data can be extracted.
 */
export class ExcelWorkerEngine implements ExcelEngine {
  private readonly createWorker: (() => Worker) | null
  private worker: Worker | null = null
  private nextId = 1
  private readonly pending = new Map<number, PendingRequest>()

  constructor(options: ExcelWorkerEngineOptions = {}) {
    if (options.createWorker !== undefined) {
      this.createWorker = options.createWorker
    } else if (typeof Worker === 'undefined') {
      this.createWorker = null
    } else {
      this.createWorker = () =>
        new Worker(new URL('../worker/excel.worker.ts', import.meta.url), { type: 'module' })
    }
  }

  async inspect(input: ExcelInspectInput): Promise<ExcelWorkbookInspectionResult> {
    const request: ExcelInspectRequest = {
      id: this.nextId++,
      type: 'excelInspect',
      revision: input.revision,
      workbookId: input.workbookId,
      sourceFileId: input.sourceFileId,
      fileName: input.fileName,
      bytes: input.bytes,
    }
    const response = await this.send(request)
    if (response.type !== 'excelInspectResult') throw new Error(UNEXPECTED_RESPONSE)
    return response.result
  }

  async extract(input: ExcelExtractInput): Promise<ExcelExtractionOutcome> {
    const request: ExcelExtractRequest = {
      id: this.nextId++,
      type: 'excelExtract',
      workbookRevision: input.workbookRevision,
      revision: input.revision,
      workbookId: input.workbookId,
      datasetId: input.datasetId,
      worksheetId: input.worksheetId,
      headerRowIndex: input.headerRowIndex,
    }
    const response = await this.send(request)
    if (response.type !== 'excelExtractResult') throw new Error(UNEXPECTED_RESPONSE)
    return response.result
  }

  cancelPending(): void {
    // A completed request leaves the Worker reusable for the next phase (inspection
    // followed by extraction). Only terminate it when there is work to cancel.
    if (this.pending.size === 0) return
    const requests = [...this.pending.values()]
    this.pending.clear()
    this.worker?.terminate()
    this.worker = null
    for (const request of requests) request.reject(new ExcelRequestCancelledError())
  }

  dispose(): void {
    // Disposal also releases an idle Worker; cancelPending intentionally preserves it.
    const requests = [...this.pending.values()]
    this.pending.clear()
    this.worker?.terminate()
    this.worker = null
    for (const request of requests) request.reject(new ExcelRequestCancelledError())
  }

  private send(request: ExcelRequest): Promise<ExcelResponse> {
    const worker = this.ensureWorker()
    return new Promise<ExcelResponse>((resolve, reject) => {
      let message: ExcelRequest = request
      const transfer: Transferable[] = []
      if (request.type === 'excelInspect') {
        // The caller keeps its immutable copy; the Worker receives an owned copy.
        const copy = request.bytes.slice()
        message = { ...request, bytes: copy }
        transfer.push(copy.buffer as ArrayBuffer)
      }
      this.pending.set(request.id, { resolve, reject })
      try {
        worker.postMessage(message, transfer)
      } catch (error) {
        this.pending.delete(request.id)
        reject(toError(error))
      }
    })
  }

  private ensureWorker(): Worker {
    if (this.worker !== null) return this.worker
    if (this.createWorker === null) throw new Error(WORKER_UNAVAILABLE)

    let worker: Worker
    try {
      worker = this.createWorker()
    } catch (error) {
      throw new Error(`The Excel background worker could not be started: ${toError(error).message}`, {
        cause: error,
      })
    }
    worker.onmessage = (event: MessageEvent<ExcelResponse>) => {
      this.handleMessage(event.data)
    }
    worker.onerror = (event: ErrorEvent) => {
      const detail =
        typeof event.message === 'string' && event.message !== '' ? `: ${event.message}` : '.'
      this.failWorker(new Error(`The Excel background worker stopped unexpectedly${detail}`))
    }
    worker.onmessageerror = () => {
      this.failWorker(
        new Error('The Excel background worker sent a message that could not be read.'),
      )
    }
    this.worker = worker
    return worker
  }

  private handleMessage(response: ExcelResponse): void {
    const pending = this.pending.get(response.id)
    if (pending === undefined) return
    this.pending.delete(response.id)
    if (response.type === 'excelFailed') {
      pending.reject(new Error(response.message))
      return
    }
    pending.resolve(response)
  }

  private failWorker(error: Error): void {
    const worker = this.worker
    this.worker = null
    worker?.terminate()
    const pending = [...this.pending.values()]
    this.pending.clear()
    for (const request of pending) request.reject(error)
  }
}
