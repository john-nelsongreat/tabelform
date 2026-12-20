import type { StepNote } from '../../core/operations/types'
import type { Operation } from '../../core/schemas/operations'
import type { ImportWarning } from '../../core/types'

export const OPERATION_DESCRIPTIONS = {
  trim: 'Removes spaces, tabs and other whitespace from the start and end of the chosen cells. Zero-width spaces are not removed.',
  removeEmptyRows:
    'Removes rows where every cell is empty after trimming. This operation does not change any cell values.',
  removeDuplicates:
    'Removes rows whose chosen key columns match another row. You choose whether the first or the last row survives. Case and surrounding spaces can be ignored for the comparison, but cells are never changed.',
  handleMissingValues:
    'Removes rows with empty cells in the chosen columns, or fills every empty cell in them with one value. A cell is missing only when it is exactly empty.',
} as const

export type OperationChoice = keyof typeof OPERATION_DESCRIPTIONS
export type TrimScopeChoice = 'all' | 'columns'
export type DuplicateKeysChoice = 'all' | 'columns'
export type KeepChoice = 'first' | 'last'
export type MissingActionChoice = 'dropRows' | 'fill'
export type MissingMatchChoice = 'any' | 'all'

export function plural(count: number, word: string): string {
  return `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`
}

export function describeOperation(operation: Operation): string {
  if (operation.type === 'addCalculatedColumn') return 'Add calculated column ' + operation.name
  if (operation.type === 'filterRows') return `Filter rows (${operation.match ?? 'all'} conditions): ${operation.conditions.map((item) => item.column.name + ' ' + item.condition.kind.replaceAll('-', ' ')).join('; ')}`
  if (operation.type === 'sortRows') return `Sort rows by ${operation.keys.map((key) => key.column.name + ' ' + key.direction).join(', ')}`
  if (operation.type === 'conditionalTransform') return `Conditional transform of ${operation.column.name} (${operation.condition.kind.replaceAll('-', ' ')})`
  if (operation.type === 'removeEmptyRows') return 'Remove empty rows'

  if (operation.type === 'removeDuplicates') {
    const scope =
      operation.keys.kind === 'all'
        ? 'all columns'
        : `${plural(operation.keys.columns.length, 'selected column')}`
    const options = [operation.keep === 'last' ? 'keep last' : 'keep first']
    if (!operation.caseSensitive) options.push('ignore case')
    if (operation.compareAfterTrim) options.push('ignore surrounding spaces')
    return `Remove duplicates (${scope}; ${options.join(', ')})`
  }

  if (operation.type === 'handleMissingValues') {
    const count = plural(operation.action.columns.length, 'column')
    if (operation.action.kind === 'fill') return `Fill missing values (${count})`
    return `Remove rows with missing values (${count}; ${operation.action.match} missing)`
  }

  if (operation.scope.kind === 'all') return 'Trim whitespace (all columns)'
  return `Trim whitespace (${plural(operation.scope.columns.length, 'selected column')})`
}

export function describeNote(note: StepNote): string {
  return `Whitespace-only cells in the selected columns: ${note.count}. They are not treated as missing.`
}

export function formatColumns(
  ids: readonly string[],
  displayById: ReadonlyMap<string, string>,
): string {
  if (ids.length === 0) return 'none'
  return ids.map((id) => displayById.get(id) ?? id).join(', ')
}

export function warningIndexes(warning: ImportWarning): string | null {
  const indexes = warning.recordIndexes ?? []
  if (indexes.length === 0) return null
  const shown = indexes.slice(0, 10).join(', ')
  const hidden = (warning.recordCount ?? indexes.length) - Math.min(indexes.length, 10)
  return hidden > 0
    ? `Imported file records: ${shown}, and ${hidden} more`
    : `Imported file records: ${shown}`
}
