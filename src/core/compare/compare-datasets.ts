import type { Column, Dataset } from '../types.ts'

export type KeyNormalization = 'exact' | 'trim' | 'trim-case-insensitive'

export interface ComparisonKeyMapping {
  leftColumnId: string
  rightColumnId: string
}

export interface DatasetComparisonOptions {
  keyMappings: readonly ComparisonKeyMapping[]
  keyNormalization?: KeyNormalization
  sampleLimit?: number
  cellChangeLimit?: number
}

export interface DatasetComparisonError {
  code:
    | 'no-key-columns'
    | 'too-many-key-columns'
    | 'unknown-left-key-column'
    | 'unknown-right-key-column'
    | 'duplicate-left-key-column'
    | 'duplicate-right-key-column'
    | 'synthetic-key-column'
    | 'invalid-sample-limit'
    | 'invalid-cell-change-limit'
  message: string
}

export interface ComparisonColumnSummary {
  name: string
  occurrence: number
}

export interface ChangedColumnSummary extends ComparisonColumnSummary {
  changedCells: number
}

export interface ComparisonRecordSummary {
  rowSource: number
  keyValues: string[]
}

export interface ChangedRecordSummary {
  leftRowSource: number
  rightRowSource: number
  keyValues: string[]
  changedColumnCount: number
}

export interface AmbiguousRecordSummary {
  side: 'left' | 'right'
  rowSource: number
  keyValues: string[]
  reason: 'missing-key' | 'duplicate-key'
}

export interface DuplicateKeyGroupSummary {
  keyValues: string[]
  leftCount: number
  rightCount: number
  leftRowSources: number[]
  rightRowSources: number[]
  leftRowSourcesTruncated: boolean
  rightRowSourcesTruncated: boolean
}

export interface ChangedCellSummary {
  leftRowSource: number
  rightRowSource: number
  keyValues: string[]
  columnName: string
  occurrence: number
  leftValue: string
  rightValue: string
}

export interface DatasetComparisonCounts {
  leftRows: number
  rightRows: number
  matchedRecords: number
  unchangedRecords: number
  changedRecords: number
  addedRecords: number
  removedRecords: number
  ambiguousRecords: number
  missingKeyRows: number
  duplicateKeyGroups: number
  addedColumns: number
  removedColumns: number
  changedColumns: number
  changedCells: number
}

export interface DatasetComparisonTruncation {
  addedColumns: boolean
  removedColumns: boolean
  changedColumns: boolean
  changedRecords: boolean
  addedRecords: boolean
  removedRecords: boolean
  ambiguousRecords: boolean
  duplicateKeyGroups: boolean
  changedCells: boolean
}

export interface DatasetComparisonSuccess {
  ok: true
  keyMappings: ComparisonKeyMapping[]
  keyNormalization: KeyNormalization
  counts: DatasetComparisonCounts
  addedColumns: ComparisonColumnSummary[]
  removedColumns: ComparisonColumnSummary[]
  changedColumns: ChangedColumnSummary[]
  changedRecords: ChangedRecordSummary[]
  addedRecords: ComparisonRecordSummary[]
  removedRecords: ComparisonRecordSummary[]
  ambiguousRecords: AmbiguousRecordSummary[]
  duplicateKeyGroups: DuplicateKeyGroupSummary[]
  changedCells: ChangedCellSummary[]
  truncated: DatasetComparisonTruncation
}

export interface DatasetComparisonFailure {
  ok: false
  errors: DatasetComparisonError[]
}

export type DatasetComparisonResult = DatasetComparisonSuccess | DatasetComparisonFailure

interface IndexedRows {
  byKey: Map<string, number[]>
  missing: number[]
}

interface CommonColumn {
  left: Column
  right: Column
  leftIndex: number
  rightIndex: number
}

function columnKey(column: Column): string {
  return JSON.stringify([column.name, column.occurrence]) ?? ''
}

function columnSummary(column: Column): ComparisonColumnSummary {
  return { name: column.name, occurrence: column.occurrence }
}

function normalizeKeyPart(value: string, mode: KeyNormalization): string {
  if (mode === 'exact') return value
  const trimmed = value.trim()
  return mode === 'trim-case-insensitive' ? trimmed.toLocaleLowerCase('en-US') : trimmed
}

function isMissingKeyPart(value: string): boolean {
  return value.trim().length === 0
}

function rawKeyValues(dataset: Dataset, rowIndex: number, keyIndexes: readonly number[]): string[] {
  const row = dataset.rows[rowIndex] ?? []
  return keyIndexes.map((index) => row[index] ?? '')
}

