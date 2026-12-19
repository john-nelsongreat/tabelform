import type { ExcelWorksheetData, ExcelWorksheetDataReader } from '../core/excel/extract'
import { extractExcelWorksheet } from '../core/excel/extract'
import { inspectExcelWorkbook } from '../core/excel/inspect'
import type { ExcelWorkbookInspectionResult } from '../core/excel/inspect'
import { OoxmlExcelWorkbookMetadataReader } from '../core/excel/ooxml-metadata-reader'
import type {
  ExcelExtractRequest,
  ExcelExtractResponse,
  ExcelRequest,
  ExcelResponse,
} from '../compute/excel-protocol'
import { ReadExcelFileWorksheetReader } from './excel-reader'

export interface InspectedExcelWorkbook {
  revision: number
  workbookId: string
  sourceFileId: string
  fileName: string
  /** Immutable, worker-owned copy of the bytes that passed full preflight. */
  bytes: Uint8Array
  inspection: Extract<ExcelWorkbookInspectionResult, { ok: true }>
}

export interface ExcelWorkerState {
  workbook: InspectedExcelWorkbook | null
}

export const initialExcelWorkerState: ExcelWorkerState = { workbook: null }

export interface ExcelWorkerDependencies {
  inspect: (bytes: Uint8Array, input: {
    workbookId: string
    sourceFileId: string
    fileName: string
  }) => Promise<ExcelWorkbookInspectionResult>
  reader: ExcelWorksheetDataReader
}

export const defaultExcelWorkerDependencies: ExcelWorkerDependencies = {
  inspect: (bytes, input) =>
    inspectExcelWorkbook(
      { ...input, bytes },
      new OoxmlExcelWorkbookMetadataReader(),
    ),
  reader: new ReadExcelFileWorksheetReader(),
}

export interface ExcelHandleResult {
  state: ExcelWorkerState
  response: ExcelResponse
}

function workbookNotInspected(request: ExcelExtractRequest): ExcelExtractResponse {
  return {
    id: request.id,
    type: 'excelExtractResult',
    revision: request.revision,
    result: {
      ok: false,
      errors: [
        {
          code: 'workbook-not-inspected',
          message:
            'The workbook has not passed full inspection in this worker, so no worksheet cells were read. Choose the file again.',
        },
      ],
    },
  }
}

async function inspectWorkbook(
  request: Extract<ExcelRequest, { type: 'excelInspect' }>,
  dependencies: ExcelWorkerDependencies,
): Promise<ExcelHandleResult> {
  // The Worker keeps its own copy. The UI's Uint8Array is transferred as another
  // copy by the engine, so the immutable original bytes stay outside the parser.
  const ownedBytes = request.bytes.slice()
  const result = await dependencies.inspect(ownedBytes.slice(), {
    workbookId: request.workbookId,
    sourceFileId: request.sourceFileId,
    fileName: request.fileName,
  })
  if (!result.ok) {
    return {
      state: { workbook: null },
      response: {
        id: request.id,
        type: 'excelInspectResult',
        revision: request.revision,
        result,
      },
    }
  }
  return {
    state: {
      workbook: {
        revision: request.revision,
        workbookId: request.workbookId,
        sourceFileId: request.sourceFileId,
        fileName: request.fileName,
        bytes: ownedBytes,
        inspection: result,
      },
    },
    response: {
      id: request.id,
      type: 'excelInspectResult',
      revision: request.revision,
      result,
    },
  }
}

async function extractWorksheet(
  state: ExcelWorkerState,
  request: ExcelExtractRequest,
  dependencies: ExcelWorkerDependencies,
): Promise<ExcelHandleResult> {
  const workbook = state.workbook
  // Extraction is structurally unreachable until inspectExcelWorkbook() succeeded for
  // these exact bytes and this workbook session. This is the reader's safety gate.
  if (
    workbook === null ||
    workbook.revision !== request.workbookRevision ||
    workbook.workbookId !== request.workbookId
  ) {
    return { state, response: workbookNotInspected(request) }
  }

  const worksheet = workbook.inspection.worksheets.find(
    (candidate) => candidate.id === request.worksheetId,
  )
  if (worksheet === undefined) {
    return {
      state,
      response: {
        id: request.id,
        type: 'excelExtractResult',
        revision: request.revision,
        result: {
          ok: false,
          errors: [
            {
              code: 'worksheet-not-found',
              message: 'The selected worksheet is not part of the inspected workbook.',
            },
          ],
        },
      },
    }
  }

  let data: ExcelWorksheetData
  try {
    data = await dependencies.reader.readWorksheet(workbook.bytes, worksheet.name)
  } catch {
    return {
      state,
      response: {
        id: request.id,
        type: 'excelExtractResult',
        revision: request.revision,
        result: {
          ok: false,
          errors: [
            {
              code: 'reader-failed',
              message:
                'The selected worksheet could not be read safely. The original workbook has not been changed.',
            },
          ],
        },
      },
    }
  }

  const hasFormulaCells = workbook.inspection.workbook.fidelity.some(
    (record) =>
      record.feature === 'formulas' &&
      record.affectedPartPaths.includes(worksheet.partPath),
  )
  const result = extractExcelWorksheet({
    datasetId: request.datasetId,
    workbookId: request.workbookId,
    fileName: workbook.fileName,
    revision: request.revision,
    headerRowIndex: request.headerRowIndex,
    worksheet: {
      id: worksheet.id,
      name: worksheet.name,
      index: worksheet.index,
      visibility: worksheet.visibility,
      rowCount: worksheet.rowCount,
      columnCount: worksheet.columnCount,
      formulaCellAddresses: worksheet.formulaCellAddresses ?? [],
      emptyStringCellAddresses: worksheet.emptyStringCellAddresses ?? [],
      cellSemanticsComplete: worksheet.cellSemanticsComplete === true,
    },
    data,
    hasFormulaCells,
  })
  return {
    state,
    response: {
      id: request.id,
      type: 'excelExtractResult',
      revision: request.revision,
      result,
    },
  }
}

/**
 * Handle one Excel Worker request. Only `excelInspect` may introduce workbook bytes;
 * `excelExtract` can only read from a workbook that already passed full preflight in
 * this Worker. Reader failures become user-facing extraction errors.
 */
export async function handleExcelRequest(
  state: ExcelWorkerState,
  request: ExcelRequest,
  dependencies: ExcelWorkerDependencies = defaultExcelWorkerDependencies,
): Promise<ExcelHandleResult> {
  switch (request.type) {
    case 'excelInspect':
      return inspectWorkbook(request, dependencies)
    case 'excelExtract':
      return extractWorksheet(state, request, dependencies)
  }
}
