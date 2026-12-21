import { MAX_RECORD_COUNT } from '../import/limits.ts'
import { acceptDatasetView, type SharedDatasetView } from './dataset-view.ts'
import type { ColumnKind, LogicalKind } from '../types.ts'

export interface AppendOutputColumn {
  id: string
  name: string
  kind: LogicalKind
}

export interface AppendColumnMapping {
  /** Every source column must be mapped exactly once; null explicitly excludes it. */
  sourceColumnId: string
  targetColumnId: string | null
}

export interface AppendSource {
  dataset: SharedDatasetView
  mappings: readonly AppendColumnMapping[]
}

export interface AppendPlan {
  sources: readonly AppendSource[]
  columns: readonly AppendOutputColumn[]
  /** Missing target columns are represented by empty strings; false rejects sparse mappings. */
  missingColumnPolicy: 'fill-empty' | 'reject'
}

export interface AppendRowOrigin {
  /** 1-based row position in the appended output. */
  outputRow: number
  sourceDatasetId: string
  sourceFileName: string
  sourceWorkspace: 'csv' | 'excel'
  /** 1-based data-record index for CSV, physical worksheet row for Excel. */
  sourceRow: number
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
}

export interface AppendedDataset {
  id: string
  columns: readonly AppendOutputColumn[]
  rows: readonly (readonly string[])[]
  kinds: readonly ColumnKind[]
  rowCount: number
  sources: readonly {
    datasetId: string
    fileName: string
    workspace: 'csv' | 'excel'
    revision: number
  }[]
  rowOrigins: readonly AppendRowOrigin[]
}

export type AppendErrorCode =
  | 'too-few-sources'
  | 'too-many-sources'
  | 'duplicate-source'
  | 'invalid-source'
  | 'invalid-output-schema'
  | 'invalid-mapping'
  | 'missing-column'
  | 'incompatible-kind'
  | 'row-limit-exceeded'
  | 'cell-limit-exceeded'
  | 'column-limit-exceeded'

export interface AppendError {
  code: AppendErrorCode
  message: string
}

export type AppendResult =
  | { ok: true; dataset: AppendedDataset }
  | { ok: false; errors: readonly AppendError[] }

// CSV has no Excel worksheet-width ceiling; this is a separate bounded union-service limit.
const MAX_APPEND_SOURCES = 20
const MAX_APPEND_COLUMNS = 100_000
const MAX_APPEND_CELLS = 10_000_000
const MAX_KIND_SAMPLES = 10

function error(code: AppendErrorCode, message: string): AppendError {
  return { code, message }
}

function compatibleKind(source: LogicalKind, target: LogicalKind): boolean {
  return source === target || (
    (source === 'text' || source === 'categorical') &&
    (target === 'text' || target === 'categorical')
  )
}

/**
 * Build an immutable union of independently validated datasets.
 *
 * Every input column must be explicitly mapped to one output column or explicitly
 * excluded. Unmapped output cells are blank only when the plan opts into fill-empty.
 * Inputs are never modified, and every output row receives source-file/row lineage.
 */
