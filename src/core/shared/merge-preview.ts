import {
  analyzeJoin,
  executeJoin,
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

interface PreparedMerge {
  preview: MergePreviewSuccess
  joinOptions: JoinOptions
  commonColumns: readonly CommonColumn[]
  leftIndex: KeyIndex
  rightIndex: KeyIndex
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

function kindFor(source: SharedDatasetView, columnId: string): ColumnKind | undefined {
  return source.view.kinds.find(kind => kind.columnId === columnId)
}

function combinedKind(id: string, left: ColumnKind, right: ColumnKind): ColumnKind {
  return {
    columnId: id,
    kind: left.kind === right.kind ? left.kind : 'text',
    source: left.source === right.source ? left.source : 'unspecified',
    unparsedCount: left.unparsedCount + right.unparsedCount,
    sampleUnparsed: [],
  }
}

function fail(code: MergeError['code'], message: string): MergePreviewFailure {
  return { ok: false, errors: [{ code, message }] }
}

function mapJoinErrors(errors: readonly JoinError[]): MergeError[] {
  return errors.map(error => ({ code: error.code, message: error.message }))
}

function outputColumns(
  left: SharedDatasetView,
  right: SharedDatasetView,
  joinColumns: readonly { id: string; name: string; kind: LogicalKind; sourceSide: 'key' | 'left' | 'right'; leftColumnId: string | null; rightColumnId: string | null }[],
  options: MergeOptions,
): { columns: MergeOutputColumn[]; common: CommonColumn[] } | MergePreviewFailure {
  const keyIdsLeft = new Set(options.keyMappings.map(mapping => mapping.leftColumnId))
  const keyIdsRight = new Set(options.keyMappings.map(mapping => mapping.rightColumnId))
  const renames = options.columnRenames ?? []
  const renameFor = (side: 'left' | 'right', id: string): string | undefined =>
    renames.find(rename => rename.side === side && rename.columnId === id)?.name

  const columns: MergeOutputColumn[] = []
  const common: CommonColumn[] = []
  const keyColumns = joinColumns.filter(column => column.sourceSide === 'key')
  for (const column of keyColumns) {
    const leftIndex = left.view.kinds.findIndex(kind => kind.columnId === column.leftColumnId)
    const original = left.view.columns[leftIndex] ?? column.name
    const occurrence = left.view.kinds[leftIndex] === undefined ? 1 : (left.view.columns.slice(0, leftIndex + 1).filter(name => name === original).length)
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

  const rightByKey = new Map<string, { id: string; index: number; name: string; occurrence: number }>()
  right.view.kinds.forEach((kind, index) => {
    if (keyIdsRight.has(kind.columnId)) return
    const name = right.view.columns[index] ?? ''
    const occurrence = right.view.columns.slice(0, index + 1).filter(value => value === name).length
    rightByKey.set(columnKey(name, occurrence), { id: kind.columnId, index, name, occurrence })
  })

  let conflictingRenames = false
  left.view.kinds.forEach((kind, index) => {
    if (keyIdsLeft.has(kind.columnId)) return
    const name = left.view.columns[index] ?? ''
    const occurrence = left.view.columns.slice(0, index + 1).filter(value => value === name).length
    const match = rightByKey.get(columnKey(name, occurrence))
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
      const joinColumn = joinColumns.find(column => column.sourceSide === 'left' && column.leftColumnId === kind.columnId)
      columns.push({
        id: 'merge-left-' + kind.columnId,
        name: leftRename?.trim() || joinColumn?.name || name,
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
    const joinColumn = joinColumns.find(column => column.sourceSide === 'right' && column.rightColumnId === item.id)
    columns.push({
      id: 'merge-right-' + item.id,
      name: rename?.trim() || joinColumn?.name || item.name,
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
    keyNormalization: options.keyNormalization,
    keyColumnNames: options.keyColumnNames,
    columnRenames: options.columnRenames,
    leftSuffix: options.leftSuffix,
    rightSuffix: options.rightSuffix,
  }
  const joinAnalysis = analyzeJoin(left, right, joinOptions)
  if (!joinAnalysis.ok) return { ok: false, errors: mapJoinErrors(joinAnalysis.errors) }

  const leftKeyIndexes = options.keyMappings.map(mapping => left.view.kinds.findIndex(kind => kind.columnId === mapping.leftColumnId))
  const rightKeyIndexes = options.keyMappings.map(mapping => right.view.kinds.findIndex(kind => kind.columnId === mapping.rightColumnId))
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
  if (!joinAnalysis.canExecute) blockers.push(...mapJoinErrors(joinAnalysis.executionBlockers))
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
    duplicateKeySamplesTruncated: duplicateKeyGroups > duplicateKeySamples.length,
    blockers,
    canApply: blockers.length === 0,
    conflictPolicy: options.conflictPolicy,
    unmatchedPolicy: options.unmatchedPolicy,
  }
  return { preview, joinOptions, commonColumns: common, leftIndex, rightIndex }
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
  const joined = executeJoin(left, right, prepared.joinOptions)
  if (!joined.ok) return { ok: false, errors: mapJoinErrors(joined.errors) }

  const joinedColumnIndex = (side: 'left' | 'right' | 'key', columnId: string): number =>
    joined.dataset.columns.findIndex(column => column.sourceSide === side
      && (side === 'left' ? column.leftColumnId === columnId : side === 'right' ? column.rightColumnId === columnId : column.leftColumnId === columnId))

  const outputIndexes = prepared.preview.columns.map(column => ({
    column,
    keyIndex: column.sourceSide === 'key' ? joinedColumnIndex('key', column.leftColumnId ?? '') : -1,
    leftIndex: column.leftColumnId === null ? -1 : joinedColumnIndex('left', column.leftColumnId),
    rightIndex: column.rightColumnId === null ? -1 : joinedColumnIndex('right', column.rightColumnId),
  }))
  const rows: string[][] = []
  const rowOrigins: JoinedRowOrigin[] = []
  for (let rowIndex = 0; rowIndex < joined.dataset.rows.length; rowIndex += 1) {
    const origin = joined.dataset.rowOrigins[rowIndex]!
    const hasLeft = origin.left !== null
    const hasRight = origin.right !== null
    if (options.unmatchedPolicy === 'matched-only' && !(hasLeft && hasRight)) continue
    if (options.unmatchedPolicy === 'left-only' && !hasLeft) continue
    if (options.unmatchedPolicy === 'right-only' && !hasRight) continue
    const joinedRow = joined.dataset.rows[rowIndex] ?? []
    const output = outputIndexes.map(({ column, keyIndex, leftIndex, rightIndex }) => {
      if (column.sourceSide === 'key') return joinedRow[keyIndex] ?? ''
      const leftValue = leftIndex < 0 ? '' : joinedRow[leftIndex] ?? ''
      const rightValue = rightIndex < 0 ? '' : joinedRow[rightIndex] ?? ''
      if (column.sourceSide === 'left') return leftValue
      if (column.sourceSide === 'right') return rightValue
      if (!hasLeft) return rightValue
      if (!hasRight) return leftValue
      if (leftValue === rightValue) return leftValue
      return options.conflictPolicy === 'prefer-right' ? rightValue : leftValue
    })
    rows.push(output)
    rowOrigins.push({ outputRow: rows.length, left: origin.left, right: origin.right })
  }

  const kinds: ColumnKind[] = outputIndexes.map(({ column, keyIndex, leftIndex, rightIndex }) => {
    if (column.sourceSide === 'key' || column.sourceSide === 'left' || column.sourceSide === 'right') {
      const index = column.sourceSide === 'key' ? keyIndex : column.sourceSide === 'left' ? leftIndex : rightIndex
      return { ...joined.dataset.kinds[index]!, columnId: column.id }
    }
    const leftKind = left.view.kinds.find(kind => kind.columnId === column.leftColumnId)!
    const rightKind = right.view.kinds.find(kind => kind.columnId === column.rightColumnId)!
    return combinedKind(column.id, leftKind, rightKind)
  })
  const dataset: MergedDataset = {
    id: 'merged-' + left.view.id + '-' + right.view.id,
    columns: prepared.preview.columns,
    rows,
    kinds,
    rowCount: rows.length,
    sources: joined.dataset.sources,
    rowOrigins,
  }
  return { ok: true, summary: { ...prepared.preview.summary, outputRows: rows.length }, dataset }
}
