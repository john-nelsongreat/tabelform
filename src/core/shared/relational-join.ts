import { MAX_RECORD_COUNT } from '../import/limits.ts'
import { acceptDatasetView, type SharedDatasetView } from './dataset-view.ts'
import type { ColumnKind, LogicalKind } from '../types.ts'

export type JoinType = 'inner' | 'left' | 'right' | 'full'
export type JoinCardinality = 'one-to-one' | 'one-to-many' | 'many-to-one' | 'many-to-many' | 'mixed'
export type JoinKeyNormalization = 'exact' | 'trim' | 'trim-case-insensitive'

export interface JoinKeyMapping {
  leftColumnId: string
  rightColumnId: string
}

export interface JoinColumnRename {
  side: 'left' | 'right'
  columnId: string
  name: string
}

export interface JoinOptions {
  type: JoinType
  keyMappings: readonly JoinKeyMapping[]
  keyNormalization?: JoinKeyNormalization
  keyColumnNames?: readonly string[]
  columnRenames?: readonly JoinColumnRename[]
  leftSuffix?: string
  rightSuffix?: string
  duplicateKeySampleLimit?: number
}

export interface JoinError {
  code:
    | 'invalid-source'
    | 'invalid-join-type'
    | 'no-key-columns'
    | 'too-many-key-columns'
    | 'unknown-left-key-column'
    | 'unknown-right-key-column'
    | 'duplicate-left-key-column'
    | 'duplicate-right-key-column'
    | 'incompatible-key-kind'
    | 'invalid-normalization'
    | 'invalid-column-name'
    | 'invalid-suffix'
    | 'invalid-sample-limit'
    | 'too-many-columns'
    | 'too-many-rows'
    | 'too-many-cells'
  message: string
}

export interface JoinOutputColumn {
  id: string
  name: string
  kind: LogicalKind
  sourceSide: 'key' | 'left' | 'right'
  leftColumnId: string | null
  rightColumnId: string | null
}

export interface JoinDuplicateKeySample {
  keyValues: string[]
  leftCount: number
  rightCount: number
  outputPairs: number
}

export interface JoinSummary {
  type: JoinType
  leftRows: number
  rightRows: number
  matchedPairs: number
  matchedKeyGroups: number
  cardinality: JoinCardinality
  leftUnmatchedRows: number
  rightUnmatchedRows: number
  missingKeyRowsLeft: number
  missingKeyRowsRight: number
  duplicateKeyGroupsLeft: number
  duplicateKeyGroupsRight: number
  duplicateKeyGroups: number
  maxFanOut: number
  outputRows: number
  outputColumns: number
  rowMultiplication: boolean
}

export interface JoinAnalysisSuccess {
  ok: true
  summary: JoinSummary
  columns: readonly JoinOutputColumn[]
  duplicateKeySamples: readonly JoinDuplicateKeySample[]
  duplicateKeySamplesTruncated: boolean
  canExecute: boolean
  executionBlockers: readonly JoinError[]
}

export interface JoinFailure {
  ok: false
  errors: readonly JoinError[]
}

export type JoinAnalysisResult = JoinAnalysisSuccess | JoinFailure

export interface JoinSourceMetadata {
  sourceIndex: 0 | 1
  datasetId: string
  fileName: string
  workspace: 'csv' | 'excel'
  revision: number
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
}

export interface JoinSourceRowReference {
  sourceIndex: 0 | 1
  sourceRow: number
}

export interface JoinedRowOrigin {
  outputRow: number
  left: JoinSourceRowReference | null
  right: JoinSourceRowReference | null
}

export interface JoinedDataset {
  id: string
  columns: readonly JoinOutputColumn[]
  rows: readonly (readonly string[])[]
  kinds: readonly ColumnKind[]
  rowCount: number
  sources: readonly JoinSourceMetadata[]
  rowOrigins: readonly JoinedRowOrigin[]
}

export type JoinExecutionResult =
  | { ok: true; summary: JoinSummary; dataset: JoinedDataset }
  | JoinFailure

interface IndexedKeys {
  byKey: Map<string, number[]>
  keyValues: Map<string, string[]>
  missing: number[]
}

interface PlannedColumn extends JoinOutputColumn {
  leftIndex: number | null
  rightIndex: number | null
  kindSources: readonly ColumnKind[]
}

