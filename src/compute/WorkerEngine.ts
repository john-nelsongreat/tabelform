import type { ExportAnalysisResult, ExportFileResult } from '../core/export/result'
import type { XlsxWriterResult } from '../core/export/xlsx-result'
import type { ApplyOperationsResult, PreviewStepResult } from '../core/operations/types'
import type { ImportResult, ImportSettings } from '../core/types'
import type {
  AnalyzeExportInput,
  ApplyInput,
  CommitStagedInput,
  ComputeEngine,
  ExportCsvInput,
  ExportXlsxInput,
  ImportInput,
  PreviewInput,
  ProjectReplayInput,
} from './compute-engine'
import { MainThreadEngine } from './MainThreadEngine'
import type {
  AnalyzeExportRequest,
  ApplyRequest,
  CommitStagedRequest,
  ComputeRequest,
  ComputeResponse,
  ExportCsvRequest,
  PreviewRequest,
  ProjectReplayRequest,
} from './protocol'
import type { ExportXlsxRequest, CancelXlsxExportRequest } from './xlsx-export-protocol'

interface PendingRequest {
  resolve: (response: ComputeResponse) => void
  reject: (error: Error) => void
}

interface RetainedImport {
  revision: number
  bytes: Uint8Array
  settings: Partial<ImportSettings>
}

type StepRequest =
  | ApplyRequest
  | PreviewRequest
  | AnalyzeExportRequest
  | ExportCsvRequest
  | ExportXlsxRequest
type StagedStepRequest = ProjectReplayRequest | CommitStagedRequest

export interface WorkerEngineOptions {
  /** Test seam; production uses the bundled module worker. */
  createWorker?: () => Worker
  /** Called once, when the worker cannot be used and later calls run on the main thread. */
  onFallback?: (error: Error) => void
}

const UNEXPECTED_RESPONSE = 'The background worker returned an unexpected response.'
const SUPERSEDED_STAGE = 'A newer staged import replaced this one.'

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

export class WorkerEngine implements ComputeEngine {
  private readonly createWorker: (() => Worker) | null
  private readonly onFallback: ((error: Error) => void) | undefined
  private readonly mainThread = new MainThreadEngine()
  private worker: Worker | null = null
  private unavailable = false
  private nextId = 1
  private readonly pending = new Map<number, PendingRequest>()
  private retainedImport: RetainedImport | null = null
  /**
   * Staged bytes are held by reference, never copied: the replay screen owns them until a
   * commit, a discard, a failed staged import or a newer staged import releases the slot.
   */
  private retainedStaged: RetainedImport | null = null
  private pendingStageId: number | null = null

  constructor(options: WorkerEngineOptions = {}) {
    if (options.createWorker !== undefined) {
      this.createWorker = options.createWorker
    } else if (typeof Worker === 'undefined') {
      this.createWorker = null
    } else {
      this.createWorker = () =>
        new Worker(new URL('../worker/compute.worker.ts', import.meta.url), { type: 'module' })
    }
    this.onFallback = options.onFallback
  }

  async import(input: ImportInput): Promise<ImportResult> {
    const response = await this.send({
      id: this.nextId++,
      type: 'import',
      revision: input.revision,
      bytes: input.bytes,
      settings: input.settings,
    })
    if (response === null) return this.mainThread.import(input)
    if (response.type !== 'importResult') throw new Error(UNEXPECTED_RESPONSE)
    // Mirror the worker cache: only a successful import leaves a dataset behind.
    this.retainedImport = response.result.ok
      ? { revision: input.revision, bytes: input.bytes, settings: input.settings }
      : null
    return response.result
  }

  async apply(input: ApplyInput): Promise<ApplyOperationsResult> {
    const response = await this.stepRequest({
      id: this.nextId++,
      type: 'apply',
      revision: input.revision,
      operations: input.operations,
    })
    if (response === null) return this.mainThread.apply(input)
    if (response.type !== 'applyResult') throw new Error(UNEXPECTED_RESPONSE)
    return response.result
  }

  async preview(input: PreviewInput): Promise<PreviewStepResult> {
    const response = await this.stepRequest({
      id: this.nextId++,
      type: 'preview',
      revision: input.revision,
      operations: input.operations,
      candidate: input.candidate,
    })
    if (response === null) return this.mainThread.preview(input)
    if (response.type !== 'previewResult') throw new Error(UNEXPECTED_RESPONSE)
    return response.result
  }

  async analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult> {
    const response = await this.stepRequest({
      id: this.nextId++,
      type: 'analyzeExport',
      revision: input.revision,
      operations: input.operations,
    })
    if (response === null) return this.mainThread.analyzeExport(input)
    if (response.type !== 'analyzeResult') throw new Error(UNEXPECTED_RESPONSE)
    return response.result
  }

