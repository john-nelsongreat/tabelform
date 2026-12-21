import type { Cell, Column, Dataset } from '../types.ts'
import { MAX_RECORD_COUNT } from '../import/limits.ts'

export type JoinType = 'inner' | 'left' | 'right' | 'full'
export type JoinKeyNormalization = 'exact' | 'trim' | 'trim-case-insensitive'
export type JoinCardinality = 'one-to-one' | 'one-to-many' | 'many-to-one' | 'many-to-many' | 'mixed'

export interface JoinKeyMapping {
  leftColumnId: string
  rightColumnId: string
}

export interface JoinOptions {
  joinType: JoinType
  keyMappings: readonly JoinKeyMapping[]
  keyNormalization?: JoinKeyNormalization
  leftSuffix?: string
  rightSuffix?: string
  /** Optional output header overrides keyed by `left:<columnId>` or `right:<columnId>`. */
  columnNameOverrides?: Readonly<Record<string, string>>
}

export interface JoinPreview {
  joinType: JoinType
  cardinality: JoinCardinality
  leftRows: number
  rightRows: number
  matchedKeyGroups: number
  matchedRowPairs: number
  unmatchedLeftRows: number
  unmatchedRightRows: number
  missingLeftKeyRows: number
  missingRightKeyRows: number
  duplicateKeyGroups: number
  manyToManyKeyGroups: number
  rowMultiplicationGroups: number
  outputColumns: number
  estimatedOutputRows: number
  estimatedOutputCells: number
  withinRowLimit: boolean
  withinColumnLimit: boolean
  withinCellLimit: boolean
  warnings: string[]
}

export interface JoinError {
  code:
    | 'no-key-columns'
    | 'invalid-key-mappings'
    | 'invalid-join-type'
    | 'invalid-key-normalization'
    | 'too-many-key-columns'
    | 'unknown-left-key-column'
    | 'unknown-right-key-column'
    | 'duplicate-left-key-column'
    | 'duplicate-right-key-column'
    | 'synthetic-key-column'
    | 'invalid-suffix'
    | 'unknown-column-rename'
    | 'invalid-column-rename'
    | 'too-many-columns'
    | 'too-many-rows'
    | 'too-many-cells'
  message: string
  mappingIndex?: number
}

export interface JoinAnalysisSuccess {
  ok: true
  preview: JoinPreview
}

export interface JoinAnalysisFailure {
  ok: false
  errors: JoinError[]
}

export type JoinAnalysisResult = JoinAnalysisSuccess | JoinAnalysisFailure

export interface JoinRowSource {
  leftRowSource: number | null
  rightRowSource: number | null
}

export interface JoinSuccess {
  ok: true
  dataset: Dataset
  rowSources: JoinRowSource[]
  preview: JoinPreview
}

export interface JoinFailure {
  ok: false
  errors: JoinError[]
}

export type JoinResult = JoinSuccess | JoinFailure

export const MAX_JOIN_KEY_COLUMNS = 8
export const MAX_JOIN_COLUMNS = 16_384
export const MAX_JOIN_CELLS = 5_000_000

interface RowIndex {
  byKey: Map<string, number[]>
  missingRows: number[]
}

interface JoinAnalysisInternal {
  ok: true
  preview: JoinPreview
  leftIndex: RowIndex
  rightIndex: RowIndex
}

interface JoinAnalysisInternalFailure {
  ok: false
  errors: JoinError[]
}

type InternalResult = JoinAnalysisInternal | JoinAnalysisInternalFailure

function normalizeKeyPart(value: string, mode: JoinKeyNormalization): string {
  if (mode === 'exact') return value
  const trimmed = value.trim()
  return mode === 'trim-case-insensitive' ? trimmed.toLocaleLowerCase('en-US') : trimmed
}

function encodeKey(values: readonly string[], mode: JoinKeyNormalization): string | null {
  if (values.some((value) => value.trim() === '')) return null
  return JSON.stringify(values.map((value) => normalizeKeyPart(value, mode)))
}