interface PreparedJoin extends JoinAnalysisSuccess {
  left: SharedDatasetView
  right: SharedDatasetView
  leftKeyIndexes: readonly number[]
  rightKeyIndexes: readonly number[]
  rightIndex: IndexedKeys
  plannedColumns: readonly PlannedColumn[]
  executionBlockers: readonly JoinError[]
}

const MAX_JOIN_KEYS = 16
const MAX_JOIN_COLUMNS = 100_000
const MAX_JOIN_CELLS = 10_000_000
const MAX_DUPLICATE_SAMPLES = 100


/** Return non-executable blockers for a cardinality estimate without allocating joined rows. */
export function getJoinExecutionBlockers(outputRows: number, outputColumns: number): JoinError[] {
  const blockers: JoinError[] = []
  if (!Number.isSafeInteger(outputColumns) || outputColumns < 0 || outputColumns > MAX_JOIN_COLUMNS) {
    blockers.push({ code: 'too-many-columns', message: 'The joined dataset exceeds the 100,000-column service limit.' })
  }
  if (!Number.isSafeInteger(outputRows) || outputRows < 0 || outputRows > MAX_RECORD_COUNT) {
    blockers.push({ code: 'too-many-rows', message: 'The join would produce more than the existing 500,000-row service limit.' })
  }
  const outputCells = outputRows * outputColumns
  if (!Number.isSafeInteger(outputCells) || outputCells < 0 || outputCells > MAX_JOIN_CELLS) {
    blockers.push({ code: 'too-many-cells', message: 'The join would exceed the 10,000,000-cell output budget. Reduce the key fan-out or selected columns.' })
  }
  return blockers
}

function failure(code: JoinError['code'], message: string): JoinFailure {
  return { ok: false, errors: [{ code, message }] }
}

function compatibleKind(left: LogicalKind, right: LogicalKind): boolean {
  return left === right || (
    (left === 'text' || left === 'categorical') &&
    (right === 'text' || right === 'categorical')
  )
}

function normalizePart(value: string, mode: JoinKeyNormalization): string {
  if (mode === 'exact') return value
  const trimmed = value.trim()
  return mode === 'trim-case-insensitive' ? trimmed.toLocaleLowerCase('en-US') : trimmed
}

function keyForRow(
  row: readonly string[],
  indexes: readonly number[],
  mode: JoinKeyNormalization,
): { key: string; values: string[] } | null {
  const values = indexes.map(index => row[index] ?? '')
  if (values.some(value => value.trim() === '')) return null
  return { key: JSON.stringify(values.map(value => normalizePart(value, mode))) ?? '', values }
}

function indexKeys(
  view: SharedDatasetView,
  indexes: readonly number[],
  mode: JoinKeyNormalization,
): IndexedKeys {
  const byKey = new Map<string, number[]>()
  const keyValues = new Map<string, string[]>()
  const missing: number[] = []
  for (const [rowIndex, row] of view.view.rows.entries()) {
    const item = keyForRow(row, indexes, mode)
    if (item === null) {
      missing.push(rowIndex)
      continue
    }
    const rows = byKey.get(item.key)
    if (rows === undefined) byKey.set(item.key, [rowIndex])
    else rows.push(rowIndex)
    if (!keyValues.has(item.key)) keyValues.set(item.key, item.values)
  }
  return { byKey, keyValues, missing }
}

function uniqueName(candidate: string, used: Set<string>): string {
  if (!used.has(candidate)) {
    used.add(candidate)
    return candidate
  }
  let occurrence = 2
  while (used.has(candidate + ' (' + occurrence + ')')) occurrence += 1
  const name = candidate + ' (' + occurrence + ')'
  used.add(name)
  return name
}

function sourceOrigin(source: SharedDatasetView, rowIndex: number, sourceIndex: 0 | 1): JoinSourceRowReference {
  return {
    sourceIndex,
    sourceRow: source.lineage?.rowOrigins[rowIndex]?.row ?? rowIndex + 1,
  }
}

