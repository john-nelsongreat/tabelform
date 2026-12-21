import {
  analyzeJoin,
  getJoinExecutionBlockers,
  type JoinColumnRename,
  type JoinError,
  type JoinKeyMapping,
  type JoinKeyNormalization,
  type JoinOptions,
  type JoinSourceMetadata,
  type JoinedRowOrigin,
} from './relational-join.ts'
import type { ColumnKind, LogicalKind } from '../types.ts'
import type { SharedDatasetView } from './dataset-view.ts'

export type MergeConflictPolicy = 'reject' | 'prefer-left' | 'prefer-right'
export type MergeUnmatchedPolicy = 'include-both' | 'matched-only' | 'left-only' | 'right-only'

export interface MergeOptions {
  keyMappings: readonly JoinKeyMapping[]
  keyNormalization?: JoinKeyNormalization
  keyColumnNames?: readonly string[]
  columnRenames?: readonly JoinColumnRename[]
  leftSuffix?: string
  rightSuffix?: string
  conflictPolicy: MergeConflictPolicy
  unmatchedPolicy: MergeUnmatchedPolicy
  sampleLimit?: number
}

export interface MergeError {
  code:
    | JoinError['code']
    | 'invalid-merge-policy'
    | 'conflicting-column-renames'
    | 'duplicate-key-conflicts'
    | 'conflicting-values'
    | 'missing-source-column'
  message: string
}

export interface MergeOutputColumn {
  id: string
  name: string
  occurrence: number
  kind: LogicalKind
  sourceSide: 'key' | 'both' | 'left' | 'right'
  leftColumnId: string | null
  rightColumnId: string | null
}

export interface MergeConflictSample {
  keyValues: string[]
  leftRowSource: number
  rightRowSource: number
  columnName: string
  occurrence: number
  leftValue: string
  rightValue: string
}

export interface MergeUnmatchedSample {
  side: 'left' | 'right'
  rowSource: number
  keyValues: string[]
  reason: 'missing-key' | 'unmatched-key'
}

export interface MergeDuplicateKeySample {
  keyValues: string[]
  leftCount: number
  rightCount: number
  leftRowSources: number[]
  rightRowSources: number[]
}

export interface MergeSummary {
  leftRows: number
  rightRows: number
  matchedRows: number
  leftOnlyRows: number
  rightOnlyRows: number
  missingKeyRowsLeft: number
  missingKeyRowsRight: number
  duplicateKeyGroups: number
  ambiguousRows: number
  conflictingRows: number
  conflictingCells: number
  outputRows: number
  outputColumns: number
}

export interface MergePreviewSuccess {
  ok: true
  summary: MergeSummary
  columns: readonly MergeOutputColumn[]
  conflictSamples: readonly MergeConflictSample[]
  conflictSamplesTruncated: boolean
  unmatchedSamples: readonly MergeUnmatchedSample[]
  unmatchedSamplesTruncated: boolean
  duplicateKeySamples: readonly MergeDuplicateKeySample[]
  duplicateKeySamplesTruncated: boolean
  blockers: readonly MergeError[]
  canApply: boolean
  conflictPolicy: MergeConflictPolicy
  unmatchedPolicy: MergeUnmatchedPolicy
}

export interface MergePreviewFailure {
  ok: false
  errors: readonly MergeError[]
}

export type MergePreviewResult = MergePreviewSuccess | MergePreviewFailure

export interface MergedDataset {
  id: string
  columns: readonly MergeOutputColumn[]
  rows: readonly (readonly string[])[]
  kinds: readonly ColumnKind[]
  rowCount: number
  sources: readonly JoinSourceMetadata[]
  rowOrigins: readonly JoinedRowOrigin[]
}

export type MergeExecutionResult =
  | { ok: true; summary: MergeSummary; dataset: MergedDataset }
  | MergePreviewFailure

interface KeyIndex {
  byKey: Map<string, number[]>
  missing: number[]
}

