export type ExistingWorkbookCellValueType = 'blank' | 'number' | 'boolean' | 'text'

export interface ExistingWorkbookCellEdit {
  readonly sheet: string
  readonly cell: string
  readonly valueType: ExistingWorkbookCellValueType
  readonly value: string
}

export interface ExistingWorkbookWriterInitMessage {
  readonly type: 'init'
  readonly wasmModuleUrl: string
}

export interface ExistingWorkbookWriterEditMessage {
  readonly type: 'editCells'
  readonly id: number
  readonly bytes: ArrayBuffer
  readonly edits: readonly ExistingWorkbookCellEdit[]
}

export type ExistingWorkbookWriterRequest =
  | ExistingWorkbookWriterInitMessage
  | ExistingWorkbookWriterEditMessage

export interface ExistingWorkbookWriterReadyMessage {
  readonly type: 'ready'
  readonly ok: boolean
  readonly message?: string
}

export interface ExistingWorkbookWriterSuccessMessage {
  readonly type: 'editResult'
  readonly id: number
  readonly ok: true
  readonly bytes: ArrayBuffer
  readonly sourceBytes: number
  readonly outputBytes: number
  readonly editCount: number
  readonly reopened: Readonly<Record<string, unknown>>
}

export interface ExistingWorkbookWriterFailureMessage {
  readonly type: 'editResult'
  readonly id: number
  readonly ok: false
  readonly code: string
  readonly message: string
}

export type ExistingWorkbookWriterResponse =
  | ExistingWorkbookWriterReadyMessage
  | ExistingWorkbookWriterSuccessMessage
  | ExistingWorkbookWriterFailureMessage

export interface StagedExistingWorkbookOutput {
  /** New bytes; the source workbook buffer is never transferred or mutated. */
  readonly bytes: Uint8Array
  readonly sourceBytes: number
  readonly outputBytes: number
  readonly editsApplied: number
  /** Parsed summary returned by the writer's independent reopen/validation pass. */
  readonly reopened: Readonly<Record<string, unknown>>
}