function prepareJoin(
  left: SharedDatasetView,
  right: SharedDatasetView,
  options: JoinOptions,
): PreparedJoin | JoinFailure {
  const leftAccepted = acceptDatasetView(left)
  const rightAccepted = acceptDatasetView(right)
  if (!leftAccepted.ok || !rightAccepted.ok) {
    const messages = [
      ...(!leftAccepted.ok ? leftAccepted.errors.map(item => 'Left source: ' + item.message) : []),
      ...(!rightAccepted.ok ? rightAccepted.errors.map(item => 'Right source: ' + item.message) : []),
    ]
    return failure('invalid-source', messages.join(' '))
  }
  if (!['inner', 'left', 'right', 'full'].includes(options.type)) {
    return failure('invalid-join-type', 'Choose inner, left, right or full outer join.')
  }
  if (!Array.isArray(options.keyMappings) || options.keyMappings.length === 0) {
    return failure('no-key-columns', 'Select at least one matching key-column pair.')
  }
  if (options.keyMappings.length > MAX_JOIN_KEYS) {
    return failure('too-many-key-columns', 'A composite join key can contain at most 16 column pairs.')
  }
  const normalization = options.keyNormalization ?? 'exact'
  if (!['exact', 'trim', 'trim-case-insensitive'].includes(normalization)) {
    return failure('invalid-normalization', 'Choose an explicit supported key-normalization mode.')
  }
  const sampleLimit = options.duplicateKeySampleLimit ?? 25
  if (!Number.isInteger(sampleLimit) || sampleLimit < 0 || sampleLimit > MAX_DUPLICATE_SAMPLES) {
    return failure('invalid-sample-limit', 'Duplicate-key samples must be between 0 and 100.')
  }

  const leftKeyIndexes: number[] = []
  const rightKeyIndexes: number[] = []
  const seenLeft = new Set<string>()
  const seenRight = new Set<string>()
  for (const mapping of options.keyMappings) {
    const leftIndex = left.view.kinds.findIndex(kind => kind.columnId === mapping.leftColumnId)
    const rightIndex = right.view.kinds.findIndex(kind => kind.columnId === mapping.rightColumnId)
    if (leftIndex < 0) return failure('unknown-left-key-column', 'A selected left key column no longer exists.')
    if (rightIndex < 0) return failure('unknown-right-key-column', 'A selected right key column no longer exists.')
    if (seenLeft.has(mapping.leftColumnId)) return failure('duplicate-left-key-column', 'A left key column can be selected only once.')
    if (seenRight.has(mapping.rightColumnId)) return failure('duplicate-right-key-column', 'A right key column can be selected only once.')
    seenLeft.add(mapping.leftColumnId)
    seenRight.add(mapping.rightColumnId)
    const leftKind = left.view.kinds[leftIndex]!.kind
    const rightKind = right.view.kinds[rightIndex]!.kind
    if (!compatibleKind(leftKind, rightKind)) {
      return failure('incompatible-key-kind', 'Join key columns must have compatible logical kinds; no implicit conversion is performed.')
    }
    leftKeyIndexes.push(leftIndex)
    rightKeyIndexes.push(rightIndex)
  }

  const leftSuffix = options.leftSuffix ?? '_left'
  const rightSuffix = options.rightSuffix ?? '_right'
  if (
    typeof leftSuffix !== 'string' || typeof rightSuffix !== 'string' ||
    leftSuffix.trim() === '' || rightSuffix.trim() === '' ||
    leftSuffix.length > 32 || rightSuffix.length > 32
  ) {
    return failure('invalid-suffix', 'Left and right conflict suffixes must be non-empty and at most 32 characters.')
  }

  if (options.columnRenames !== undefined && !Array.isArray(options.columnRenames)) {
    return failure('invalid-column-name', 'Column renames must be supplied as a list.')
  }
  const renames = new Map<string, string>()
  for (const rename of options.columnRenames ?? []) {
    const source = rename.side === 'left' ? left : right
    const exists = source.view.kinds.some(kind => kind.columnId === rename.columnId)
    const renameKey = rename.side + ':' + rename.columnId
    if (
      (rename.side !== 'left' && rename.side !== 'right') ||
      !exists || renames.has(renameKey) ||
      typeof rename.name !== 'string' || rename.name.trim() === '' || rename.name.length > 255
    ) {
      return failure('invalid-column-name', 'Column renames must reference one source column and use a unique, non-empty name of at most 255 characters.')
    }
    renames.set(renameKey, rename.name.trim())
  }

  if (options.keyColumnNames !== undefined && !Array.isArray(options.keyColumnNames)) {
    return failure('invalid-column-name', 'Join key output names must be supplied as a list.')
  }
  const keyNames = options.keyColumnNames ?? options.keyMappings.map(mapping => {
    const index = left.view.kinds.findIndex(kind => kind.columnId === mapping.leftColumnId)
    return left.view.columns[index]!
  })
  if (
    keyNames.length !== options.keyMappings.length ||
    keyNames.some(name => typeof name !== 'string' || name.trim() === '' || name.length > 255) ||
    new Set(keyNames.map(name => name.trim())).size !== keyNames.length
  ) {
    return failure('invalid-column-name', 'Provide one unique, non-empty output name for each join key column.')
  }

  const usedNames = new Set<string>()
  const plannedColumns: PlannedColumn[] = []
  for (let keyIndex = 0; keyIndex < options.keyMappings.length; keyIndex += 1) {
    const mapping = options.keyMappings[keyIndex]!
    const leftIndex = leftKeyIndexes[keyIndex]!
    const rightIndex = rightKeyIndexes[keyIndex]!
    const leftKind = left.view.kinds[leftIndex]!
    const rightKind = right.view.kinds[rightIndex]!
    const name = uniqueName(keyNames[keyIndex]!.trim(), usedNames)
    plannedColumns.push({
      id: 'join-key-' + keyIndex,
      name,
      kind: leftKind.kind === rightKind.kind ? leftKind.kind : 'text',
      sourceSide: 'key',
      leftColumnId: mapping.leftColumnId,
      rightColumnId: mapping.rightColumnId,
      leftIndex,
      rightIndex,
      kindSources: [leftKind, rightKind],
    })
  }

  const keyLeftIds = new Set(options.keyMappings.map(mapping => mapping.leftColumnId))
  const keyRightIds = new Set(options.keyMappings.map(mapping => mapping.rightColumnId))
  for (const rename of options.columnRenames ?? []) {
    if ((rename.side === 'left' && keyLeftIds.has(rename.columnId)) || (rename.side === 'right' && keyRightIds.has(rename.columnId))) {
      return failure('invalid-column-name', 'Join key output names must be changed through keyColumnNames, not non-key column renames.')
    }
  }
  const leftNonKey = left.view.kinds.map((kind, index) => ({ kind, index })).filter(item => !keyLeftIds.has(item.kind.columnId))
  const rightNonKey = right.view.kinds.map((kind, index) => ({ kind, index })).filter(item => !keyRightIds.has(item.kind.columnId))
  const leftNames = new Set(leftNonKey.map(item => left.view.columns[item.index]!))
  const rightNames = new Set(rightNonKey.map(item => right.view.columns[item.index]!))
  const keyNameSet = new Set(keyNames.map(name => name.trim()))

  for (const { kind, index } of leftNonKey) {
    const baseName = renames.get('left:' + kind.columnId) ?? left.view.columns[index]!
    const conflict = rightNames.has(baseName) || keyNameSet.has(baseName)
    const candidate = conflict && !renames.has('left:' + kind.columnId) ? baseName + leftSuffix : baseName
    if (candidate.length > 255) return failure('invalid-column-name', 'A left output column name exceeds 255 characters after suffixing.')
    plannedColumns.push({
      id: 'join-left-' + kind.columnId,
      name: uniqueName(candidate, usedNames),
      kind: kind.kind,
      sourceSide: 'left',
      leftColumnId: kind.columnId,
      rightColumnId: null,
      leftIndex: index,
      rightIndex: null,
      kindSources: [kind],
    })
  }
  for (const { kind, index } of rightNonKey) {
    const baseName = renames.get('right:' + kind.columnId) ?? right.view.columns[index]!
    const conflict = leftNames.has(baseName) || keyNameSet.has(baseName)
    const candidate = conflict && !renames.has('right:' + kind.columnId) ? baseName + rightSuffix : baseName
    if (candidate.length > 255) return failure('invalid-column-name', 'A right output column name exceeds 255 characters after suffixing.')
    plannedColumns.push({
      id: 'join-right-' + kind.columnId,
      name: uniqueName(candidate, usedNames),
      kind: kind.kind,
      sourceSide: 'right',
      leftColumnId: null,
      rightColumnId: kind.columnId,
      leftIndex: null,
      rightIndex: index,
      kindSources: [kind],
    })
  }

  const leftIndex = indexKeys(left, leftKeyIndexes, normalization)
  const rightIndex = indexKeys(right, rightKeyIndexes, normalization)
  let matchedPairs = 0
  let matchedKeyGroups = 0
  let oneToManyKeyGroups = 0
  let manyToOneKeyGroups = 0
  let manyToManyKeyGroups = 0
  let leftUnmatchedRows = leftIndex.missing.length
  let rightUnmatchedRows = rightIndex.missing.length
  let duplicateKeyGroupsLeft = 0
  let duplicateKeyGroupsRight = 0
  let duplicateKeyGroups = 0
  let maxFanOut = 0
  const duplicateKeySamples: JoinDuplicateKeySample[] = []
  const allKeys = new Set([...leftIndex.byKey.keys(), ...rightIndex.byKey.keys()])

  for (const [key, leftRows] of leftIndex.byKey) {
    if (leftRows.length > 1) duplicateKeyGroupsLeft += 1
    const rightRows = rightIndex.byKey.get(key)
    if (rightRows === undefined) {
      leftUnmatchedRows += leftRows.length
      continue
    }
    const pairs = leftRows.length * rightRows.length
    matchedKeyGroups += 1
    if (leftRows.length > 1 && rightRows.length > 1) manyToManyKeyGroups += 1
    else if (leftRows.length > 1) manyToOneKeyGroups += 1
    else if (rightRows.length > 1) oneToManyKeyGroups += 1
    matchedPairs += pairs
    maxFanOut = Math.max(maxFanOut, pairs)
  }
  for (const [key, rightRows] of rightIndex.byKey) {
    if (rightRows.length > 1) duplicateKeyGroupsRight += 1
    if (!leftIndex.byKey.has(key)) rightUnmatchedRows += rightRows.length
  }
  for (const key of allKeys) {
    const leftRows = leftIndex.byKey.get(key) ?? []
    const rightRows = rightIndex.byKey.get(key) ?? []
    if (leftRows.length > 1 || rightRows.length > 1) {
      duplicateKeyGroups += 1
      if (duplicateKeySamples.length < sampleLimit) {
        duplicateKeySamples.push({
          keyValues: leftIndex.keyValues.get(key) ?? rightIndex.keyValues.get(key) ?? [],
          leftCount: leftRows.length,
          rightCount: rightRows.length,
          outputPairs: leftRows.length * rightRows.length,
        })
      }
    }
  }
  const cardinality: JoinCardinality = manyToManyKeyGroups > 0 ? 'many-to-many'
    : oneToManyKeyGroups > 0 && manyToOneKeyGroups > 0 ? 'mixed'
      : manyToOneKeyGroups > 0 ? 'many-to-one'
        : oneToManyKeyGroups > 0 ? 'one-to-many'
          : 'one-to-one'
  const outputRows =
    options.type === 'inner' ? matchedPairs :
    options.type === 'left' ? matchedPairs + leftUnmatchedRows :
    options.type === 'right' ? matchedPairs + rightUnmatchedRows :
    matchedPairs + leftUnmatchedRows + rightUnmatchedRows

  const executionBlockers = getJoinExecutionBlockers(outputRows, plannedColumns.length)

  const summary: JoinSummary = {
    type: options.type,
    leftRows: left.view.rowCount,
    rightRows: right.view.rowCount,
    matchedPairs,
    matchedKeyGroups,
    cardinality,
    leftUnmatchedRows,
    rightUnmatchedRows,
    missingKeyRowsLeft: leftIndex.missing.length,
    missingKeyRowsRight: rightIndex.missing.length,
    duplicateKeyGroupsLeft,
    duplicateKeyGroupsRight,
    duplicateKeyGroups,
    maxFanOut,
    outputRows,
    outputColumns: plannedColumns.length,
    rowMultiplication: maxFanOut > 1,
  }
  return {
    ok: true,
    summary,
    columns: plannedColumns.map(column => ({
      id: column.id,
      name: column.name,
      kind: column.kind,
      sourceSide: column.sourceSide,
      leftColumnId: column.leftColumnId,
      rightColumnId: column.rightColumnId,
    })),
    duplicateKeySamples,
    duplicateKeySamplesTruncated: duplicateKeyGroups > duplicateKeySamples.length,
    canExecute: executionBlockers.length === 0,
    executionBlockers,
    left,
    right,
    leftKeyIndexes,
    rightKeyIndexes,
    rightIndex,
    plannedColumns,
  }
}

