import { z } from 'zod'

import {
  excelWorkbookSchema,
  excelWorksheetSchema,
} from '../excel/model'

const idSchema = z.string().min(1).max(128)
const isoDateSchema = z.string().datetime({ offset: true })

export const PROJECT_EXCEL_WORKBOOK_SCHEMA_VERSION = 1 as const

export const projectExcelWorksheetDatasetLinkSchema = z.object({
  worksheetId: idSchema,
  datasetId: idSchema,
}).strict()

/**
 * Project-owned relationship record for one immutable XLSX source file.
 *
 * The original bytes remain in ProjectSourceFile. This record stores only the
 * validated Excel metadata and the selected worksheet-to-dataset relationships.
 */
export const projectExcelWorkbookSchema = z.object({
  schemaVersion: z.literal(PROJECT_EXCEL_WORKBOOK_SCHEMA_VERSION),
  id: idSchema,
  projectId: idSchema,
  sourceFileId: idSchema,
  workbook: excelWorkbookSchema,
  worksheets: z.array(excelWorksheetSchema).min(1).max(10_000),
  selectedWorksheetIds: z.array(idSchema).min(1).max(10_000),
  worksheetHeaderRows: z.array(z.object({ worksheetId: idSchema, headerRowIndex: z.number().int().positive().max(1_048_576) }).strict()).min(1).max(10_000),
  worksheetDatasetLinks: z.array(projectExcelWorksheetDatasetLinkSchema).min(1).max(10_000),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
}).strict().superRefine((record, context) => {
  if (record.id !== record.workbook.id) {
    context.addIssue({
      code: 'custom',
      path: ['id'],
      message: 'The project workbook id must match the Excel workbook identity.',
    })
  }
  if (record.workbook.sourceFileId !== record.sourceFileId) {
    context.addIssue({
      code: 'custom',
      path: ['sourceFileId'],
      message: 'The Excel workbook metadata must reference the same original source file.',
    })
  }
  if (record.workbook.format !== 'xlsx') {
    context.addIssue({
      code: 'custom',
      path: ['workbook', 'format'],
      message: 'Only the approved XLSX workbook format can be persisted.',
    })
  }

  const worksheetIds = record.worksheets.map((worksheet) => worksheet.id)
  const worksheetIdSet = new Set(worksheetIds)
  if (
    worksheetIdSet.size !== worksheetIds.length ||
    worksheetIds.length !== record.workbook.sheetIds.length ||
    worksheetIds.some((id, index) => id !== record.workbook.sheetIds[index]) ||
    record.worksheets.some((worksheet, index) => worksheet.index !== index) ||
    new Set(record.worksheets.map((worksheet) => worksheet.name.toLocaleLowerCase('en-US'))).size !== record.worksheets.length
  ) {
    context.addIssue({
      code: 'custom',
      path: ['worksheets'],
      message: 'Persisted worksheet metadata must match the workbook sheet identities and order.',
    })
  }
  if (record.worksheets.some((worksheet) => worksheet.workbookId !== record.id)) {
    context.addIssue({
      code: 'custom',
      path: ['worksheets'],
      message: 'Every worksheet must belong to this persisted workbook.',
    })
  }

  const selectedIds = new Set(record.selectedWorksheetIds)
  if (selectedIds.size !== record.selectedWorksheetIds.length) {
    context.addIssue({
      code: 'custom',
      path: ['selectedWorksheetIds'],
      message: 'Selected worksheet identities must be unique.',
    })
  }
  if (record.selectedWorksheetIds.some((id) => !worksheetIdSet.has(id))) {
    context.addIssue({
      code: 'custom',
      path: ['selectedWorksheetIds'],
      message: 'A selected worksheet is not present in the persisted workbook.',
    })
  }

  const headerWorksheetIds = record.worksheetHeaderRows.map((item) => item.worksheetId)
  if (
    new Set(headerWorksheetIds).size !== headerWorksheetIds.length ||
    headerWorksheetIds.length !== selectedIds.size ||
    headerWorksheetIds.some((id, index) => !selectedIds.has(id) || id !== record.selectedWorksheetIds[index]) ||
    record.worksheetHeaderRows.some((item) => {
      const worksheet = record.worksheets.find((candidate) => candidate.id === item.worksheetId)
      return worksheet === undefined || item.headerRowIndex > Math.max(1, worksheet.dimension?.endRow ?? worksheet.rowCount)
    })
  ) {
    context.addIssue({
      code: 'custom',
      path: ['worksheetHeaderRows'],
      message: 'Every selected worksheet must have exactly one valid header row setting.',
    })
  }

  const linkedWorksheetIds = record.worksheetDatasetLinks.map((link) => link.worksheetId)
  const linkedDatasetIds = record.worksheetDatasetLinks.map((link) => link.datasetId)
  if (
    new Set(linkedWorksheetIds).size !== linkedWorksheetIds.length ||
    new Set(linkedDatasetIds).size !== linkedDatasetIds.length ||
    linkedWorksheetIds.length !== selectedIds.size ||
    linkedWorksheetIds.some((id, index) => !selectedIds.has(id) || id !== record.selectedWorksheetIds[index])
  ) {
    context.addIssue({
      code: 'custom',
      path: ['worksheetDatasetLinks'],
      message: 'Every selected worksheet must map to exactly one distinct project dataset.',
    })
  }
})

export type ProjectExcelWorkbook = z.infer<typeof projectExcelWorkbookSchema>
export type ProjectExcelWorksheetDatasetLink = z.infer<
  typeof projectExcelWorksheetDatasetLinkSchema
>
