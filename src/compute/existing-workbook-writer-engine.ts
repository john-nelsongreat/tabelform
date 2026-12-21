import { isExistingWorkbookWritebackEnabled } from '../core/excel/existing-workbook-writer-gate'
import type {
  ExistingWorkbookCellEdit,
  ExistingWorkbookWriterEditMessage,
  ExistingWorkbookWriterResponse,
  StagedExistingWorkbookOutput,
} from './existing-workbook-writer-protocol'

export class ExistingWorkbookWritebackDisabledError extends Error {
  constructor() {
    super('Existing-workbook XLSX write-back is disabled pending owner release approval.')
    this.name = 'ExistingWorkbookWritebackDisabledError'
  }
}

export class ExistingWorkbookWriterCancelledError extends Error {
  constructor() {
    super('Existing-workbook write-back was cancelled; no staged output was returned.')
    this.name = 'ExistingWorkbookWriterCancelledError'
  }
}

export class ExistingWorkbookWriterError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ExistingWorkbookWriterError'
    this.code = code
  }
}

interface PendingRequest {
  readonly resolve: (output: StagedExistingWorkbookOutput) => void
  readonly reject: (error: Error) => void
  readonly source: Uint8Array
  readonly sourceSnapshot: Uint8Array
  readonly sourceBytes: number
  readonly editCount: number
}

export interface ExistingWorkbookWriterEngineOptions {
  /** Test-only override. It is ignored outside Vitest's test mode. */
  readonly enableForTests?: boolean
  readonly createWorker?: () => Worker
  readonly wasmModuleUrl?: string
  readonly initializationTimeoutMs?: number
}

function trustedWasmModuleUrl(value: string): string {
  const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin
  const url = new URL(value, origin)
  if (url.origin !== origin || !url.pathname.endsWith('/pkg/preservation_writer.js')) {
    throw new ExistingWorkbookWriterError(
      'writer-module-url-invalid',
      'The preservation WASM module must be loaded from this application origin and its /pkg path.',
    )
  }
  return url.href
}

function defaultWasmModuleUrl(): string {
  const base = import.meta.env.BASE_URL || '/'
  const normalizedBase = base.endsWith('/') ? base : `${base}/`
  return trustedWasmModuleUrl(`${normalizedBase}pkg/preservation_writer.js`)
}

function createModuleWorker(): Worker {
  if (typeof Worker === 'undefined') {
    throw new Error('Web Workers are unavailable in this environment')
  }
  return new Worker(new URL('../worker/existing-workbook-writer.worker.mjs', import.meta.url), {
    type: 'module',
    name: 'tabelform-existing-workbook-writer',
  })
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false
  }
  return true
}

/** Isolated adapter boundary; no production call site is authorized while the release gate is false. */
export class ExistingWorkbookWriterEngine {
  private readonly enabled: boolean
  private readonly createWorker: () => Worker
  private readonly wasmModuleUrl: string
  private readonly initializationTimeoutMs: number
  private worker: Worker | null = null
  private readyPromise: Promise<Worker> | null = null
  private readyReject: ((error: Error) => void) | null = null
  private readyTimer: ReturnType<typeof setTimeout> | null = null
  private nextId = 1
  private disposed = false
  private readonly pending = new Map<number, PendingRequest>()

  constructor(options: ExistingWorkbookWriterEngineOptions = {}) {
    this.enabled =
      isExistingWorkbookWritebackEnabled() ||
      (import.meta.env.MODE === 'test' && options.enableForTests === true)
    this.createWorker = options.createWorker ?? createModuleWorker
    this.wasmModuleUrl = trustedWasmModuleUrl(options.wasmModuleUrl ?? defaultWasmModuleUrl())
    this.initializationTimeoutMs = options.initializationTimeoutMs ?? 30_000
  }

  async editCells(
    source: Uint8Array,
    edits: readonly ExistingWorkbookCellEdit[],
  ): Promise<StagedExistingWorkbookOutput> {
    if (this.disposed) throw new Error('ExistingWorkbookWriterEngine has been disposed.')
    if (!this.enabled) throw new ExistingWorkbookWritebackDisabledError()
    if (!(source instanceof Uint8Array) || source.byteLength === 0) {
      throw new ExistingWorkbookWriterError('invalid-argument', 'Source workbook bytes are empty.')
    }
    if (!Array.isArray(edits) || edits.length === 0) {
      throw new ExistingWorkbookWriterError('invalid-argument', 'At least one cell edit is required.')
    }

    const worker = await this.ensureWorker()
    if (this.worker !== worker) {
      throw new ExistingWorkbookWriterCancelledError()
    }

    const id = this.nextId++
    const ownedBytes = source.slice()
    const message: ExistingWorkbookWriterEditMessage = {
      type: 'editCells',
      id,
      bytes: ownedBytes.buffer,
      edits: edits.map((edit) => ({ ...edit })),
    }

    const promise = new Promise<StagedExistingWorkbookOutput>((resolve, reject) => {
      this.pending.set(id, {
        resolve,
        reject,
        source,
        sourceSnapshot: source.slice(),
        sourceBytes: source.byteLength,
        editCount: edits.length,
      })
    })

    try {
      worker.postMessage(message, [ownedBytes.buffer])
    } catch (error) {
      this.pending.delete(id)
      const messageText = error instanceof Error ? error.message : String(error)
      throw new ExistingWorkbookWriterError('worker-post-failed', messageText)
    }

    return promise
  }