interface CommonColumn {
  leftColumnId: string
  rightColumnId: string
  leftIndex: number
  rightIndex: number
  name: string
  occurrence: number
}

interface PreparedMergeColumn {
  column: MergeOutputColumn
  leftIndex: number | null
  rightIndex: number | null
}

interface PreparedMerge {
  preview: MergePreviewSuccess
  leftIndex: KeyIndex
  rightIndex: KeyIndex
  leftKeyIndexes: readonly number[]
  rightKeyIndexes: readonly number[]
  columns: readonly PreparedMergeColumn[]
}

const DEFAULT_SAMPLE_LIMIT = 25
const MAX_MERGE_SAMPLE_LIMIT = 100

function normalizePart(value: string, mode: JoinKeyNormalization): string {
  if (mode === 'exact') return value
  const trimmed = value.trim()
  return mode === 'trim-case-insensitive' ? trimmed.toLocaleLowerCase('en-US') : trimmed
}

function keyValues(source: SharedDatasetView, rowIndex: number, indexes: readonly number[]): string[] {
  const row = source.view.rows[rowIndex] ?? []
  return indexes.map(index => row[index] ?? '')
}

function buildKeyIndex(
  source: SharedDatasetView,
  indexes: readonly number[],
  mode: JoinKeyNormalization,
): KeyIndex {
  const byKey = new Map<string, number[]>()
  const missing: number[] = []
  for (let rowIndex = 0; rowIndex < source.view.rows.length; rowIndex += 1) {
    const values = keyValues(source, rowIndex, indexes)
    if (values.some(value => value.trim().length === 0)) {
      missing.push(rowIndex)
      continue
    }
    const key = JSON.stringify(values.map(value => normalizePart(value, mode))) ?? ''
    const rows = byKey.get(key)
    if (rows === undefined) byKey.set(key, [rowIndex])
    else rows.push(rowIndex)
  }
  return { byKey, missing }
}

function sourceRow(source: SharedDatasetView, rowIndex: number): number {
  return source.lineage?.rowOrigins[rowIndex]?.row ?? rowIndex + 1
}

function columnKey(name: string, occurrence: number): string {
  return JSON.stringify([name, occurrence]) ?? ''
}

function fail(code: MergeError['code'], message: string): MergePreviewFailure {
  return { ok: false, errors: [{ code, message }] }
}

function mapJoinErrors(errors: readonly JoinError[]): MergeError[] {
  return errors.map(error => ({ code: error.code, message: error.message }))
}

function rawColumnIdentities(source: SharedDatasetView): Array<{ name: string; occurrence: number }> {
  const occurrences = new Map<string, number>()
  return source.view.columns.map((displayName, index) => {
    const provided = source.columnIdentities?.[index]
    if (provided !== undefined) {
      occurrences.set(provided.name, Math.max(occurrences.get(provided.name) ?? 0, provided.occurrence))
      return provided
    }
    const name = displayName ?? ''
    const occurrence = (occurrences.get(name) ?? 0) + 1
    occurrences.set(name, occurrence)
    return { name, occurrence }
  })
}

