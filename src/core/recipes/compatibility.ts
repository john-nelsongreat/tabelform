import type { ColumnRef, Operation } from '../schemas/operations.ts'
import { extractExpressionColumnReferences } from '../shared/expression.ts'
import type { Recipe } from '../schemas/recipe.ts'
import type { Column, Dataset, ImportResult, ImportWarning } from '../types.ts'

export interface MissingColumnBlocking {
  code: 'missing-column'
  column: ColumnRef
  stepIndexes: number[]
  message: string
}

export interface DuplicateCalculatedColumnBlocking {
  code: 'duplicate-column-name'
  stepIndex: number
  name: string
  message: string
}

export interface InvalidExpressionBlocking {
  code: 'invalid-expression'
  stepIndex: number
  message: string
}

export interface ImportFailedBlocking {
  code: 'import-failed'
  message: string
}

export type CompatibilityBlocking = MissingColumnBlocking | InvalidExpressionBlocking | DuplicateCalculatedColumnBlocking | ImportFailedBlocking

export interface ColumnAllEmptyWarning {
  code: 'column-all-empty'
  column: ColumnRef
  stepIndexes: number[]
  message: string
}

export interface DuplicateHeaderOccurrencesChangedWarning {
  code: 'duplicate-header-occurrences-changed'
  name: string
  sourceOccurrences: number
  targetOccurrences: number
  message: string
}

export interface AllColumnsScopeColumnCountChangedWarning {
  code: 'all-columns-scope-column-count-changed'
  sourceColumnCount: number
  targetColumnCount: number
  stepIndexes: number[]
  message: string
}

export type CompatibilityWarning =
  | ImportWarning
  | ColumnAllEmptyWarning
  | AllColumnsScopeColumnCountChangedWarning
  | DuplicateHeaderOccurrencesChangedWarning

export interface CompatibilityInfo {
  extraColumns: Column[]
  reordered: boolean
  absentUnreferencedSourceColumns: ColumnRef[]
}

export interface CompatibilityResult {
  status: 'compatible' | 'blocked'
  blocking: CompatibilityBlocking[]
  warnings: CompatibilityWarning[]
  info: CompatibilityInfo
}

interface ReferenceEntry {
  column: ColumnRef
  stepIndexes: number[]
}

function referenceKey(ref: ColumnRef): string {
  return `${ref.name}\u0000${ref.occurrence}`
}

function columnKey(column: Column): string {
  return referenceKey({ name: column.name, occurrence: column.occurrence })
}

function refsForOperation(operation: Operation): readonly ColumnRef[] {
  switch (operation.type) {
    case 'trim':
      return operation.scope.kind === 'columns' ? operation.scope.columns : []
    case 'removeDuplicates':
      return operation.keys.kind === 'columns' ? operation.keys.columns : []
    case 'handleMissingValues':
      return operation.action.columns
    case 'filterRows':
      return operation.conditions.map((item) => item.column)
    case 'conditionalTransform':
      return [operation.column]
    case 'addCalculatedColumn':
      return []
    case 'sortRows':
      return operation.keys.map((key) => key.column)
    case 'removeEmptyRows':
      return []
  }
}

function usesAllColumns(operation: Operation): boolean {
  if (operation.type === 'trim') return operation.scope.kind === 'all'
  if (operation.type === 'removeDuplicates') return operation.keys.kind === 'all'
  return false
}

function collectReferences(
  operations: readonly Operation[],
): Map<string, ReferenceEntry> {
  const references = new Map<string, ReferenceEntry>()
  const derivedColumns = new Set<string>()

  for (const [stepIndex, operation] of operations.entries()) {
    const refs = operation.type === 'addCalculatedColumn'
      ? (() => {
          const parsed = extractExpressionColumnReferences(operation.expression)
          return parsed.ok ? parsed.references : []
        })()
      : refsForOperation(operation)
    for (const ref of refs) {
      const key = referenceKey(ref)
      if (derivedColumns.has(key)) continue
      const existing = references.get(key)
      if (existing === undefined) {
        references.set(key, {
          column: { name: ref.name, occurrence: ref.occurrence },
          stepIndexes: [stepIndex],
        })
      } else if (!existing.stepIndexes.includes(stepIndex)) {
        existing.stepIndexes.push(stepIndex)
      }
    }
    if (operation.type === 'addCalculatedColumn') {
      derivedColumns.add(referenceKey({ name: operation.name, occurrence: 1 }))
    }
  }

  return references
}
function stepList(stepIndexes: readonly number[]): string {
  return stepIndexes.length === 1
    ? `step ${(stepIndexes[0] ?? 0) + 1}`
    : `steps ${stepIndexes.map((index) => index + 1).join(', ')}`
}

