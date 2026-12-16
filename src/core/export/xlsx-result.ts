export type XlsxWriterErrorCode =
  | 'invalid-dataset'
  | 'column-limit'
  | 'cell-limit'
  | 'cell-text-limit'
  | 'output-size-limit'
  | 'cancelled'
  | 'writer-failed'
  | 'operation-failed'

export type XlsxWriterResult =
  | {
      ok: true
      blob: Blob
      byteLength: number
      rowCount: number
      columnCount: number
      sheetCount: number
    }
  | {
      ok: false
      code: XlsxWriterErrorCode
      message: string
    }
