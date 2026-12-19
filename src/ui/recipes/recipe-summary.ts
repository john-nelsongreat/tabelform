import type {
  RecipeImportSettings,
  RecipeSourceColumn,
} from '../../core/schemas/recipe'
import type { Operation } from '../../core/schemas/operations'
import type { Column, Encoding } from '../../core/types'
import { describeOperation, plural } from '../clean/descriptions'

export const DELIMITER_LABELS: Record<RecipeImportSettings['delimiter'], string> = {
  auto: 'auto-detect',
  ',': 'comma',
  ';': 'semicolon',
  '\t': 'tab',
  '|': 'pipe',
}

export const ENCODING_LABELS: Record<Encoding, string> = {
  'utf-8': 'UTF-8',
  'windows-1252': 'Windows-1252',
  'iso-8859-1': 'ISO-8859-1',
}

/** The recipe schema caps sourceColumns at 500; a wider file records none instead of a partial list. */
const MAX_RECORDED_COLUMNS = 500

const TRAILING_SUFFIX = /^(.*) \((\d+)\)$/

export function describeImportSettings(settings: RecipeImportSettings): string {
  return `Delimiter: ${DELIMITER_LABELS[settings.delimiter]} · Encoding: ${
    ENCODING_LABELS[settings.encoding]
  } · Header: record ${settings.headerRecordIndex}`
}

export function recipeStepSummary(operations: readonly Operation[]): string {
  if (operations.length === 0) return 'No steps.'
  return operations.map(describeOperation).join(' → ')
}

export function recipeSourceColumns(columns: readonly Column[]): RecipeSourceColumn[] {
  const named = columns
    .filter((column) => column.name !== '')
    .map((column) => ({ name: column.name, occurrence: column.occurrence }))
  return named.length > MAX_RECORDED_COLUMNS ? [] : named
}

export function describeRecordedColumns(columns: readonly RecipeSourceColumn[]): string {
  if (columns.length === 0) return 'No column names were recorded.'
  return columns
    .map((column) => (column.occurrence > 1 ? `${column.name} (${column.occurrence})` : column.name))
    .join(', ')
}

export function recipeNameError(name: string): string | null {
  const trimmed = name.trim()
  if (trimmed === '') return 'Enter a recipe name.'
  if (trimmed.length > 80) return 'Use 80 characters or fewer for the recipe name.'
  return null
}

export function isDuplicateRecipeName(
  name: string,
  existingNames: readonly string[],
): boolean {
  const trimmed = name.trim().toLowerCase()
  return existingNames.some((existing) => existing.toLowerCase() === trimmed)
}

export function freeRecipeName(preferred: string, existingNames: readonly string[]): string {
  const trimmed = preferred.trim()
  const base = trimmed === '' ? 'Cleaning recipe' : trimmed
  const taken = new Set(existingNames.map((name) => name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base

  const stem = TRAILING_SUFFIX.exec(base)?.[1] ?? base
  let next = 2
  while (taken.has(`${stem} (${next})`.toLowerCase())) next += 1
  return `${stem} (${next})`
}

export function formatRecipeDate(isoTimestamp: string): string {
  return isoTimestamp.slice(0, 10)
}

export function describeSourceColumnCount(columns: readonly RecipeSourceColumn[]): string {
  return columns.length === 0
    ? 'No column names will be recorded.'
    : `${plural(columns.length, 'column name')} will be recorded.`
}
