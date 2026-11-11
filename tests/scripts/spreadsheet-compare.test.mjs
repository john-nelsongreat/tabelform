// P13b: the comparison between authored expectations and an application's observed grid.
// These tests use in-memory observed grids; no spreadsheet application is started.
import { describe, expect, it } from 'vitest'
import { CASES, expectedFileGrid } from '../../scripts/spreadsheet-verification/cases.mjs'
import { compareGrid } from '../../scripts/spreadsheet-verification/compare.mjs'

function byId(id) {
  const found = CASES.find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`unknown case ${id}`)
  return found
}

function observedStringGrid(testCase, text = (value) => value) {
  const file = expectedFileGrid(testCase)
  return {
    rows: [file.headers, ...file.rows].map((row) =>
      row.map((value) => ({
        classification: value === '' ? 'empty' : 'string',
        valueType: 'String',
        value,
        formula: '',
        text: text(value),
      })),
    ),
  }
}

describe('compareGrid', () => {
  it('reports nothing when the application kept every authored value as text', () => {
    const testCase = byId('A-encoding-bom-on')
    const result = compareGrid(testCase, observedStringGrid(testCase))
    expect(result.differences).toEqual([])
    expect(result.apostrophe).toEqual([])
  })

  it('reports a numeric rewrite with the observed type, value and number format', () => {
    const testCase = byId('C-numbers-default')
    const grid = observedStringGrid(testCase)
    grid.rows[1][0] = {
      classification: 'number',
      valueType: 'Double',
      value: '12',
      formula: '',
      text: '12',
      numberFormat: 'General',
    }
    const result = compareGrid(testCase, grid)
    expect(result.differences).toEqual([
      {
        row: 2,
        column: 1,
        expectedRaw: '0012',
        expectedFile: '0012',
        kind: 'became-Double',
        observedText: '12',
        observedValue: '12',
        observedValueType: 'Double',
        observedNumberFormat: 'General',
      },
    ])
  })

  it('reports an evaluated formula with the stored formula text', () => {
    const testCase = byId('D-formulas-off')
    const grid = observedStringGrid(testCase)
    grid.rows[1][1] = {
      classification: 'formula',
      valueType: 'Double',
      value: '2',
      formula: '=1+1',
      text: '2',
    }
    const result = compareGrid(testCase, grid)
    expect(result.differences).toContainEqual({
      row: 2,
      column: 2,
      expectedRaw: '=1+1',
      expectedFile: '=1+1',
      kind: 'became-formula',
      observedText: '2',
      observedFormula: '=1+1',
    })
  })

  it('reports a non-empty expected cell that the application left empty', () => {
    const testCase = byId('B-structure-crlf')
    const grid = observedStringGrid(testCase)
    grid.rows[1][1] = { classification: 'empty', valueType: '', value: '', formula: '', text: '' }
    const result = compareGrid(testCase, grid)
    expect(result.differences).toContainEqual({
      row: 2,
      column: 2,
      expectedRaw: 'alpha, beta',
      expectedFile: 'alpha, beta',
      kind: 'empty-cell',
      observedText: '',
    })
  })

  it('reports changed text such as a mis-decoded label', () => {
    const testCase = byId('A-encoding-bom-off')
    const grid = observedStringGrid(testCase, (value) => (value === 'José García' ? 'JosÃ© GarcÃ­a' : value))
    const result = compareGrid(testCase, grid)
    expect(result.differences).toEqual([
      {
        row: 2,
        column: 2,
        expectedRaw: 'José García',
        expectedFile: 'José García',
        kind: 'text-differs',
        observedText: 'JosÃ© GarcÃ­a',
      },
    ])
  })

  it('records whether the apostrophe mitigation was visible, and accepts the raw value', () => {
    const testCase = byId('D-formulas-on')
    const file = expectedFileGrid(testCase)
    const grid = {
      rows: [file.headers, ...file.rows].map((row) =>
        row.map((value) => ({
          classification: 'string',
          valueType: 'String',
          value,
          formula: '',
          text: value,
        })),
      ),
    }
    const result = compareGrid(testCase, grid)
    expect(result.differences).toEqual([])
    expect(result.apostrophe).toHaveLength(7)
    expect(result.apostrophe[0]).toEqual({
      row: 2,
      column: 2,
      value: '=1+1',
      display: 'visible',
      observedText: "'=1+1",
    })

    // An application that strips the apostrophe shows the value unchanged; the comparison
    // accepts the raw value but records the mitigation as hidden.
    grid.rows[1][1] = {
      classification: 'string',
      valueType: 'String',
      value: '=1+1',
      formula: '',
      text: '=1+1',
    }
    const stripped = compareGrid(testCase, grid)
    expect(stripped.differences).toEqual([])
    expect(stripped.apostrophe[0].display).toBe('hidden')
  })

  it('reports cells outside the authored rectangle', () => {
    const testCase = byId('A-encoding-bom-on')
    const grid = observedStringGrid(testCase)
    grid.rows.push([
      {
        classification: 'string',
        valueType: 'String',
        value: 'extra',
        formula: '',
        text: 'extra',
      },
    ])
    const result = compareGrid(testCase, grid)
    expect(result.differences).toEqual([
      {
        kind: 'unexpected-cell',
        row: 6,
        column: 1,
        observedText: 'extra',
        observedValue: 'extra',
        observedFormula: '',
      },
    ])
  })
})
