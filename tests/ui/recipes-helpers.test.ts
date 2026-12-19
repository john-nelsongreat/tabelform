import { describe, expect, it } from 'vitest'

import type { Column } from '../../src/core/types'
import {
  describeImportSettings,
  describeRecordedColumns,
  formatRecipeDate,
  freeRecipeName,
  isDuplicateRecipeName,
  recipeNameError,
  recipeSourceColumns,
  recipeStepSummary,
} from '../../src/ui/recipes/recipe-summary'

function column(name: string, occurrence = 1, synthetic = false): Column {
  return { id: `col-${name}-${occurrence}`, name, occurrence, rawHeader: name, synthetic }
}

describe('recipe source columns', () => {
  it('records every named column with its occurrence', () => {
    expect(recipeSourceColumns([column('id'), column('name'), column('name', 2)])).toEqual([
      { name: 'id', occurrence: 1 },
      { name: 'name', occurrence: 1 },
      { name: 'name', occurrence: 2 },
    ])
  })

  it('leaves out unnamed and added columns because recipes cannot reference them', () => {
    expect(recipeSourceColumns([column('id'), column(''), column('', 1, true)])).toEqual([
      { name: 'id', occurrence: 1 },
    ])
  })

  it('records no columns when more than 500 are named', () => {
    const columns = Array.from({ length: 501 }, (_, index) => column(`column-${index}`))
    expect(recipeSourceColumns(columns)).toEqual([])
  })

  it('still records exactly 500 named columns', () => {
    const columns = Array.from({ length: 500 }, (_, index) => column(`column-${index}`))
    expect(recipeSourceColumns(columns)).toHaveLength(500)
  })
})

describe('recipe name suggestions', () => {
  it('keeps the preferred name when it is free', () => {
    expect(freeRecipeName('Cleaning recipe', [])).toBe('Cleaning recipe')
  })

  it('adds the next number when the name is taken in any letter case', () => {
    expect(freeRecipeName('Cleaning recipe', ['cleaning RECIPE'])).toBe('Cleaning recipe (2)')
    expect(freeRecipeName('Cleaning recipe', ['Cleaning recipe', 'Cleaning recipe (2)'])).toBe(
      'Cleaning recipe (3)',
    )
  })

  it('continues numbering from a typed numbered name', () => {
    expect(freeRecipeName('Cleanup (2)', ['Cleanup', 'Cleanup (2)'])).toBe('Cleanup (3)')
  })

  it('falls back to the default name for a blank preference', () => {
    expect(freeRecipeName('   ', [])).toBe('Cleaning recipe')
  })
})

describe('recipe name validation', () => {
  it('requires a name that is not empty after trimming', () => {
    expect(recipeNameError('   ')).toBe('Enter a recipe name.')
    expect(recipeNameError('')).toBe('Enter a recipe name.')
  })

  it('rejects a name longer than 80 characters after trimming', () => {
    expect(recipeNameError(` ${'x'.repeat(80)} `)).toBeNull()
    expect(recipeNameError('x'.repeat(81))).toBe(
      'Use 80 characters or fewer for the recipe name.',
    )
  })

  it('accepts a normal name and detects duplicates ignoring case', () => {
    expect(recipeNameError('My recipe')).toBeNull()
    expect(isDuplicateRecipeName('my RECIPE', ['My recipe'])).toBe(true)
    expect(isDuplicateRecipeName('Other recipe', ['My recipe'])).toBe(false)
  })
})

describe('recipe descriptions', () => {
  it('describes the saved import settings as the user chose them', () => {
    expect(
      describeImportSettings({ delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 }),
    ).toBe('Delimiter: auto-detect · Encoding: UTF-8 · Header: record 1')
    expect(
      describeImportSettings({ delimiter: ';', encoding: 'windows-1252', headerRecordIndex: 3 }),
    ).toBe('Delimiter: semicolon · Encoding: Windows-1252 · Header: record 3')
    expect(
      describeImportSettings({ delimiter: '\t', encoding: 'iso-8859-1', headerRecordIndex: 2 }),
    ).toBe('Delimiter: tab · Encoding: ISO-8859-1 · Header: record 2')
  })

  it('summarises the ordered steps with the shared plain-language descriptions', () => {
    expect(
      recipeStepSummary([
        { type: 'trim', scope: { kind: 'all' } },
        { type: 'removeEmptyRows' },
      ]),
    ).toBe('Trim whitespace (all columns) → Remove empty rows')
  })

  it('describes recorded columns with their occurrence', () => {
    expect(describeRecordedColumns([])).toBe('No column names were recorded.')
    expect(
      describeRecordedColumns([
        { name: 'id', occurrence: 1 },
        { name: 'name', occurrence: 2 },
      ]),
    ).toBe('id, name (2)')
  })

  it('shows only the calendar date of a timestamp', () => {
    expect(formatRecipeDate('2026-11-01T23:59:59.000Z')).toBe('2026-11-01')
  })
})