function outputColumns(
  left: SharedDatasetView,
  right: SharedDatasetView,
  joinColumns: readonly { id: string; name: string; kind: LogicalKind; sourceSide: 'key' | 'left' | 'right'; leftColumnId: string | null; rightColumnId: string | null }[],
  options: MergeOptions,
): { columns: MergeOutputColumn[]; common: CommonColumn[] } | MergePreviewFailure {
  const keyIdsLeft = new Set(options.keyMappings.map(mapping => mapping.leftColumnId))
  const keyIdsRight = new Set(options.keyMappings.map(mapping => mapping.rightColumnId))
  const leftIdentities = rawColumnIdentities(left)
  const rightIdentities = rawColumnIdentities(right)
  const renames = options.columnRenames ?? []
  const renameByKey = new Map(renames.map(rename => [JSON.stringify([rename.side, rename.columnId]), rename.name]))
  const renameFor = (side: 'left' | 'right', id: string): string | undefined =>
    renameByKey.get(JSON.stringify([side, id]))

  const columns: MergeOutputColumn[] = []
  const common: CommonColumn[] = []
  const leftIndexById = new Map(left.view.kinds.map((kind, index) => [kind.columnId, index]))
  const keyColumns = joinColumns.filter(column => column.sourceSide === 'key')
  for (const column of keyColumns) {
    const leftIndex = leftIndexById.get(column.leftColumnId ?? '') ?? -1
    const occurrence = (leftIdentities[leftIndex] ?? { name: '', occurrence: 1 }).occurrence
    columns.push({
      id: 'merge-key-' + columns.length,
      name: column.name,
      occurrence,
      kind: column.kind,
      sourceSide: 'key',
      leftColumnId: column.leftColumnId,
      rightColumnId: column.rightColumnId,
    })
  }

  const rightByKey = new Map<string, { id: string; index: number; name: string; displayName: string; occurrence: number }>()
  right.view.kinds.forEach((kind, index) => {
    if (keyIdsRight.has(kind.columnId)) return
    const identity = rightIdentities[index] ?? { name: '', occurrence: 1 }
    const name = identity.name
    const occurrence = identity.occurrence
    const displayName = right.view.columns[index] ?? ''
    rightByKey.set(columnKey(name, occurrence), { id: kind.columnId, index, name, displayName, occurrence })
  })

  let conflictingRenames = false
  left.view.kinds.forEach((kind, index) => {
    if (keyIdsLeft.has(kind.columnId)) return
    const identity = leftIdentities[index] ?? { name: '', occurrence: 1 }
    const name = identity.name
    const occurrence = identity.occurrence
    const match = name === '' ? undefined : rightByKey.get(columnKey(name, occurrence))
    const displayName = left.view.columns[index] ?? ''
    const leftRename = renameFor('left', kind.columnId)
    if (match !== undefined) {
      const rightRename = renameFor('right', match.id)
      if (leftRename !== undefined && rightRename !== undefined && leftRename.trim() !== rightRename.trim()) {
        conflictingRenames = true
        return
      }
      const id = 'merge-both-' + kind.columnId + '-' + match.id
      const rightKind = right.view.kinds[match.index]!
      common.push({
        leftColumnId: kind.columnId,
        rightColumnId: match.id,
        leftIndex: index,
        rightIndex: match.index,
        name,
        occurrence,
      })
      columns.push({
        id,
        name: leftRename?.trim() || rightRename?.trim() || name,
        occurrence,
        kind: kind.kind === rightKind.kind ? kind.kind : 'text',
        sourceSide: 'both',
        leftColumnId: kind.columnId,
        rightColumnId: match.id,
      })
      rightByKey.delete(columnKey(name, occurrence))
    } else {
      columns.push({
        id: 'merge-left-' + kind.columnId,
        name: leftRename?.trim() || (name === '' ? displayName + (options.leftSuffix ?? '_left') : name),
        occurrence,
        kind: kind.kind,
        sourceSide: 'left',
        leftColumnId: kind.columnId,
        rightColumnId: null,
      })
    }
  })

  if (conflictingRenames) return fail('conflicting-column-renames', 'A shared column has different rename values on the left and right. Use the same output name for both sides.')

  for (const item of rightByKey.values()) {
    const rename = renameFor('right', item.id)
    columns.push({
      id: 'merge-right-' + item.id,
      name: rename?.trim() || (item.name === '' ? item.displayName + (options.rightSuffix ?? '_right') : item.name),
      occurrence: item.occurrence,
      kind: right.view.kinds[item.index]!.kind,
      sourceSide: 'right',
      leftColumnId: null,
      rightColumnId: item.id,
    })
  }

  const used = new Set<string>()
  for (const column of columns) {
    const key = columnKey(column.name, column.occurrence)
    if (used.has(key)) return fail('conflicting-column-renames', 'Two projected output columns have the same name and occurrence. Rename one of them before applying the merge.')
    used.add(key)
  }
  return { columns, common }
}