export function appendDatasets(plan: AppendPlan): AppendResult {
  const errors: AppendError[] = []
  if (!Array.isArray(plan.sources) || plan.sources.length < 2) {
    return { ok: false, errors: [error('too-few-sources', 'Append requires at least two source datasets.')] }
  }
  if (plan.sources.length > MAX_APPEND_SOURCES) {
    return { ok: false, errors: [error('too-many-sources', 'Append supports at most 20 source datasets at once.')] }
  }
  if (!Array.isArray(plan.columns) || plan.columns.length === 0) {
    return { ok: false, errors: [error('invalid-output-schema', 'Define at least one output column.')] }
  }
  if (plan.columns.length > MAX_APPEND_COLUMNS) {
    return { ok: false, errors: [error('column-limit-exceeded', 'The output schema exceeds the 100,000-column append-service limit.')] }
  }
  const sourceInputs: readonly AppendSource[] = plan.sources
  const outputColumns: readonly AppendOutputColumn[] = plan.columns
  if (plan.missingColumnPolicy !== 'fill-empty' && plan.missingColumnPolicy !== 'reject') {
    return { ok: false, errors: [error('invalid-output-schema', 'Choose an explicit missing-column policy.')] }
  }

  const outputById = new Map<string, AppendOutputColumn>()
  const outputNames = new Set<string>()
  for (const column of outputColumns) {
    if (
      typeof column.id !== 'string' || column.id.trim() === '' ||
      typeof column.name !== 'string' || column.name.trim() === '' ||
      !['text', 'identifier', 'numeric', 'date', 'boolean', 'categorical'].includes(column.kind) ||
      outputById.has(column.id) || outputNames.has(column.name)
    ) {
      errors.push(error('invalid-output-schema', 'Output column ids and names must be non-empty and unique, with supported logical kinds.'))
      break
    }
    outputById.set(column.id, column)
    outputNames.add(column.name)
  }

  const sourceIds = new Set<string>()
  const sourcePlans: { source: AppendSource; mapping: Map<string, string> }[] = []
  let totalRows = 0
  for (const source of sourceInputs) {
    const view = source?.dataset?.view
    if (!view || typeof view.id !== 'string' || sourceIds.has(view.id)) {
      errors.push(error('duplicate-source', 'Each source dataset must have a unique, non-empty dataset id.'))
      continue
    }
    sourceIds.add(view.id)
    const accepted = acceptDatasetView(source.dataset)
    if (!accepted.ok) {
      errors.push(error('invalid-source', 'Source "' + view.provenance?.fileName + '" is invalid: ' + accepted.errors.map(item => item.message).join(' ')))
      continue
    }
    totalRows += view.rowCount
    if (!Number.isSafeInteger(totalRows) || totalRows > MAX_RECORD_COUNT) {
      errors.push(error('row-limit-exceeded', 'The appended result would exceed the existing ' + MAX_RECORD_COUNT.toLocaleString('en-US') + '-row limit.'))
      break
    }

    if (!Array.isArray(source.mappings)) {
      errors.push(error('invalid-mapping', 'Every source needs an explicit column-mapping list.'))
      continue
    }
    const sourceMappings: readonly AppendColumnMapping[] = source.mappings
    const sourceKinds = new Map<string, ColumnKind>(view.kinds.map((kind: ColumnKind) => [kind.columnId, kind] as const))
    const mapping = new Map<string, string>()
    const mappedTargets = new Set<string>()
    const seenSources = new Set<string>()
    for (const item of sourceMappings) {
      if (
        !sourceKinds.has(item.sourceColumnId) ||
        seenSources.has(item.sourceColumnId) ||
        (item.targetColumnId !== null && !outputById.has(item.targetColumnId)) ||
        (item.targetColumnId !== null && mappedTargets.has(item.targetColumnId))
      ) {
        errors.push(error('invalid-mapping', 'A source mapping references an unknown or repeated source/output column.'))
        continue
      }
      seenSources.add(item.sourceColumnId)
      if (item.targetColumnId !== null) {
        mappedTargets.add(item.targetColumnId)
        mapping.set(item.sourceColumnId, item.targetColumnId)
        const sourceKind = sourceKinds.get(item.sourceColumnId)!.kind
        const targetKind = outputById.get(item.targetColumnId)!.kind
        if (!compatibleKind(sourceKind, targetKind)) {
          errors.push(error('incompatible-kind', 'Column "' + view.columns[view.kinds.findIndex((kind: ColumnKind) => kind.columnId === item.sourceColumnId)] + '" has kind ' + sourceKind + ' and cannot map to output kind ' + targetKind + ' without an explicit conversion.'))
        }
      }
    }
    if (seenSources.size !== view.columns.length) {
      errors.push(error('invalid-mapping', 'Every source column must be mapped or explicitly excluded.'))
    }
    if (plan.missingColumnPolicy === 'reject' && mappedTargets.size !== outputColumns.length) {
      errors.push(error('missing-column', 'This source does not provide every output column and the plan rejects missing columns.'))
    }
    sourcePlans.push({ source, mapping })
  }

  const projectedCells = totalRows * outputColumns.length
  if (!Number.isSafeInteger(projectedCells) || projectedCells > MAX_APPEND_CELLS) {
    errors.push(error('cell-limit-exceeded', 'The appended result would exceed the 10,000,000-cell memory budget. Reduce the row or column count and try again.'))
  }

  const mappedOutputIds = new Set(sourcePlans.flatMap(({ mapping }) => [...mapping.values()]))
  for (const column of plan.columns) {
    if (!mappedOutputIds.has(column.id)) {
      errors.push(error('missing-column', 'No source column is mapped to output column "' + column.name + '".'))
    }
  }
  if (errors.length > 0) return { ok: false, errors }

  const targetIndexById = new Map(outputColumns.map((column, index) => [column.id, index] as const))
  const kindsByTarget = new Map<string, ColumnKind[]>()
  for (const { source } of sourcePlans) {
    const kindById = new Map(source.dataset.view.kinds.map(kind => [kind.columnId, kind] as const))
    for (const mapping of source.mappings) {
      if (mapping.targetColumnId === null) continue
      const kind = kindById.get(mapping.sourceColumnId)
      if (kind === undefined) continue
      const collected = kindsByTarget.get(mapping.targetColumnId)
      if (collected === undefined) kindsByTarget.set(mapping.targetColumnId, [kind])
      else collected.push(kind)
    }
  }

  const rows: string[][] = []
  const rowOrigins: AppendRowOrigin[] = []
  const sources = sourcePlans.map(({ source }) => ({
    datasetId: source.dataset.view.id,
    fileName: source.dataset.view.provenance.fileName,
    workspace: source.dataset.view.provenance.workspace,
    revision: source.dataset.view.provenance.revision,
  }))

  for (const { source, mapping } of sourcePlans) {
    const view = source.dataset.view
    const sourceIndexById = new Map(view.kinds.map((kind, index) => [kind.columnId, index] as const))
    for (const [rowIndex, sourceRow] of view.rows.entries()) {
      const outputRow = plan.columns.map(() => '')
      for (const [sourceColumnId, targetColumnId] of mapping) {
        const sourceIndex = sourceIndexById.get(sourceColumnId)
        const targetIndex = targetIndexById.get(targetColumnId)
        if (sourceIndex !== undefined && targetIndex !== undefined) outputRow[targetIndex] = sourceRow[sourceIndex] ?? ''
      }
      rows.push(outputRow)
      const origin = source.dataset.lineage
      rowOrigins.push({
        outputRow: rows.length,
        sourceDatasetId: view.id,
        sourceFileName: view.provenance.fileName,
        sourceWorkspace: view.provenance.workspace,
        sourceRow: origin?.rowOrigins[rowIndex]?.row ?? rowIndex + 1,
        workbookId: origin?.workbookId ?? null,
        worksheetId: origin?.worksheetId ?? null,
        worksheetName: origin?.worksheetName ?? null,
      })
    }
  }

  const kinds: ColumnKind[] = plan.columns.map(column => {
    const sourceKinds = kindsByTarget.get(column.id) ?? []
    const samples = sourceKinds.flatMap(kind => kind.sampleUnparsed).slice(0, MAX_KIND_SAMPLES)
    return {
      columnId: column.id,
      kind: column.kind,
      source: sourceKinds.every(kind => kind.source === 'user-declared') ? 'user-declared' : 'unspecified',
      unparsedCount: sourceKinds.reduce((sum, kind) => sum + kind.unparsedCount, 0),
      sampleUnparsed: samples,
    }
  })

  return {
    ok: true,
    dataset: {
      id: 'append-' + sourcePlans.map(({ source }) => source.dataset.view.id).join('-'),
      columns: plan.columns.map(column => ({ ...column })),
      rows: rows.map(row => [...row]),
      kinds,
      rowCount: rows.length,
      sources,
      rowOrigins,
    },
  }
}