function buildRowIndex(
  dataset: Dataset,
  keyIndexes: readonly number[],
  mode: JoinKeyNormalization,
): RowIndex {
  const byKey = new Map<string, number[]>()
  const missingRows: number[] = []
  for (let rowIndex = 0; rowIndex < dataset.rows.length; rowIndex += 1) {
    const row = dataset.rows[rowIndex] ?? []
    const key = encodeKey(keyIndexes.map((index) => row[index] ?? ''), mode)
    if (key === null) {
      missingRows.push(rowIndex)
      continue
    }
    const indexes = byKey.get(key)
    if (indexes === undefined) byKey.set(key, [rowIndex])
    else indexes.push(rowIndex)
  }
  return { byKey, missingRows }
}

/** Suggests exact header-name + duplicate-occurrence pairs; unmatched columns are not join keys. */
export function suggestJoinKeyMappings(left: Dataset, right: Dataset): JoinKeyMapping[] {
  const rightByKey = new Map<string, Column>()
  for (const column of right.columns) {
    if (!column.synthetic && column.name.trim() !== '') rightByKey.set(JSON.stringify([column.name, column.occurrence]), column)
  }
  return left.columns.flatMap((column) => {
    if (column.synthetic || column.name.trim() === '') return []
    const match = rightByKey.get(JSON.stringify([column.name, column.occurrence]))
    return match === undefined ? [] : [{ leftColumnId: column.id, rightColumnId: match.id }]
  }).slice(0, MAX_JOIN_KEY_COLUMNS)
}

function validateOptions(left: Dataset, right: Dataset, options: JoinOptions): {
  errors: JoinError[]
  leftKeyIndexes: number[]
  rightKeyIndexes: number[]
} {
  const errors: JoinError[] = []
  const leftKeyIndexes: number[] = []
  const rightKeyIndexes: number[] = []
  const mappings = Array.isArray(options.keyMappings) ? options.keyMappings : []
  if (!Array.isArray(options.keyMappings)) errors.push({ code: 'invalid-key-mappings', message: 'Join key mappings must be a list of left/right column pairs.' })
  if (!['inner', 'left', 'right', 'full'].includes(options.joinType)) errors.push({ code: 'invalid-join-type', message: 'Choose an inner, left, right or full outer join.' })
  if (!['exact', 'trim', 'trim-case-insensitive'].includes(options.keyNormalization ?? 'exact')) errors.push({ code: 'invalid-key-normalization', message: 'Choose exact, trimmed or trimmed case-insensitive key matching.' })
  if (mappings.length === 0) {
    errors.push({ code: 'no-key-columns', message: 'Choose at least one matching key-column pair.' })
  }
  if (mappings.length > MAX_JOIN_KEY_COLUMNS) {
    errors.push({
      code: 'too-many-key-columns',
      message: `A join can use at most ${MAX_JOIN_KEY_COLUMNS} key-column pairs.`,
    })
  }
  const leftSuffix = options.leftSuffix ?? '_left'
  const rightSuffix = options.rightSuffix ?? '_right'
  if (typeof leftSuffix !== 'string' || typeof rightSuffix !== 'string' || leftSuffix.length > 32 || rightSuffix.length > 32 ||
      /[\u0000-\u001f]/.test(leftSuffix) || /[\u0000-\u001f]/.test(rightSuffix)) {
    errors.push({ code: 'invalid-suffix', message: 'Column conflict suffixes must be 32 characters or fewer and contain no control characters.' })
  }

  const allowedRenameIds = new Set([
    ...left.columns.map((column) => 'left:' + column.id),
    ...right.columns.map((column) => 'right:' + column.id),
  ])
  if (options.columnNameOverrides !== undefined && (typeof options.columnNameOverrides !== 'object' || options.columnNameOverrides === null || Array.isArray(options.columnNameOverrides))) {
    errors.push({ code: 'invalid-column-rename', message: 'Column name overrides must be a mapping of output column ids to names.' })
  }
  for (const [columnId, value] of Object.entries(options.columnNameOverrides ?? {})) {
    if (!allowedRenameIds.has(columnId)) errors.push({
      code: 'unknown-column-rename',
      message: 'A column rename refers to a column that no longer exists.',
    })
    if (typeof value !== 'string' || value.trim() === '' || value.length > 256 || /[\u0000-\u001f]/.test(value)) errors.push({
      code: 'invalid-column-rename',
      message: 'Renamed output headers must contain visible text, be 256 characters or fewer, and contain no control characters.',
    })
  }

  const usedLeft = new Set<string>()
  const usedRight = new Set<string>()
  for (const [mappingIndex, mapping] of mappings.entries()) {
    if (mapping === null || typeof mapping !== 'object' || typeof mapping.leftColumnId !== 'string' || typeof mapping.rightColumnId !== 'string') {
      errors.push({ code: 'invalid-key-mappings', message: 'Every join key must contain a left and right column id.', mappingIndex })
      continue
    }
    const leftIndex = left.columns.findIndex((column) => column.id === mapping.leftColumnId)
    const rightIndex = right.columns.findIndex((column) => column.id === mapping.rightColumnId)
    if (leftIndex < 0) errors.push({
      code: 'unknown-left-key-column',
      message: 'A selected left key column no longer exists.',
      mappingIndex,
    })
    if (rightIndex < 0) errors.push({
      code: 'unknown-right-key-column',
      message: 'A selected right key column no longer exists.',
      mappingIndex,
    })
    if (usedLeft.has(mapping.leftColumnId)) errors.push({
      code: 'duplicate-left-key-column',
      message: 'A left column can appear only once in the join key.',
      mappingIndex,
    })
    if (usedRight.has(mapping.rightColumnId)) errors.push({
      code: 'duplicate-right-key-column',
      message: 'A right column can appear only once in the join key.',
      mappingIndex,
    })
    usedLeft.add(mapping.leftColumnId)
    usedRight.add(mapping.rightColumnId)
    if (leftIndex >= 0) {
      if (left.columns[leftIndex]!.synthetic || left.columns[leftIndex]!.name.trim() === '') errors.push({
        code: 'synthetic-key-column',
        message: 'Synthetic or empty-header columns cannot be used as join keys.',
        mappingIndex,
      })
      leftKeyIndexes.push(leftIndex)
    }
    if (rightIndex >= 0) {
      if (right.columns[rightIndex]!.synthetic || right.columns[rightIndex]!.name.trim() === '') errors.push({
        code: 'synthetic-key-column',
        message: 'Synthetic or empty-header columns cannot be used as join keys.',
        mappingIndex,
      })
      rightKeyIndexes.push(rightIndex)
    }
  }
  return { errors, leftKeyIndexes, rightKeyIndexes }
}