function prepareMerge(
  left: SharedDatasetView,
  right: SharedDatasetView,
  options: MergeOptions,
): PreparedMerge | MergePreviewFailure {
  if (!['reject', 'prefer-left', 'prefer-right'].includes(options.conflictPolicy)
    || !['include-both', 'matched-only', 'left-only', 'right-only'].includes(options.unmatchedPolicy)) {
    return fail('invalid-merge-policy', 'Choose a supported value-conflict and unmatched-row policy.')
  }
  const joinOptions: JoinOptions = {
    type: 'full',
    keyMappings: options.keyMappings,
    ...(options.keyNormalization === undefined ? {} : { keyNormalization: options.keyNormalization }),
    ...(options.keyColumnNames === undefined ? {} : { keyColumnNames: options.keyColumnNames }),
    ...(options.columnRenames === undefined ? {} : { columnRenames: options.columnRenames }),
    ...(options.leftSuffix === undefined ? {} : { leftSuffix: options.leftSuffix }),
    ...(options.rightSuffix === undefined ? {} : { rightSuffix: options.rightSuffix }),
  }
  const joinAnalysis = analyzeJoin(left, right, joinOptions)
  if (!joinAnalysis.ok) return { ok: false, errors: mapJoinErrors(joinAnalysis.errors) }

  const leftColumnIndexesById = new Map(left.view.kinds.map((kind, index) => [kind.columnId, index] as const))
  const rightColumnIndexesById = new Map(right.view.kinds.map((kind, index) => [kind.columnId, index] as const))
  const leftKeyIndexes = options.keyMappings.map(mapping => leftColumnIndexesById.get(mapping.leftColumnId) ?? -1)
  const rightKeyIndexes = options.keyMappings.map(mapping => rightColumnIndexesById.get(mapping.rightColumnId) ?? -1)
  const mode = options.keyNormalization ?? 'exact'
  const leftIndex = buildKeyIndex(left, leftKeyIndexes, mode)
  const rightIndex = buildKeyIndex(right, rightKeyIndexes, mode)
  const sampleLimit = options.sampleLimit ?? DEFAULT_SAMPLE_LIMIT
  if (!Number.isInteger(sampleLimit) || sampleLimit < 1 || sampleLimit > MAX_MERGE_SAMPLE_LIMIT) {
    return fail('invalid-merge-policy', 'The merge sample limit must be between 1 and 100.')
  }

  const projected = outputColumns(left, right, joinAnalysis.columns, options)
  if ('ok' in projected) return projected
  const columns = projected.columns
  const executionColumns: PreparedMergeColumn[] = []
  for (const column of columns) {
    const leftIndex = column.leftColumnId === null ? null : leftColumnIndexesById.get(column.leftColumnId)
    const rightIndex = column.rightColumnId === null ? null : rightColumnIndexesById.get(column.rightColumnId)
    if ((column.leftColumnId !== null && leftIndex === undefined) || (column.rightColumnId !== null && rightIndex === undefined)) {
      return fail('missing-source-column', 'A projected output column no longer matches its source column. Reload the source files and preview the merge again.')
    }
    executionColumns.push({ column, leftIndex: leftIndex ?? null, rightIndex: rightIndex ?? null })
  }
  const common = projected.common
  const conflictSamples: MergeConflictSample[] = []
  const unmatchedSamples: MergeUnmatchedSample[] = []
  const duplicateKeySamples: MergeDuplicateKeySample[] = []
  let matchedRows = 0
  let leftOnlyRows = leftIndex.missing.length
  let rightOnlyRows = rightIndex.missing.length
  let duplicateKeyGroups = 0
  let ambiguousRows = 0
  let conflictingRows = 0
  let conflictingCells = 0
  let unmatchedSampleCount = 0
  let duplicateKeySamplesTruncated = false

  for (const rowIndex of leftIndex.missing) {
    unmatchedSampleCount += 1
    if (unmatchedSamples.length < sampleLimit) unmatchedSamples.push({
      side: 'left', rowSource: sourceRow(left, rowIndex), keyValues: keyValues(left, rowIndex, leftKeyIndexes), reason: 'missing-key',
    })
  }
  for (const rowIndex of rightIndex.missing) {
    unmatchedSampleCount += 1
    if (unmatchedSamples.length < sampleLimit) unmatchedSamples.push({
      side: 'right', rowSource: sourceRow(right, rowIndex), keyValues: keyValues(right, rowIndex, rightKeyIndexes), reason: 'missing-key',
    })
  }

  const allKeys = new Set([...leftIndex.byKey.keys(), ...rightIndex.byKey.keys()])
  for (const key of allKeys) {
    const leftRows = leftIndex.byKey.get(key) ?? []
    const rightRows = rightIndex.byKey.get(key) ?? []
    if (leftRows.length > 1 || rightRows.length > 1) {
      duplicateKeyGroups += 1
      ambiguousRows += leftRows.length + rightRows.length
      if (duplicateKeySamples.length < sampleLimit) {
        if (leftRows.length > sampleLimit || rightRows.length > sampleLimit) duplicateKeySamplesTruncated = true
        const sample = leftRows.length > 0
          ? keyValues(left, leftRows[0]!, leftKeyIndexes)
          : keyValues(right, rightRows[0]!, rightKeyIndexes)
        duplicateKeySamples.push({
          keyValues: sample,
          leftCount: leftRows.length,
          rightCount: rightRows.length,
          leftRowSources: leftRows.slice(0, sampleLimit).map(index => sourceRow(left, index)),
          rightRowSources: rightRows.slice(0, sampleLimit).map(index => sourceRow(right, index)),
        })
      } else {
        duplicateKeySamplesTruncated = true
      }
      continue
    }
    if (leftRows.length === 1 && rightRows.length === 1) {
      matchedRows += 1
      const leftRow = left.view.rows[leftRows[0]!] ?? []
      const rightRow = right.view.rows[rightRows[0]!] ?? []
      let rowHasConflict = false
      for (const commonColumn of common) {
        const leftValue = leftRow[commonColumn.leftIndex] ?? ''
        const rightValue = rightRow[commonColumn.rightIndex] ?? ''
        if (leftValue === rightValue) continue
        conflictingCells += 1
        rowHasConflict = true
        if (conflictSamples.length < sampleLimit) conflictSamples.push({
          keyValues: keyValues(left, leftRows[0]!, leftKeyIndexes),
          leftRowSource: sourceRow(left, leftRows[0]!),
          rightRowSource: sourceRow(right, rightRows[0]!),
          columnName: commonColumn.name,
          occurrence: commonColumn.occurrence,
          leftValue,
          rightValue,
        })
      }
      if (rowHasConflict) conflictingRows += 1
    } else if (leftRows.length === 1) {
      leftOnlyRows += 1
      unmatchedSampleCount += 1
      if (unmatchedSamples.length < sampleLimit) unmatchedSamples.push({
        side: 'left', rowSource: sourceRow(left, leftRows[0]!), keyValues: keyValues(left, leftRows[0]!, leftKeyIndexes), reason: 'unmatched-key',
      })
    } else if (rightRows.length === 1) {
      rightOnlyRows += 1
      unmatchedSampleCount += 1
      if (unmatchedSamples.length < sampleLimit) unmatchedSamples.push({
        side: 'right', rowSource: sourceRow(right, rightRows[0]!), keyValues: keyValues(right, rightRows[0]!, rightKeyIndexes), reason: 'unmatched-key',
      })
    }
  }

  let outputRows = matchedRows
  if (options.unmatchedPolicy === 'include-both' || options.unmatchedPolicy === 'left-only') outputRows += leftOnlyRows
  if (options.unmatchedPolicy === 'include-both' || options.unmatchedPolicy === 'right-only') outputRows += rightOnlyRows
  const blockers: MergeError[] = []
  if (duplicateKeyGroups > 0) blockers.push({
    code: 'duplicate-key-conflicts',
    message: 'Duplicate keys make one-to-one merge matching ambiguous. Resolve them in the source datasets before applying this merge.',
  })
  if (options.conflictPolicy === 'reject' && conflictingCells > 0) blockers.push({
    code: 'conflicting-values',
    message: 'The preview contains conflicting values. Choose Prefer left or Prefer right, or edit the source data before merging.',
  })
  blockers.push(...mapJoinErrors(getJoinExecutionBlockers(outputRows, columns.length)))
  const preview: MergePreviewSuccess = {
    ok: true,
    summary: {
      leftRows: left.view.rowCount,
      rightRows: right.view.rowCount,
      matchedRows,
      leftOnlyRows,
      rightOnlyRows,
      missingKeyRowsLeft: leftIndex.missing.length,
      missingKeyRowsRight: rightIndex.missing.length,
      duplicateKeyGroups,
      ambiguousRows,
      conflictingRows,
      conflictingCells,
      outputRows,
      outputColumns: columns.length,
    },
    columns,
    conflictSamples,
    conflictSamplesTruncated: conflictingCells > conflictSamples.length,
    unmatchedSamples,
    unmatchedSamplesTruncated: unmatchedSampleCount > unmatchedSamples.length,
    duplicateKeySamples,
    duplicateKeySamplesTruncated,
    blockers,
    canApply: blockers.length === 0,
    conflictPolicy: options.conflictPolicy,
    unmatchedPolicy: options.unmatchedPolicy,
  }
  return { preview, leftIndex, rightIndex, leftKeyIndexes, rightKeyIndexes, columns: executionColumns }
}

