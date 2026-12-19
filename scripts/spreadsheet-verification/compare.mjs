// Compares an application's observed grid with the authored expectations in cases.mjs.
// Observed cells use one common shape from both analyzers:
// { classification: 'formula'|'number'|'string'|'empty', valueType, value, formula, text }
import { expectedFileGrid } from './cases.mjs'

const EMPTY_CELL = Object.freeze({
  classification: 'empty',
  valueType: '',
  value: '',
  formula: '',
  text: '',
})

function cellAt(grid, row, column) {
  const cells = grid?.rows?.[row]
  const cell = cells?.[column]
  return cell ?? EMPTY_CELL
}

function expectedKind(observed) {
  return observed.valueType === '' ? observed.classification : observed.valueType
}

/**
 * Returns every difference between the authored file values and what the application made of
 * them, plus how the apostrophe mitigation was displayed for each flagged value.
 */
export function compareGrid(testCase, observed) {
  const rawRows = [testCase.headers, ...testCase.rows]
  const fileGrid = expectedFileGrid(testCase)
  const fileRows = [fileGrid.headers, ...fileGrid.rows]
  const differences = []
  const apostrophe = []

  for (let row = 0; row < rawRows.length; row += 1) {
    for (let column = 0; column < rawRows[row].length; column += 1) {
      const expectedRaw = rawRows[row][column]
      const expectedFile = fileRows[row][column]
      const cell = cellAt(observed, row, column)
      const base = { row: row + 1, column: column + 1, expectedRaw, expectedFile }

      if (cell.classification === 'formula') {
        differences.push({
          ...base,
          kind: 'became-formula',
          observedText: cell.text,
          observedFormula: cell.formula,
        })
        continue
      }
      if (cell.classification === 'empty') {
        if (expectedFile !== '') {
          differences.push({ ...base, kind: 'empty-cell', observedText: cell.text })
        }
        continue
      }
      if (cell.classification === 'string') {
        const accepted = expectedFile === expectedRaw ? [expectedFile] : [expectedFile, expectedRaw]
        if (!accepted.includes(cell.text)) {
          differences.push({ ...base, kind: 'text-differs', observedText: cell.text })
        } else if (testCase.options.mitigateFormulaLike && expectedFile !== expectedRaw) {
          apostrophe.push({
            row: row + 1,
            column: column + 1,
            value: expectedRaw,
            display: cell.text.startsWith("'") ? 'visible' : 'hidden',
            observedText: cell.text,
          })
        }
        continue
      }
      differences.push({
        ...base,
        kind: `became-${expectedKind(cell)}`,
        observedText: cell.text,
        observedValue: cell.value,
        observedValueType: cell.valueType,
        observedNumberFormat: cell.numberFormat ?? '',
      })
    }
  }

  const expectedRowCount = rawRows.length
  const expectedColumnCount = testCase.headers.length
  for (let row = 0; row < (observed?.rows?.length ?? 0); row += 1) {
    for (let column = 0; column < (observed.rows[row]?.length ?? 0); column += 1) {
      if (row < expectedRowCount && column < expectedColumnCount) continue
      const cell = cellAt(observed, row, column)
      if (cell.classification !== 'empty') {
        differences.push({
          kind: 'unexpected-cell',
          row: row + 1,
          column: column + 1,
          observedText: cell.text,
          observedValue: cell.value,
          observedFormula: cell.formula,
        })
      }
    }
  }

  return { differences, apostrophe }
}
