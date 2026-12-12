import {
  excelWorkbookSchema,
  excelWorksheetSchema,
  type ExcelWorkbook,
  type ExcelWorksheet,
} from './model'
import { validateXlsxArchiveContent, type ExcelValidationError } from './validate'

export interface ExcelWorkbookMetadataInput {
  workbookId: string
  sourceFileId: string
  fileName: string
}

export interface ExcelWorkbookMetadata {
  format: 'xlsx'
  dateSystem: '1900' | '1904' | null
  calculationMode: 'automatic' | 'manual' | 'auto-no-table' | null
  sheetIds: string[]
  definedNames: ExcelWorkbook['definedNames']
  packageParts: ExcelWorkbook['packageParts']
  fidelity: ExcelWorkbook['fidelity']
  worksheets: ExcelWorksheet[]
}

/**
 * Parser adapter contract for B5.3. Implementations must read only workbook and
 * worksheet metadata here; cell grids are loaded later for an explicitly selected
 * sheet. The adapter must never mutate the input bytes or fetch external relationships.
 */
export interface ExcelWorkbookMetadataReader {
  inspectWorkbook(
    bytes: Uint8Array,
    input: ExcelWorkbookMetadataInput,
  ): Promise<ExcelWorkbookMetadata>
}

export type ExcelWorkbookInspectionResult =
  | {
      ok: true
      workbook: ExcelWorkbook
      worksheets: readonly ExcelWorksheet[]
      warnings: readonly string[]
    }
  | {
      ok: false
      errors: readonly ExcelValidationError[]
    }

function metadataError(message: string): ExcelValidationError {
  return { code: 'workbook-metadata-invalid', message }
}

/**
 * Safely orchestrate workbook metadata inspection.
 *
 * XLSX package preflight runs before the parser. Returned parser metadata is treated
 * as untrusted and validated again against the domain schemas and cross-part
 * invariants. The reader contract intentionally returns no cell values.
 */
export async function inspectExcelWorkbook(
  input: ExcelWorkbookMetadataInput & { bytes: Uint8Array },
  reader: ExcelWorkbookMetadataReader,
): Promise<ExcelWorkbookInspectionResult> {
  const validation = validateXlsxArchiveContent({ fileName: input.fileName, bytes: input.bytes })
  if (!validation.ok) return validation

  let metadata: ExcelWorkbookMetadata
  try {
    metadata = await reader.inspectWorkbook(input.bytes.slice(), {
      workbookId: input.workbookId,
      sourceFileId: input.sourceFileId,
      fileName: input.fileName,
    })
  } catch {
    return {
      ok: false,
      errors: [metadataError('The workbook metadata could not be read safely. The original file has not been changed.')],
    }
  }

  const workbookResult = excelWorkbookSchema.safeParse({
    schemaVersion: 1,
    id: input.workbookId,
    sourceFileId: input.sourceFileId,
    fileName: input.fileName,
    format: metadata.format,
    dateSystem: metadata.dateSystem,
    calculationMode: metadata.calculationMode,
    sheetIds: metadata.sheetIds,
    definedNames: metadata.definedNames,
    packageParts: metadata.packageParts,
    fidelity: metadata.fidelity,
  })
  if (!workbookResult.success) {
    return {
      ok: false,
      errors: [metadataError('The workbook contains invalid or inconsistent metadata and cannot be inspected safely.')],
    }
  }

  const worksheetResults = metadata.worksheets.map((worksheet) => excelWorksheetSchema.safeParse(worksheet))
  if (worksheetResults.some((result) => !result.success)) {
    return {
      ok: false,
      errors: [metadataError('One or more worksheets contain invalid or inconsistent metadata.')],
    }
  }

  const worksheets = worksheetResults.map((result) => {
    if (!result.success) throw new Error('Unreachable worksheet validation state.')
    return result.data
  })
  const sorted = [...worksheets].sort((a, b) => a.index - b.index)
  const worksheetIds = sorted.map((worksheet) => worksheet.id)
  const worksheetNames = sorted.map((worksheet) => worksheet.name.toLocaleLowerCase('en-US'))
  const packagePartPaths = new Set(workbookResult.data.packageParts.map((part) => part.path))
  const crossPartValid =
    sorted.every((worksheet, index) =>
      worksheet.workbookId === input.workbookId &&
      worksheet.index === index &&
      packagePartPaths.has(worksheet.partPath),
    ) &&
    worksheetIds.length === workbookResult.data.sheetIds.length &&
    worksheetIds.every((id, index) => id === workbookResult.data.sheetIds[index]) &&
    new Set(sorted.map((worksheet) => worksheet.partPath)).size === sorted.length &&
    new Set(worksheetNames).size === worksheetNames.length

  if (!crossPartValid) {
    return {
      ok: false,
      errors: [metadataError('Workbook and worksheet relationships are inconsistent.')],
    }
  }

  return {
    ok: true,
    workbook: workbookResult.data,
    worksheets: sorted,
    warnings: validation.warnings,
  }
}