function analyzeInternal(left: Dataset, right: Dataset, options: JoinOptions): InternalResult {
  const validation = validateOptions(left, right, options)
  if (validation.errors.length > 0) return { ok: false, errors: validation.errors }

  const mode = options.keyNormalization ?? 'exact'
  const leftIndex = buildRowIndex(left, validation.leftKeyIndexes, mode)
  const rightIndex = buildRowIndex(right, validation.rightKeyIndexes, mode)
  const keys = new Set([...leftIndex.byKey.keys(), ...rightIndex.byKey.keys()])

  let matchedKeyGroups = 0
  let matchedRowPairs = 0
  let unmatchedLeftRows = leftIndex.missingRows.length
  let unmatchedRightRows = rightIndex.missingRows.length
  let duplicateKeyGroups = 0
  let manyToManyKeyGroups = 0
  let rowMultiplicationGroups = 0
  let matchingLeftMultiplicity = false
  let matchingRightMultiplicity = false

  for (const key of keys) {
    const leftRows = leftIndex.byKey.get(key) ?? []
    const rightRows = rightIndex.byKey.get(key) ?? []
    if (leftRows.length > 1 || rightRows.length > 1) duplicateKeyGroups += 1
    if (leftRows.length > 0 && rightRows.length > 0) {
      matchedKeyGroups += 1
      matchedRowPairs += leftRows.length * rightRows.length
      if (leftRows.length > 1) matchingLeftMultiplicity = true
      if (rightRows.length > 1) matchingRightMultiplicity = true
      if (leftRows.length > 1 || rightRows.length > 1) rowMultiplicationGroups += 1
      if (leftRows.length > 1 && rightRows.length > 1) manyToManyKeyGroups += 1
    } else if (leftRows.length > 0) {
      unmatchedLeftRows += leftRows.length
    } else if (rightRows.length > 0) {
      unmatchedRightRows += rightRows.length
    }
  }

  const cardinality: JoinCardinality = manyToManyKeyGroups > 0 ? 'many-to-many'
    : matchingLeftMultiplicity && matchingRightMultiplicity ? 'mixed'
      : matchingLeftMultiplicity ? 'many-to-one'
        : matchingRightMultiplicity ? 'one-to-many'
          : 'one-to-one'
  const estimatedOutputRows = options.joinType === 'inner' ? matchedRowPairs
    : options.joinType === 'left' ? matchedRowPairs + unmatchedLeftRows
      : options.joinType === 'right' ? matchedRowPairs + unmatchedRightRows
        : matchedRowPairs + unmatchedLeftRows + unmatchedRightRows
  const outputColumns = left.columns.length + right.columns.length
  const estimatedOutputCells = estimatedOutputRows * outputColumns
  const withinRowLimit = estimatedOutputRows <= MAX_RECORD_COUNT
  const withinColumnLimit = outputColumns <= MAX_JOIN_COLUMNS
  const withinCellLimit = estimatedOutputCells <= MAX_JOIN_CELLS
  const warnings: string[] = []
  if (rowMultiplicationGroups > 0) {
    warnings.push(`${rowMultiplicationGroups.toLocaleString('en-US')} matching key group(s) will multiply rows because at least one side contains duplicate keys.`)
  }
  if (unmatchedLeftRows > 0 || unmatchedRightRows > 0) {
    warnings.push(`Unmatched rows: ${unmatchedLeftRows.toLocaleString('en-US')} left and ${unmatchedRightRows.toLocaleString('en-US')} right; the selected join type determines which are retained.`)
  }
  if (leftIndex.missingRows.length > 0 || rightIndex.missingRows.length > 0) {
    warnings.push(`Rows with blank key components never match: ${leftIndex.missingRows.length.toLocaleString('en-US')} left and ${rightIndex.missingRows.length.toLocaleString('en-US')} right.`)
  }
  if (!withinRowLimit || !withinColumnLimit || !withinCellLimit) {
    warnings.push('The estimated output exceeds the configured resource limit; the join cannot be built until the inputs or selected columns are reduced.')
  }
  return {
    ok: true,
    leftIndex,
    rightIndex,
    preview: {
      joinType: options.joinType,
      cardinality,
      leftRows: left.rows.length,
      rightRows: right.rows.length,
      matchedKeyGroups,
      matchedRowPairs,
      unmatchedLeftRows,
      unmatchedRightRows,
      missingLeftKeyRows: leftIndex.missingRows.length,
      missingRightKeyRows: rightIndex.missingRows.length,
      duplicateKeyGroups,
      manyToManyKeyGroups,
      rowMultiplicationGroups,
      outputColumns,
      estimatedOutputRows,
      estimatedOutputCells,
      withinRowLimit,
      withinColumnLimit,
      withinCellLimit,
      warnings,
    },
  }
}