function buildKeyIndex(
  dataset: Dataset,
  keyIndexes: readonly number[],
  mode: KeyNormalization,
): IndexedRows {
  const byKey = new Map<string, number[]>()
  const missing: number[] = []
  for (let rowIndex = 0; rowIndex < dataset.rows.length; rowIndex += 1) {
    const values = rawKeyValues(dataset, rowIndex, keyIndexes)
    if (values.some((value) => isMissingKeyPart(value))) {
      missing.push(rowIndex)
      continue
    }
    const key = JSON.stringify(values.map((value) => normalizeKeyPart(value, mode))) ?? ''
    const indexes = byKey.get(key)
    if (indexes === undefined) byKey.set(key, [rowIndex])
    else indexes.push(rowIndex)
  }
  return { byKey, missing }
}

function validateOptions(
  left: Dataset,
  right: Dataset,
  options: DatasetComparisonOptions,
): { leftIndexes: number[]; rightIndexes: number[]; mode: KeyNormalization; sampleLimit: number; cellChangeLimit: number } | DatasetComparisonFailure {
  const errors: DatasetComparisonError[] = []
  const mappings = options.keyMappings
  if (mappings.length === 0) {
    errors.push({ code: 'no-key-columns', message: 'Select at least one matching key-column pair before comparing datasets.' })
  }
  if (mappings.length > 16) {
    errors.push({ code: 'too-many-key-columns', message: 'A composite key can contain at most 16 column pairs.' })
  }
  const leftIndexes: number[] = []
  const rightIndexes: number[] = []
  const seenLeft = new Set<string>()
  const seenRight = new Set<string>()
  for (const mapping of mappings) {
    const leftIndex = left.columns.findIndex((column) => column.id === mapping.leftColumnId)
    const rightIndex = right.columns.findIndex((column) => column.id === mapping.rightColumnId)
    if (leftIndex < 0) errors.push({ code: 'unknown-left-key-column', message: 'A selected left key column no longer exists.' })
    else {
      const column = left.columns[leftIndex]!
      if (column.synthetic || column.name.trim() === '') errors.push({ code: 'synthetic-key-column', message: 'Synthetic or unnamed columns cannot be used as comparison keys.' })
      if (seenLeft.has(column.id)) errors.push({ code: 'duplicate-left-key-column', message: 'A left key column can be selected only once.' })
      seenLeft.add(column.id)
      leftIndexes.push(leftIndex)
    }
    if (rightIndex < 0) errors.push({ code: 'unknown-right-key-column', message: 'A selected right key column no longer exists.' })
    else {
      const column = right.columns[rightIndex]!
      if (column.synthetic || column.name.trim() === '') errors.push({ code: 'synthetic-key-column', message: 'Synthetic or unnamed columns cannot be used as comparison keys.' })
      if (seenRight.has(column.id)) errors.push({ code: 'duplicate-right-key-column', message: 'A right key column can be selected only once.' })
      seenRight.add(column.id)
      rightIndexes.push(rightIndex)
    }
  }
  if (!Number.isInteger(options.sampleLimit ?? 100) || (options.sampleLimit ?? 100) < 0 || (options.sampleLimit ?? 100) > 1000) {
    errors.push({ code: 'invalid-sample-limit', message: 'The comparison sample limit must be a whole number from 0 to 1,000.' })
  }
  if (!Number.isInteger(options.cellChangeLimit ?? 500) || (options.cellChangeLimit ?? 500) < 0 || (options.cellChangeLimit ?? 500) > 5000) {
    errors.push({ code: 'invalid-cell-change-limit', message: 'The changed-cell sample limit must be a whole number from 0 to 5,000.' })
  }
  if (errors.length > 0) return { ok: false, errors }
  return {
    leftIndexes,
    rightIndexes,
    mode: options.keyNormalization ?? 'exact',
    sampleLimit: options.sampleLimit ?? 100,
    cellChangeLimit: options.cellChangeLimit ?? 500,
  }
}