/** Estimate exact output cardinality and expose duplicate-key fan-out before materialization. */
export function analyzeJoin(
  left: SharedDatasetView,
  right: SharedDatasetView,
  options: JoinOptions,
): JoinAnalysisResult {
  const prepared = prepareJoin(left, right, options)
  if (!prepared.ok) return prepared
  return {
    ok: true,
    summary: prepared.summary,
    columns: prepared.columns,
    duplicateKeySamples: prepared.duplicateKeySamples,
    duplicateKeySamplesTruncated: prepared.duplicateKeySamplesTruncated,
    canExecute: prepared.canExecute,
    executionBlockers: prepared.executionBlockers,
  }
}

/** Execute an already-reviewed relational join without mutating either source. */
export function executeJoin(
  left: SharedDatasetView,
  right: SharedDatasetView,
  options: JoinOptions,
): JoinExecutionResult {
  const prepared = prepareJoin(left, right, options)
  if (!prepared.ok) return prepared
  if (!prepared.canExecute) return { ok: false, errors: prepared.executionBlockers }
  const rows: string[][] = []
  const rowOrigins: JoinedRowOrigin[] = []
  const includeRightUnmatched = options.type === 'right' || options.type === 'full'
  const matchedRight = includeRightUnmatched ? new Set<number>() : null

  const emit = (leftRowIndex: number | null, rightRowIndex: number | null) => {
    const leftRow = leftRowIndex === null ? null : left.view.rows[leftRowIndex]!
    const rightRow = rightRowIndex === null ? null : right.view.rows[rightRowIndex]!
    const output = prepared.plannedColumns.map(column => {
      if (column.sourceSide === 'key') {
        const leftValue = leftRow === null || column.leftIndex === null ? '' : leftRow[column.leftIndex] ?? ''
        const rightValue = rightRow === null || column.rightIndex === null ? '' : rightRow[column.rightIndex] ?? ''
        return leftValue !== '' ? leftValue : rightValue
      }
      if (column.sourceSide === 'left') {
        return leftRow === null || column.leftIndex === null ? '' : leftRow[column.leftIndex] ?? ''
      }
      return rightRow === null || column.rightIndex === null ? '' : rightRow[column.rightIndex] ?? ''
    })
    rows.push(output)
    rowOrigins.push({
      outputRow: rows.length,
      left: leftRowIndex === null ? null : sourceOrigin(left, leftRowIndex, 0),
      right: rightRowIndex === null ? null : sourceOrigin(right, rightRowIndex, 1),
    })
  }

  for (const [leftRowIndex, row] of left.view.rows.entries()) {
    const item = keyForRow(row, prepared.leftKeyIndexes, options.keyNormalization ?? 'exact')
    const matches = item === null ? undefined : prepared.rightIndex.byKey.get(item.key)
    if (matches !== undefined && matches.length > 0) {
      for (const rightRowIndex of matches) {
        matchedRight?.add(rightRowIndex)
        emit(leftRowIndex, rightRowIndex)
      }
    } else if (options.type === 'left' || options.type === 'full') {
      emit(leftRowIndex, null)
    }
  }

  if (includeRightUnmatched) {
    for (const [rightRowIndex] of right.view.rows.entries()) {
      if (!matchedRight?.has(rightRowIndex)) emit(null, rightRowIndex)
    }
  }

  const kinds: ColumnKind[] = prepared.plannedColumns.map(column => {
    const sourceKinds = new Set(column.kindSources.map(kind => kind.source))
    return {
      columnId: column.id,
      kind: column.kind,
      source: sourceKinds.size === 1 ? column.kindSources[0]!.source : 'unspecified',
      unparsedCount: column.kindSources.reduce((sum, kind) => sum + kind.unparsedCount, 0),
      // Source row numbers are side-specific and cannot safely be copied into joined output samples.
      sampleUnparsed: [],
    }
  })

  return {
    ok: true,
    summary: prepared.summary,
    dataset: {
      id: 'join-' + left.view.id + '-' + right.view.id,
      columns: prepared.columns,
      rows,
      kinds,
      rowCount: rows.length,
      sources: [
        {
          sourceIndex: 0,
          datasetId: left.view.id,
          fileName: left.view.provenance.fileName,
          workspace: left.view.provenance.workspace,
          revision: left.view.provenance.revision,
          workbookId: left.lineage?.workbookId ?? null,
          worksheetId: left.lineage?.worksheetId ?? null,
          worksheetName: left.lineage?.worksheetName ?? null,
        },
        {
          sourceIndex: 1,
          datasetId: right.view.id,
          fileName: right.view.provenance.fileName,
          workspace: right.view.provenance.workspace,
          revision: right.view.provenance.revision,
          workbookId: right.lineage?.workbookId ?? null,
          worksheetId: right.lineage?.worksheetId ?? null,
          worksheetName: right.lineage?.worksheetName ?? null,
        },
      ],
      rowOrigins,
    },
  }
}