export function analyzeJoin(left: Dataset, right: Dataset, options: JoinOptions): JoinAnalysisResult {
  const result = analyzeInternal(left, right, options)
  return result.ok ? { ok: true, preview: result.preview } : result
}

function buildOutputColumns(left: Dataset, right: Dataset, options: JoinOptions): Column[] {
  const rightNames = new Set(right.columns.filter((column) => !column.synthetic && column.name !== '').map((column) => column.name))
  const leftNames = new Set(left.columns.filter((column) => !column.synthetic && column.name !== '').map((column) => column.name))
  const occurrences = new Map<string, number>()
  const columns: Column[] = []
  const addColumn = (column: Column, side: 'left' | 'right') => {
    const hasConflict = !column.synthetic && column.name !== '' &&
      (side === 'left' ? rightNames.has(column.name) : leftNames.has(column.name))
    const suffix = side === 'left' ? options.leftSuffix ?? '_left' : options.rightSuffix ?? '_right'
    const id = side + ':' + column.id
    const override = options.columnNameOverrides?.[id]
    const name = override === undefined ? (hasConflict ? column.name + suffix : column.name) : override.trim()
    const occurrence = (occurrences.get(name) ?? 0) + 1
    occurrences.set(name, occurrence)
    columns.push({
      id,
      name,
      occurrence,
      rawHeader: override !== undefined || hasConflict ? name : column.rawHeader,
      synthetic: override === undefined ? column.synthetic : false,
    })
  }
  left.columns.forEach((column) => addColumn(column, 'left'))
  right.columns.forEach((column) => addColumn(column, 'right'))
  return columns
}