  async exportCsv(input: ExportCsvInput): Promise<ExportFileResult> {
    const response = await this.stepRequest({
      id: this.nextId++,
      type: 'exportCsv',
      revision: input.revision,
      operations: input.operations,
      options: input.options,
    })
    if (response === null) return this.mainThread.exportCsv(input)
    if (response.type !== 'exportResult') throw new Error(UNEXPECTED_RESPONSE)
    return response.result
  }

  async exportXlsx(input: ExportXlsxInput): Promise<XlsxWriterResult> {
    if (input.signal?.aborted) {
      return { ok: false, code: 'cancelled', message: 'The XLSX export was cancelled.' }
    }

    const request: ExportXlsxRequest = {
      id: this.nextId++,
      type: 'exportXlsx',
      revision: input.revision,
      operations: input.operations,
    }
    const cancel = (): void => {
      const worker = this.worker
      if (worker === null) return
      const message: CancelXlsxExportRequest = {
        id: this.nextId++,
        type: 'cancelXlsxExport',
        targetId: request.id,
      }
      try {
        worker.postMessage(message)
      } catch {
        // Worker failure is reported through the pending export request.
      }
    }
    input.signal?.addEventListener('abort', cancel, { once: true })

    try {
      let response = await this.send(request)
      if (response?.type === 'needImport') {
        const retained = this.retainedImport
        if (retained === null) {
          throw new Error('The background worker no longer has the imported data, and no copy was kept.')
        }
        const restored = await this.send({
          id: this.nextId++,
          type: 'import',
          revision: retained.revision,
          bytes: retained.bytes,
          settings: retained.settings,
        })
        if (restored === null) return this.exportXlsxFallback(input)
        if (restored.type !== 'importResult' || !restored.result.ok) {
          throw new Error('The background worker could not restore the imported data for XLSX export.')
        }
        if (input.signal?.aborted) {
          return { ok: false, code: 'cancelled', message: 'The XLSX export was cancelled.' }
        }
        response = await this.send(request)
      }
      if (response === null) return this.mainThread.exportXlsx(input)
      if (response.type !== 'exportXlsxResult') throw new Error(UNEXPECTED_RESPONSE)
      return response.result
    } finally {
      input.signal?.removeEventListener('abort', cancel)
    }
  }

  private exportXlsxFallback(input: ExportXlsxInput): Promise<XlsxWriterResult> {
    const fallback = this.mainThread.exportXlsx
    if (fallback === undefined) {
      return Promise.resolve({
        ok: false,
        code: 'writer-failed',
        message: 'XLSX generation requires a dedicated background Worker; no main-thread fallback is available.',
      })
    }
    return fallback.call(this.mainThread, input)
  }

  async stageImport(input: ImportInput): Promise<ImportResult> {
    if (this.pendingStageId !== null) {
      const superseded = this.pendingStageId
      this.pendingStageId = null
      const pending = this.pending.get(superseded)
      this.pending.delete(superseded)
      pending?.reject(new Error(SUPERSEDED_STAGE))
    }

    const retained: RetainedImport = {
      revision: input.revision,
      bytes: input.bytes,
      settings: input.settings,
    }
    this.retainedStaged = retained
    const id = this.nextId++
    this.pendingStageId = id
    try {
      const response = await this.send({
        id,
        type: 'stageImport',
        revision: input.revision,
        bytes: input.bytes,
        settings: input.settings,
      })
      if (response === null) {
        // No worker will be used again; the main thread keeps its own staged slot.
        if (this.retainedStaged === retained) this.retainedStaged = null
        return this.mainThread.stageImport(input)
      }
      if (response.type !== 'stagedImportResult') throw new Error(UNEXPECTED_RESPONSE)
      if (!response.result.ok && this.retainedStaged === retained) {
        this.retainedStaged = null
      }
      return response.result
    } catch (error) {
      if (this.retainedStaged === retained) this.retainedStaged = null
      throw toError(error)
    } finally {
      if (this.pendingStageId === id) this.pendingStageId = null
    }
  }

  async projectReplay(input: ProjectReplayInput): Promise<ApplyOperationsResult> {
    const response = await this.stagedStepRequest({
      id: this.nextId++,
      type: 'projectReplay',
      revision: input.revision,
      operations: input.operations,
    })
    if (response === null) return this.mainThread.projectReplay(input)
    if (response.type !== 'projectResult') throw new Error(UNEXPECTED_RESPONSE)
    return response.result
  }

  async commitStaged(input: CommitStagedInput): Promise<void> {
    const response = await this.stagedStepRequest({
      id: this.nextId++,
      type: 'commitStaged',
      revision: input.revision,
    })
    if (response === null) {
      await this.mainThread.commitStaged(input)
      return
    }
    if (response.type !== 'committed') throw new Error(UNEXPECTED_RESPONSE)
    this.retainedStaged = null
  }

