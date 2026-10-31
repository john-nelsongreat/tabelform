// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applyOperations } from '../../../src/core/operations/applyOperations'
import type { Operation } from '../../../src/core/schemas/operations'
import {
  column,
  freezeDataset,
  importFixtureDataset,
  makeDataset,
  reportAt,
  successfulResult,
} from './helpers'

function refs(...names: string[]) {
  return names.map((name) => ({ name, occurrence: 1 }))
}

function dropRows(match: 'any' | 'all', ...names: string[]): Operation {
  return { type: 'handleMissingValues', action: { kind: 'dropRows', columns: refs(...names), match } }
}

function fill(...args: [value: string, ...names: string[]]): Operation {
  const [value, ...names] = args
  return { type: 'handleMissingValues', action: { kind: 'fill', columns: refs(...names), value } }
}

describe('handleMissingValues dropRows', () => {
  it('removes rows whose selected column is exactly empty and reports the scope', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))
    const snapshot = structuredClone(imported)

    const result = successfulResult(applyOperations(imported, [dropRows('any', 'email')]))

    expect(result.dataset.rows).toEqual([
      ['001', '', ' Ada ', ''],
      ['003', 'Grace', 'grace@example.com', '   '],
      ['006', 'Ada', 'ada@example.com', 'note'],
      ['008', 'Ada', ' ', 'note'],
      ['010', '', 'ada@example.com', ''],
    ])
    expect(result.rowSources).toEqual([1, 3, 6, 8, 10])
    expect(reportAt(result, 0)).toEqual({
      type: 'handleMissingValues',
      rowsIn: 10,
      rowsOut: 5,
      rowsRemoved: 5,
      valuesChanged: 0,
      columnsAffected: ['col3'],
      examples: {
        changedValues: [],
        removedRows: [
          { rowSource: 2, cells: ['002', 'Ada', '', ''] },
          { rowSource: 4, cells: ['004', ' ', '', ''] },
          { rowSource: 5, cells: ['005', '', '', ''] },
          { rowSource: 7, cells: ['007', 'Ada', '', 'note'] },
          { rowSource: 9, cells: ['009', 'Ada', '', '   '] },
        ],
      },
      notes: [{ code: 'whitespace-only-cells-not-missing', count: 1 }],
    })
    expect(imported).toEqual(snapshot)
  })

  it('drops a row when any selected column is missing', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [dropRows('any', 'name', 'email')]),
    )

    expect(result.rowSources).toEqual([3, 6, 8])
    expect(reportAt(result, 0)).toMatchObject({
      rowsIn: 10,
      rowsOut: 3,
      rowsRemoved: 7,
      valuesChanged: 0,
      columnsAffected: ['col2', 'col3'],
      notes: [{ code: 'whitespace-only-cells-not-missing', count: 2 }],
    })
    expect(reportAt(result, 0).examples.removedRows.map((row) => row.rowSource)).toEqual([
      1, 2, 4, 5, 7, 9, 10,
    ])
  })

  it('drops a row when all selected columns are missing', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [dropRows('all', 'name', 'email')]),
    )

    expect(result.rowSources).toEqual([1, 2, 3, 4, 6, 7, 8, 9, 10])
    expect(reportAt(result, 0)).toMatchObject({
      rowsIn: 10,
      rowsOut: 9,
      rowsRemoved: 1,
      valuesChanged: 0,
      columnsAffected: ['col2', 'col3'],
      notes: [{ code: 'whitespace-only-cells-not-missing', count: 2 }],
    })
    expect(reportAt(result, 0).examples.removedRows).toEqual([
      { rowSource: 5, cells: ['005', '', '', ''] },
    ])
  })

  it('does not treat whitespace-only cells as missing', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))

    const result = successfulResult(applyOperations(imported, [dropRows('any', 'note')]))

    expect(result.rowSources).toEqual([3, 6, 7, 8, 9])
    expect(reportAt(result, 0)).toMatchObject({
      rowsRemoved: 5,
      columnsAffected: ['col4'],
      notes: [{ code: 'whitespace-only-cells-not-missing', count: 2 }],
    })
    expect(result.dataset.rows[0]).toEqual(['003', 'Grace', 'grace@example.com', '   '])
  })

  it('caps removed-row examples at 20 while counting every removed row', () => {
    const rows = Array.from({ length: 25 }, () => [''])
    rows.push(['keep'])
    const imported = freezeDataset(makeDataset([column('col1', 'value')], rows))

    const result = successfulResult(applyOperations(imported, [dropRows('any', 'value')]))
    const report = reportAt(result, 0)

    expect(report.rowsIn).toBe(26)
    expect(report.rowsOut).toBe(1)
    expect(report.rowsRemoved).toBe(25)
    expect(report.examples.removedRows).toHaveLength(20)
    expect(report.examples.removedRows[0]).toEqual({ rowSource: 1, cells: [''] })
    expect(report.examples.removedRows[19]?.rowSource).toBe(20)
    expect(result.rowSources).toEqual([26])
  })
})