export function joinDatasets(left: Dataset, right: Dataset, options: JoinOptions): JoinResult {
  const analysis = analyzeInternal(left, right, options)
  if (!analysis.ok) return analysis
  if (analysis.preview.estimatedOutputRows > MAX_RECORD_COUNT) return {
    ok: false,
    errors: [{
      code: 'too-many-rows',
      message: `The ${options.joinType} join would produce ${analysis.preview.estimatedOutputRows.toLocaleString('en-US')} rows, above the ${MAX_RECORD_COUNT.toLocaleString('en-US')}-row limit.`,
    }],
  }
  if (analysis.preview.outputColumns > MAX_JOIN_COLUMNS) return {
    ok: false,
    errors: [{
      code: 'too-many-columns',
      message: `The joined schema would have more than ${MAX_JOIN_COLUMNS.toLocaleString('en-US')} columns.`,
    }],
  }
  if (analysis.preview.estimatedOutputCells > MAX_JOIN_CELLS) return {
    ok: false,
    errors: [{
      code: 'too-many-cells',
      message: `The join would process more than ${MAX_JOIN_CELLS.toLocaleString('en-US')} cells. Reduce the selected inputs or columns and try again.`,
    }],
  }

  const columns = buildOutputColumns(left, right, options)
  const rows: Cell[][] = []
  const rowSources: JoinRowSource[] = []
  const appendPair = (leftRow: number | null, rightRow: number | null) => {
    const output: Cell[] = []
    if (leftRow === null) output.push(...left.columns.map(() => ''))
    else output.push(...(left.rows[leftRow] ?? []))
    if (rightRow === null) output.push(...right.columns.map(() => ''))
    else output.push(...(right.rows[rightRow] ?? []))
    rows.push(output)
    rowSources.push({
      leftRowSource: leftRow === null ? null : leftRow + 1,
      rightRowSource: rightRow === null ? null : rightRow + 1,
    })
  }

  const leftKeyIndexes = options.keyMappings.map((mapping) => left.columns.findIndex((column) => column.id === mapping.leftColumnId))
  const rightKeyIndexes = options.keyMappings.map((mapping) => right.columns.findIndex((column) => column.id === mapping.rightColumnId))
  const mode = options.keyNormalization ?? 'exact'
  if (options.joinType === 'right') {
    for (let rightRow = 0; rightRow < right.rows.length; rightRow += 1) {
      const rightKey = encodeKey(rightKeyIndexes.map((index) => right.rows[rightRow]?.[index] ?? ''), mode)
      const leftRows = rightKey === null ? undefined : analysis.leftIndex.byKey.get(rightKey)
      if (leftRows === undefined || leftRows.length === 0) appendPair(null, rightRow)
      else for (const leftRow of leftRows) appendPair(leftRow, rightRow)
    }
  } else {
    for (let leftRow = 0; leftRow < left.rows.length; leftRow += 1) {
      const leftKey = encodeKey(leftKeyIndexes.map((index) => left.rows[leftRow]?.[index] ?? ''), mode)
      const rightRows = leftKey === null ? undefined : analysis.rightIndex.byKey.get(leftKey)
      if (rightRows === undefined || rightRows.length === 0) {
        if (options.joinType === 'left' || options.joinType === 'full') appendPair(leftRow, null)
      } else {
        for (const rightRow of rightRows) appendPair(leftRow, rightRow)
      }
    }
    if (options.joinType === 'full') {
      const leftKeys = analysis.leftIndex.byKey
      for (let rightRow = 0; rightRow < right.rows.length; rightRow += 1) {
        const rightKey = encodeKey(rightKeyIndexes.map((index) => right.rows[rightRow]?.[index] ?? ''), mode)
        if (rightKey === null || !leftKeys.has(rightKey)) appendPair(null, rightRow)
      }
    }
  }

  return {
    ok: true,
    dataset: { columns, rows },
    rowSources,
    preview: analysis.preview,
  }
}