  async discardStaged(): Promise<void> {
    this.retainedStaged = null
    const response = await this.send({ id: this.nextId++, type: 'discardStaged' })
    if (response === null) {
      await this.mainThread.discardStaged()
      return
    }
    if (response.type !== 'discarded') throw new Error(UNEXPECTED_RESPONSE)
  }

  /**
   * Sends a step request; if the worker no longer holds the dataset, resends the retained
   * import once and repeats the request once. Null means the worker is gone and the
   * caller should compute on the main thread instead.
   */
  private async stepRequest(request: StepRequest): Promise<ComputeResponse | null> {
    const first = await this.send(request)
    if (first === null || first.type !== 'needImport') return first
    const retained = this.retainedImport
    if (retained === null) {
      throw new Error('The background worker no longer has the imported data, and no copy was kept.')
    }

    const importResponse = await this.send({
      id: this.nextId++,
      type: 'import',
      revision: retained.revision,
      bytes: retained.bytes,
      settings: retained.settings,
    })
    if (importResponse === null) return null
    if (importResponse.type !== 'importResult') {
      throw new Error('The background worker could not restore the imported data.')
    }
    if (!importResponse.result.ok) this.retainedImport = null

    const repeat = await this.send({ ...request, id: this.nextId++ })
    if (repeat === null) return repeat
    if (repeat.type === 'needImport') {
      throw new Error('The background worker lost the imported data a second time.')
    }
    return repeat
  }

  /** The staged counterpart of stepRequest: resends the staged bytes at most once. */
  private async stagedStepRequest(
    request: StagedStepRequest,
  ): Promise<ComputeResponse | null> {
    const first = await this.send(request)
    if (first === null || first.type !== 'needStagedImport') return first
    const retained = this.retainedStaged
    if (retained === null) {
      throw new Error(
        'The background worker no longer has the staged import, and no copy was kept.',
      )
    }

    const importResponse = await this.send({
      id: this.nextId++,
      type: 'stageImport',
      revision: retained.revision,
      bytes: retained.bytes,
      settings: retained.settings,
    })
    if (importResponse === null) return null
    if (importResponse.type !== 'stagedImportResult') {
      throw new Error('The background worker could not restore the staged import.')
    }
    if (!importResponse.result.ok) {
      if (this.retainedStaged === retained) this.retainedStaged = null
      throw new Error('The background worker could not restore the staged import.')
    }

    const repeat = await this.send({ ...request, id: this.nextId++ })
    if (repeat === null) return repeat
    if (repeat.type === 'needStagedImport') {
      throw new Error('The background worker lost the staged import a second time.')
    }
    return repeat
  }

  private send(request: ComputeRequest): Promise<ComputeResponse | null> {
    const worker = this.ensureWorker()
    if (worker === null) return Promise.resolve(null)

    return new Promise<ComputeResponse | null>((resolve, reject) => {
      let message: ComputeRequest = request
      const transfer: Transferable[] = []
      if (request.type === 'import' || request.type === 'stageImport') {
        // The caller keeps its bytes; the worker receives an owned copy that is transferred.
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

  private ensureWorker(): Worker | null {
    if (this.unavailable) return null
    if (this.worker !== null) return this.worker
    if (this.createWorker === null) {
      this.enterFallback(new Error('Web Workers are not available in this browser.'))
      return null
    }

    let worker: Worker
    try {
      worker = this.createWorker()
    } catch (error) {
      this.enterFallback(toError(error))
      return null
    }

    worker.onmessage = (event: MessageEvent<ComputeResponse>) => {
      this.handleMessage(event.data)
    }
    worker.onerror = (event: ErrorEvent) => {
      const detail = typeof event.message === 'string' && event.message !== '' ? `: ${event.message}` : '.'
      this.enterFallback(new Error(`The background worker stopped unexpectedly${detail}`))
    }
    worker.onmessageerror = () => {
      this.enterFallback(new Error('The background worker sent a message that could not be read.'))
    }
    this.worker = worker
    return worker
  }

  private handleMessage(response: ComputeResponse): void {
    const pending = this.pending.get(response.id)
    if (pending === undefined) return
    this.pending.delete(response.id)
    if (response.type === 'failed') {
      pending.reject(new Error(response.message))
      return
    }
    pending.resolve(response)
  }

  private enterFallback(error: Error): void {
    if (this.unavailable) return
    this.unavailable = true
    const worker = this.worker
    this.worker = null
    worker?.terminate()
    this.retainedImport = null
    this.retainedStaged = null
    this.pendingStageId = null
    const requests = [...this.pending.values()]
    this.pending.clear()
    for (const request of requests) request.reject(error)
    this.onFallback?.(error)
  }
}