function compareReferences(left: ReferenceEntry, right: ReferenceEntry): number {
  const leftStep = left.stepIndexes[0] ?? 0
  const rightStep = right.stepIndexes[0] ?? 0
  if (leftStep !== rightStep) return leftStep - rightStep
  if (left.column.name !== right.column.name) {
    return left.column.name < right.column.name ? -1 : 1
  }
  return left.column.occurrence - right.column.occurrence
}

function findColumnIndex(dataset: Dataset, ref: ColumnRef): number {
  return dataset.columns.findIndex(
    (column) => column.name === ref.name && column.occurrence === ref.occurrence,
  )
}

function emptyInfo(): CompatibilityInfo {
  return {
    extraColumns: [],
    reordered: false,
    absentUnreferencedSourceColumns: [],
  }
}

export function checkCompatibility(
  recipe: Recipe,
  targetDataset: Dataset,
  importWarnings: readonly ImportWarning[],
): CompatibilityResult {
  const references = collectReferences(recipe.operations)
  const targetKeys = new Set(targetDataset.columns.map(columnKey))

  const missingColumns: MissingColumnBlocking[] = []
  for (const entry of references.values()) {
    if (targetKeys.has(referenceKey(entry.column))) continue
    missingColumns.push({
      code: 'missing-column',
      column: { ...entry.column },
      stepIndexes: [...entry.stepIndexes],
      message:
        `Column "${entry.column.name}" (occurrence ${entry.column.occurrence}) is missing ` +
        `from the new file (used in ${stepList(entry.stepIndexes)}).`,
    })
  }
  missingColumns.sort((left, right) => compareReferences(left, right))
  const invalidExpressions: InvalidExpressionBlocking[] = []
  const duplicateCalculatedColumns: DuplicateCalculatedColumnBlocking[] = []
  const knownColumnNames = new Set(targetDataset.columns.map((column) => column.name.toLocaleLowerCase('en-US')))
  for (const [stepIndex, operation] of recipe.operations.entries()) {
    if (operation.type !== 'addCalculatedColumn') continue
    const normalizedName = operation.name.toLocaleLowerCase('en-US')
    if (knownColumnNames.has(normalizedName)) {
      duplicateCalculatedColumns.push({
        code: 'duplicate-column-name',
        stepIndex,
        name: operation.name,
        message: 'Step ' + (stepIndex + 1) + ': calculated column "' + operation.name + '" conflicts with an existing or earlier calculated column.',
      })
    } else {
      knownColumnNames.add(normalizedName)
    }
    const parsed = extractExpressionColumnReferences(operation.expression)
    if (!parsed.ok) {
      const error = parsed.errors[0]
      invalidExpressions.push({
        code: 'invalid-expression',
        stepIndex,
        message: 'Step ' + (stepIndex + 1) + ': ' + (error?.message ?? 'The calculated expression is invalid.') + ' (character ' + ((error?.position ?? 0) + 1) + ').',
      })
    }
  }
  const blocking: CompatibilityBlocking[] = [...missingColumns, ...invalidExpressions, ...duplicateCalculatedColumns]

  const emptyColumnWarnings: ColumnAllEmptyWarning[] = []
  if (targetDataset.rows.length > 0) {
    for (const entry of references.values()) {
      const columnIndex = findColumnIndex(targetDataset, entry.column)
      if (columnIndex === -1) continue
      const allEmpty = targetDataset.rows.every(
        (row) => (row[columnIndex] ?? '') === '',
      )
      if (!allEmpty) continue
      emptyColumnWarnings.push({
        code: 'column-all-empty',
        column: { ...entry.column },
        stepIndexes: [...entry.stepIndexes],
        message:
          `Column "${entry.column.name}" (occurrence ${entry.column.occurrence}) is entirely ` +
          `empty in the new file (used in ${stepList(entry.stepIndexes)}).`,
      })
    }
    emptyColumnWarnings.sort((left, right) => compareReferences(left, right))
  }

  const allColumnsStepIndexes: number[] = []
  for (const [stepIndex, operation] of recipe.operations.entries()) {
    if (usesAllColumns(operation)) allColumnsStepIndexes.push(stepIndex)
  }

  const allColumnsWarnings: AllColumnsScopeColumnCountChangedWarning[] = []
  if (allColumnsStepIndexes.length > 0 && recipe.sourceColumns.length > 0) {
    const targetColumnCount = targetDataset.columns.filter(
      (column) => column.name !== '',
    ).length
    if (targetColumnCount !== recipe.sourceColumns.length) {
      allColumnsWarnings.push({
        code: 'all-columns-scope-column-count-changed',
        sourceColumnCount: recipe.sourceColumns.length,
        targetColumnCount,
        stepIndexes: allColumnsStepIndexes,
        message:
          `This recipe applies a step to all columns and was saved with ` +
          `${recipe.sourceColumns.length} named columns; the new file has ${targetColumnCount}.`,
      })
    }
  }

  const sourceCounts = new Map<string, number>()
  for (const ref of recipe.sourceColumns) {
    sourceCounts.set(ref.name, (sourceCounts.get(ref.name) ?? 0) + 1)
  }
  const referencedNames = [...new Set([...references.values()].map((entry) => entry.column.name))]
  referencedNames.sort()

  const occurrenceWarnings: DuplicateHeaderOccurrencesChangedWarning[] = []
  for (const name of referencedNames) {
    const sourceOccurrences = sourceCounts.get(name)
    if (sourceOccurrences === undefined) continue
    const targetOccurrences = targetDataset.columns.filter((column) => column.name === name).length
    if (sourceOccurrences === targetOccurrences) continue
    if (sourceOccurrences <= 1 && targetOccurrences <= 1) continue
    const noun = sourceOccurrences === 1 ? 'occurrence' : 'occurrences'
    occurrenceWarnings.push({
      code: 'duplicate-header-occurrences-changed',
      name,
      sourceOccurrences,
      targetOccurrences,
      message:
        `Column "${name}" had ${sourceOccurrences} ${noun} when this recipe was saved; ` +
        `the new file has ${targetOccurrences}.`,
    })
  }

  const sourceRefs: ColumnRef[] = []
  const sourceKeys = new Set<string>()
  for (const ref of recipe.sourceColumns) {
    const key = referenceKey(ref)
    if (sourceKeys.has(key)) continue
    sourceKeys.add(key)
    sourceRefs.push({ name: ref.name, occurrence: ref.occurrence })
  }

  const referencedKeys = new Set(references.keys())
  const extraColumns = targetDataset.columns.filter(
    (column) => !sourceKeys.has(columnKey(column)),
  )
  const absentUnreferencedSourceColumns = sourceRefs.filter((ref) => {
    const key = referenceKey(ref)
    return !targetKeys.has(key) && !referencedKeys.has(key)
  })

  const sharedSourceKeys = sourceRefs
    .map(referenceKey)
    .filter((key) => targetKeys.has(key))
  const sharedTargetKeys = targetDataset.columns
    .map(columnKey)
    .filter((key) => sourceKeys.has(key))
  const reordered =
    sharedSourceKeys.length >= 2 &&
    sharedSourceKeys.some((key, index) => key !== sharedTargetKeys[index])

  return {
    status: blocking.length > 0 ? 'blocked' : 'compatible',
    blocking,
    warnings: [
      ...importWarnings,
      ...emptyColumnWarnings,
      ...allColumnsWarnings,
      ...occurrenceWarnings,
    ],
    info: { extraColumns, reordered, absentUnreferencedSourceColumns },
  }
}

export function preflightImport(
  recipe: Recipe,
  importResult: ImportResult,
): CompatibilityResult {
  if (!importResult.ok) {
    return {
      status: 'blocked',
      blocking: [
        {
          code: 'import-failed',
          message: 'The new file could not be imported, so this recipe cannot be replayed.',
        },
      ],
      warnings: [],
      info: emptyInfo(),
    }
  }

  return checkCompatibility(recipe, importResult.dataset, importResult.warnings)
}