  /** Terminates the Worker; cancellation never exposes partially produced bytes. */
  cancelPending(): void {
    const worker = this.worker
    this.worker = null
    this.readyPromise = null
    this.clearReadyTimer()
    worker?.terminate()
    this.readyReject?.(new ExistingWorkbookWriterCancelledError())
    this.readyReject = null

    for (const request of this.pending.values()) {
      request.reject(new ExistingWorkbookWriterCancelledError())
    }
    this.pending.clear()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.cancelPending()
  }

  private ensureWorker(): Promise<Worker> {
    if (this.worker && this.readyPromise) return this.readyPromise

    let worker: Worker
    try {
      worker = this.createWorker()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return Promise.reject(
        new ExistingWorkbookWriterError('worker-start-failed', message),
      )
    }

    this.worker = worker
    this.readyPromise = new Promise<Worker>((resolve, reject) => {
      this.readyReject = reject
      this.readyTimer = setTimeout(() => {
        this.failWorker(worker, new ExistingWorkbookWriterError(
          'worker-initialization-timeout',
          'WASM preservation Worker did not initialize before the timeout.',
        ))
      }, this.initializationTimeoutMs)

      worker.onmessage = (event: MessageEvent<ExistingWorkbookWriterResponse>) => {
        const response = event.data
        if (response?.type === 'ready') {
          this.clearReadyTimer()
          this.readyReject = null
          if (response.ok) {
            resolve(worker)
          } else {
            const error = new ExistingWorkbookWriterError(
              'worker-initialization-failed',
              response.message ?? 'WASM preservation Worker failed to initialize.',
            )
            this.failWorker(worker, error)
            reject(error)
          }
          return
        }
        if (response?.type === 'editResult') {
          this.handleEditResult(response)
        }
      }

      worker.onerror = (event: ErrorEvent) => {
        this.failWorker(
          worker,
          new ExistingWorkbookWriterError(
            'worker-failed',
            event.message || 'WASM preservation Worker stopped unexpectedly.',
          ),
        )
      }
      worker.onmessageerror = () => {
        this.failWorker(
          worker,
          new ExistingWorkbookWriterError(
            'worker-message-error',
            'WASM preservation Worker response could not be read.',
          ),
        )
      }

      try {
        worker.postMessage({ type: 'init', wasmModuleUrl: this.wasmModuleUrl })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const failure = new ExistingWorkbookWriterError('worker-init-post-failed', message)
        this.failWorker(worker, failure)
        reject(failure)
      }
    })

    return this.readyPromise
  }

  private handleEditResult(
    response: Extract<ExistingWorkbookWriterResponse, { type: 'editResult' }>,
  ): void {
    const request = this.pending.get(response.id)
    if (!request) return
    this.pending.delete(response.id)

    if (!response.ok) {
      request.reject(new ExistingWorkbookWriterError(response.code, response.message))
      return
    }

    const output = new Uint8Array(response.bytes)
    if (
      response.sourceBytes !== request.sourceBytes ||
      response.outputBytes !== output.byteLength ||
      response.editCount !== request.editCount
    ) {
      request.reject(
        new ExistingWorkbookWriterError(
          'worker-result-mismatch',
          'Worker output metadata did not match the submitted workbook and edit batch.',
        ),
      )
      return
    }
    if (!sameBytes(request.source, request.sourceSnapshot)) {
      request.reject(
        new ExistingWorkbookWriterError(
          'source-mutated',
          'The source workbook changed while the staged output was being produced.',
        ),
      )
      return
    }
    if (
      !response.reopened ||
      typeof response.reopened !== 'object' ||
      Array.isArray(response.reopened) ||
      response.reopened.ok !== true ||
      output.byteLength === 0
    ) {
      request.reject(
        new ExistingWorkbookWriterError(
          'reopen-validation',
          'Worker did not return a valid reopened workbook summary.',
        ),
      )
      return
    }

    request.resolve({
      bytes: output,
      sourceBytes: response.sourceBytes,
      outputBytes: response.outputBytes,
      editsApplied: response.editCount,
      reopened: response.reopened,
    })
  }

  private failWorker(worker: Worker, error: Error): void {
    if (this.worker !== worker) return
    this.worker = null
    this.readyPromise = null
    this.clearReadyTimer()
    this.readyReject?.(error)
    this.readyReject = null
    worker.onmessage = null
    worker.onerror = null
    worker.onmessageerror = null
    worker.terminate()

    for (const request of this.pending.values()) request.reject(error)
    this.pending.clear()
  }

  private clearReadyTimer(): void {
    if (this.readyTimer !== null) {
      clearTimeout(this.readyTimer)
      this.readyTimer = null
    }
  }
}