describe('handleMissingValues fill', () => {
  it('fills exactly empty cells in the selected columns and leaves whitespace alone', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))
    const snapshot = structuredClone(imported)

    const result = successfulResult(applyOperations(imported, [fill('unknown', 'email')]))

    expect(result.rowSources).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(result.dataset.rows.map((row) => row[2])).toEqual([
      ' Ada ',
      'unknown',
      'grace@example.com',
      'unknown',
      'unknown',
      'ada@example.com',
      'unknown',
      ' ',
      'unknown',
      'ada@example.com',
    ])
    expect(reportAt(result, 0)).toEqual({
      type: 'handleMissingValues',
      rowsIn: 10,
      rowsOut: 10,
      rowsRemoved: 0,
      valuesChanged: 5,
      columnsAffected: ['col3'],
      examples: {
        changedValues: [
          { rowSource: 2, columnId: 'col3', before: '', after: 'unknown' },
          { rowSource: 4, columnId: 'col3', before: '', after: 'unknown' },
          { rowSource: 5, columnId: 'col3', before: '', after: 'unknown' },
          { rowSource: 7, columnId: 'col3', before: '', after: 'unknown' },
          { rowSource: 9, columnId: 'col3', before: '', after: 'unknown' },
        ],
        removedRows: [],
      },
      notes: [{ code: 'whitespace-only-cells-not-missing', count: 1 }],
    })
    expect(imported).toEqual(snapshot)
  })

  it('fills every selected column and keeps a leading-zero fill value as text', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [fill('00', 'name', 'email', 'note')]),
    )

    expect(result.dataset.rows).toEqual([
      ['001', '00', ' Ada ', '00'],
      ['002', 'Ada', '00', '00'],
      ['003', 'Grace', 'grace@example.com', '   '],
      ['004', ' ', '00', '00'],
      ['005', '00', '00', '00'],
      ['006', 'Ada', 'ada@example.com', 'note'],
      ['007', 'Ada', '00', 'note'],
      ['008', 'Ada', ' ', 'note'],
      ['009', 'Ada', '00', '   '],
      ['010', '00', 'ada@example.com', '00'],
    ])
    const report = reportAt(result, 0)

    expect(report).toMatchObject({
      rowsIn: 10,
      rowsOut: 10,
      rowsRemoved: 0,
      valuesChanged: 13,
      columnsAffected: ['col2', 'col3', 'col4'],
      notes: [{ code: 'whitespace-only-cells-not-missing', count: 4 }],
    })
    expect(report.examples.changedValues).toHaveLength(13)
    expect(report.examples.changedValues[0]).toEqual({
      rowSource: 1,
      columnId: 'col2',
      before: '',
      after: '00',
    })
    expect(report.examples.changedValues.at(-1)).toEqual({
      rowSource: 10,
      columnId: 'col4',
      before: '',
      after: '00',
    })
    expect(result.dataset.rows[0]?.[1]).toBe('00')
    expect(typeof result.dataset.rows[0]?.[1]).toBe('string')
  })

  it('fills only missing note cells, leaving whitespace-only notes untouched', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))

    const result = successfulResult(applyOperations(imported, [fill('x', 'note')]))

    expect(reportAt(result, 0).valuesChanged).toBe(5)
    expect(reportAt(result, 0).notes).toEqual([
      { code: 'whitespace-only-cells-not-missing', count: 2 },
    ])
    expect(result.dataset.rows[2]?.[3]).toBe('   ')
    expect(result.dataset.rows[8]?.[3]).toBe('   ')
  })

  it('stores a formula-like fill value verbatim', () => {
    const imported = freezeDataset(
      makeDataset(
        [column('col1', 'value')],
        [[''], ['x'], ['']],
      ),
    )

    const result = successfulResult(applyOperations(imported, [fill('=SUM(A1:A2)', 'value')]))

    expect(result.dataset.rows).toEqual([['=SUM(A1:A2)'], ['x'], ['=SUM(A1:A2)']])
    expect(reportAt(result, 0).valuesChanged).toBe(2)
  })

  it('omits the whitespace note when the scope holds no whitespace-only cells', () => {
    const imported = freezeDataset(
      makeDataset(
        [column('col1', 'a'), column('col2', 'b')],
        [['', 'x'], ['y', 'z']],
      ),
    )

    const filled = successfulResult(applyOperations(imported, [fill('0', 'a')]))
    const dropped = successfulResult(applyOperations(imported, [dropRows('any', 'a')]))

    expect(reportAt(filled, 0)).not.toHaveProperty('notes')
    expect(reportAt(dropped, 0)).not.toHaveProperty('notes')
  })

  it('counts whitespace-only cells rather than rows in the note', () => {
    const imported = freezeDataset(
      makeDataset(
        [column('col1', 'a'), column('col2', 'b')],
        [
          [' ', ' '],
          ['x', ''],
        ],
      ),
    )

    const result = successfulResult(applyOperations(imported, [fill('0', 'a', 'b')]))
    const report = reportAt(result, 0)

    expect(report.valuesChanged).toBe(1)
    expect(report.notes).toEqual([{ code: 'whitespace-only-cells-not-missing', count: 2 }])
    expect(result.dataset.rows).toEqual([
      [' ', ' '],
      ['x', '0'],
    ])
  })

  it('caps changed-value examples at 20 while counting every filled cell', () => {
    const rows = Array.from({ length: 25 }, () => [''])
    const imported = freezeDataset(makeDataset([column('col1', 'value')], rows))

    const result = successfulResult(applyOperations(imported, [fill('0', 'value')]))
    const report = reportAt(result, 0)

    expect(report.valuesChanged).toBe(25)
    expect(report.examples.changedValues).toHaveLength(20)
    expect(report.examples.changedValues[0]).toEqual({
      rowSource: 1,
      columnId: 'col1',
      before: '',
      after: '0',
    })
    expect(report.examples.changedValues[19]?.rowSource).toBe(20)
  })

  it('is deterministic, never mutates a frozen dataset, and is structured-clone-safe', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))
    const snapshot = structuredClone(imported)

    const first = successfulResult(
      applyOperations(imported, [
        dropRows('any', 'name', 'email'),
        fill('unknown', 'note'),
      ]),
    )
    const second = successfulResult(
      applyOperations(imported, [
        dropRows('any', 'name', 'email'),
        fill('unknown', 'note'),
      ]),
    )

    expect(second).toEqual(first)
    expect(imported).toEqual(snapshot)
    expect(structuredClone(first)).toEqual(first)
    expect(JSON.parse(JSON.stringify(first))).toEqual(first)
  })
})