export function analyzeMerge(
  left: SharedDatasetView,
  right: SharedDatasetView,
  options: MergeOptions,
): MergePreviewResult {
  const prepared = prepareMerge(left, right, options)
  if ('ok' in prepared) return prepared
  return prepared.preview
}

function sourceMetadata(source: SharedDatasetView, sourceIndex: 0 | 1): JoinSourceMetadata {
  return {
    sourceIndex,
    datasetId: source.view.id,
    fileName: source.view.provenance.fileName,
    workspace: source.view.provenance.workspace,
    revision: source.view.provenance.revision,
    workbookId: source.lineage?.workbookId ?? null,
    worksheetId: source.lineage?.worksheetId ?? null,
    worksheetName: source.lineage?.worksheetName ?? null,
  }
}

export function executeMerge(
  left: SharedDatasetView,
  right: SharedDatasetView,
  options: MergeOptions,
): MergeExecutionResult {
  const prepared = prepareMerge(left, right, options)
  if ('ok' in prepared) return prepared
  if (!prepared.preview.canApply) {
    return { ok: false, errors: prepared.preview.blockers }
  }

  const rows: string[][] = []
  const rowOrigins: JoinedRowOrigin[] = []
  const emittedRightRows = new Set<number>()

  const emit = (leftRowIndex: number | null, rightRowIndex: number | null) => {
    const leftRow = leftRowIndex === null ? [] : left.view.rows[leftRowIndex] ?? []
    const rightRow = rightRowIndex === null ? [] : right.view.rows[rightRowIndex] ?? []
    const output = prepared.columns.map(({ column, leftIndex, rightIndex }) => {
      const leftValue = leftIndex === null ? '' : leftRow[leftIndex] ?? ''
      const rightValue = rightIndex === null ? '' : rightRow[rightIndex] ?? ''
      if (column.sourceSide === 'key') return leftRowIndex === null ? rightValue : leftValue
      if (column.sourceSide === 'left') return leftValue
      if (column.sourceSide === 'right') return rightValue
      if (leftRowIndex === null) return rightValue
      if (rightRowIndex === null) return leftValue
      if (leftValue === rightValue) return leftValue
      return options.conflictPolicy === 'prefer-right' ? rightValue : leftValue
    })
    rows.push(output)
    rowOrigins.push({
      outputRow: rows.length,
      left: leftRowIndex === null ? null : { sourceIndex: 0, sourceRow: sourceRow(left, leftRowIndex) },
      right: rightRowIndex === null ? null : { sourceIndex: 1, sourceRow: sourceRow(right, rightRowIndex) },
    })
  }

  for (let leftRowIndex = 0; leftRowIndex < left.view.rows.length; leftRowIndex += 1) {
    const leftValues = keyValues(left, leftRowIndex, prepared.leftKeyIndexes)
    if (leftValues.some(value => value.trim().length === 0)) {
      if (options.unmatchedPolicy === 'include-both' || options.unmatchedPolicy === 'left-only') emit(leftRowIndex, null)
      continue
    }
    const key = JSON.stringify(leftValues.map(value => normalizePart(value, options.keyNormalization ?? 'exact'))) ?? ''
    const matchingRightRows = prepared.rightIndex.byKey.get(key) ?? []
    if (matchingRightRows.length === 1) {
      const rightRowIndex = matchingRightRows[0]!
      emittedRightRows.add(rightRowIndex)
      emit(leftRowIndex, rightRowIndex)
    } else if (matchingRightRows.length === 0) {
      if (options.unmatchedPolicy === 'include-both' || options.unmatchedPolicy === 'left-only') emit(leftRowIndex, null)
    }
  }

  for (let rightRowIndex = 0; rightRowIndex < right.view.rows.length; rightRowIndex += 1) {
    if (emittedRightRows.has(rightRowIndex)) continue
    const rightValues = keyValues(right, rightRowIndex, prepared.rightKeyIndexes)
    if (rightValues.some(value => value.trim().length === 0)) {
      if (options.unmatchedPolicy === 'include-both' || options.unmatchedPolicy === 'right-only') emit(null, rightRowIndex)
      continue
    }
    const key = JSON.stringify(rightValues.map(value => normalizePart(value, options.keyNormalization ?? 'exact'))) ?? ''
    if ((prepared.leftIndex.byKey.get(key) ?? []).length === 0
      && (options.unmatchedPolicy === 'include-both' || options.unmatchedPolicy === 'right-only')) {
      emit(null, rightRowIndex)
    }
  }

  const kinds: ColumnKind[] = prepared.columns.map(({ column, leftIndex, rightIndex }) => {
    if (column.sourceSide === 'key' || column.sourceSide === 'both') {
      const leftKind = left.view.kinds[leftIndex!]!
      const rightKind = right.view.kinds[rightIndex!]!
      return {
        columnId: column.id,
        kind: column.kind,
        source: leftKind.source === rightKind.source ? leftKind.source : 'unspecified',
        unparsedCount: leftKind.unparsedCount + rightKind.unparsedCount,
        sampleUnparsed: [],
      }
    }
    const source = column.sourceSide === 'left' ? left : right
    const sourceIndex = column.sourceSide === 'left' ? leftIndex : rightIndex
    return { ...source.view.kinds[sourceIndex!]!, columnId: column.id }
  })
  const dataset: MergedDataset = {
    id: 'merged-' + left.view.id + '-' + right.view.id,
    columns: prepared.preview.columns,
    rows,
    kinds,
    rowCount: rows.length,
    sources: [sourceMetadata(left, 0), sourceMetadata(right, 1)],
    rowOrigins,
  }
  return { ok: true, summary: { ...prepared.preview.summary, outputRows: rows.length }, dataset }
}