export function compareDatasets(
  left: Dataset,
  right: Dataset,
  options: DatasetComparisonOptions,
): DatasetComparisonResult {
  const validated = validateOptions(left, right, options)
  if ('ok' in validated) return validated
  const { leftIndexes, rightIndexes, mode, sampleLimit, cellChangeLimit } = validated

  const leftIndex = buildKeyIndex(left, leftIndexes, mode)
  const rightIndex = buildKeyIndex(right, rightIndexes, mode)
  const ambiguousRecords: AmbiguousRecordSummary[] = []
  const duplicateKeyGroups: DuplicateKeyGroupSummary[] = []
  let ambiguousRecordsCount = 0
  let missingKeyRows = 0
  let duplicateKeyGroupsCount = 0

  for (const rowIndex of leftIndex.missing) {
    missingKeyRows += 1
    ambiguousRecordsCount += 1
    if (ambiguousRecords.length < sampleLimit) ambiguousRecords.push({
      side: 'left',
      rowSource: rowIndex + 1,
      keyValues: rawKeyValues(left, rowIndex, leftIndexes),
      reason: 'missing-key',
    })
  }
  for (const rowIndex of rightIndex.missing) {
    missingKeyRows += 1
    ambiguousRecordsCount += 1
    if (ambiguousRecords.length < sampleLimit) ambiguousRecords.push({
      side: 'right',
      rowSource: rowIndex + 1,
      keyValues: rawKeyValues(right, rowIndex, rightIndexes),
      reason: 'missing-key',
    })
  }

  const allKeys = new Set([...leftIndex.byKey.keys(), ...rightIndex.byKey.keys()])
  const duplicateKeys = new Set<string>()
  for (const key of allKeys) {
    const leftRows = leftIndex.byKey.get(key) ?? []
    const rightRows = rightIndex.byKey.get(key) ?? []
    if (leftRows.length <= 1 && rightRows.length <= 1) continue
    duplicateKeys.add(key)
    duplicateKeyGroupsCount += 1
    ambiguousRecordsCount += leftRows.length + rightRows.length
    const keyValues = leftRows.length > 0
      ? rawKeyValues(left, leftRows[0]!, leftIndexes)
      : rawKeyValues(right, rightRows[0]!, rightIndexes)
    if (duplicateKeyGroups.length < sampleLimit) duplicateKeyGroups.push({
      keyValues,
      leftCount: leftRows.length,
      rightCount: rightRows.length,
      leftRowSources: leftRows.slice(0, sampleLimit).map((index) => index + 1),
      rightRowSources: rightRows.slice(0, sampleLimit).map((index) => index + 1),
      leftRowSourcesTruncated: leftRows.length > sampleLimit,
      rightRowSourcesTruncated: rightRows.length > sampleLimit,
    })
    for (const rowIndex of leftRows) {
      if (ambiguousRecords.length < sampleLimit) ambiguousRecords.push({
        side: 'left',
        rowSource: rowIndex + 1,
        keyValues: rawKeyValues(left, rowIndex, leftIndexes),
        reason: 'duplicate-key',
      })
    }
    for (const rowIndex of rightRows) {
      if (ambiguousRecords.length < sampleLimit) ambiguousRecords.push({
        side: 'right',
        rowSource: rowIndex + 1,
        keyValues: rawKeyValues(right, rowIndex, rightIndexes),
        reason: 'duplicate-key',
      })
    }
  }

  const leftColumnsByKey = new Map<string, { column: Column; index: number }>()
  const rightColumnsByKey = new Map<string, { column: Column; index: number }>()
  left.columns.forEach((column, index) => leftColumnsByKey.set(columnKey(column), { column, index }))
  right.columns.forEach((column, index) => rightColumnsByKey.set(columnKey(column), { column, index }))
  const commonColumns: CommonColumn[] = []
  const removedColumns: ComparisonColumnSummary[] = []
  const addedColumns: ComparisonColumnSummary[] = []
  for (const column of left.columns) {
    const match = rightColumnsByKey.get(columnKey(column))
    if (match === undefined) removedColumns.push(columnSummary(column))
    else {
      const leftColumn = leftColumnsByKey.get(columnKey(column))!
      commonColumns.push({ left: column, right: match.column, leftIndex: leftColumn.index, rightIndex: match.index })
    }
  }
  for (const column of right.columns) {
    if (!leftColumnsByKey.has(columnKey(column))) addedColumns.push(columnSummary(column))
  }

  const changedColumnCounts = new Map<string, { column: Column; count: number }>()
  const changedRecords: ChangedRecordSummary[] = []
  const changedCells: ChangedCellSummary[] = []
  const addedRecords: ComparisonRecordSummary[] = []
  const removedRecords: ComparisonRecordSummary[] = []
  let matchedRecords = 0
  let changedRecordsCount = 0
  let changedCellsCount = 0
  let addedRecordsCount = 0
  let removedRecordsCount = 0

  for (const [key, leftRows] of leftIndex.byKey) {
    if (duplicateKeys.has(key)) continue
    const leftRowIndex = leftRows[0]!
    const rightRows = rightIndex.byKey.get(key)
    if (rightRows === undefined) {
      removedRecordsCount += 1
      if (removedRecords.length < sampleLimit) removedRecords.push({
        rowSource: leftRowIndex + 1,
        keyValues: rawKeyValues(left, leftRowIndex, leftIndexes),
      })
      continue
    }
    if (duplicateKeys.has(key)) continue
    matchedRecords += 1
    const rightRowIndex = rightRows[0]!
    const leftRow = left.rows[leftRowIndex] ?? []
    const rightRow = right.rows[rightRowIndex] ?? []
    const changedInRecord = new Set<string>()
    for (const common of commonColumns) {
      const leftValue = leftRow[common.leftIndex] ?? ''
      const rightValue = rightRow[common.rightIndex] ?? ''
      if (leftValue === rightValue) continue
      const keyForColumn = columnKey(common.left)
      const existing = changedColumnCounts.get(keyForColumn)
      if (existing === undefined) changedColumnCounts.set(keyForColumn, { column: common.left, count: 1 })
      else existing.count += 1
      changedCellsCount += 1
      if (changedCells.length < cellChangeLimit) changedCells.push({
        leftRowSource: leftRowIndex + 1,
        rightRowSource: rightRowIndex + 1,
        keyValues: rawKeyValues(left, leftRowIndex, leftIndexes),
        columnName: common.left.name,
        occurrence: common.left.occurrence,
        leftValue,
        rightValue,
      })
      changedInRecord.add(keyForColumn)
    }
    if (changedInRecord.size > 0) {
      changedRecordsCount += 1
      if (changedRecords.length < sampleLimit) changedRecords.push({
        leftRowSource: leftRowIndex + 1,
        rightRowSource: rightRowIndex + 1,
        keyValues: rawKeyValues(left, leftRowIndex, leftIndexes),
        changedColumnCount: changedInRecord.size,
      })
    }
  }

  for (const [key, rightRows] of rightIndex.byKey) {
    if (duplicateKeys.has(key) || leftIndex.byKey.has(key)) continue
    const rowIndex = rightRows[0]!
    addedRecordsCount += 1
    if (addedRecords.length < sampleLimit) addedRecords.push({
      rowSource: rowIndex + 1,
      keyValues: rawKeyValues(right, rowIndex, rightIndexes),
    })
  }

  const changedColumns = [...changedColumnCounts.values()].map(({ column, count }) => ({
    ...columnSummary(column),
    changedCells: count,
  }))
  const unchangedRecords = matchedRecords - changedRecordsCount

  return {
    ok: true,
    keyMappings: options.keyMappings.map((mapping) => ({ ...mapping })),
    keyNormalization: mode,
    counts: {
      leftRows: left.rows.length,
      rightRows: right.rows.length,
      matchedRecords,
      unchangedRecords,
      changedRecords: changedRecordsCount,
      addedRecords: addedRecordsCount,
      removedRecords: removedRecordsCount,
      ambiguousRecords: ambiguousRecordsCount,
      missingKeyRows,
      duplicateKeyGroups: duplicateKeyGroupsCount,
      addedColumns: addedColumns.length,
      removedColumns: removedColumns.length,
      changedColumns: changedColumns.length,
      changedCells: changedCellsCount,
    },
    addedColumns: addedColumns.slice(0, sampleLimit),
    removedColumns: removedColumns.slice(0, sampleLimit),
    changedColumns: changedColumns.slice(0, sampleLimit),
    changedRecords,
    addedRecords,
    removedRecords,
    ambiguousRecords,
    duplicateKeyGroups,
    changedCells,
    truncated: {
      addedColumns: addedColumns.length > sampleLimit,
      removedColumns: removedColumns.length > sampleLimit,
      changedColumns: changedColumns.length > sampleLimit,
      changedRecords: changedRecordsCount > changedRecords.length,
      addedRecords: addedRecordsCount > addedRecords.length,
      removedRecords: removedRecordsCount > removedRecords.length,
      ambiguousRecords: ambiguousRecordsCount > ambiguousRecords.length,
      duplicateKeyGroups: duplicateKeyGroupsCount > duplicateKeyGroups.length,
      changedCells: changedCellsCount > changedCells.length,
    },
  }
}
