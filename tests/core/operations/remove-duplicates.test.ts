// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applyOperations } from '../../../src/core/operations/applyOperations'
import type { DuplicatesKeys, Operation } from '../../../src/core/schemas/operations'
import {
  column,
  freezeDataset,
  importFixtureDataset,
  makeDataset,
  reportAt,
  successfulResult,
} from './helpers'

function dedupe(
  keys: DuplicatesKeys,
  keep: 'first' | 'last' = 'first',
  caseSensitive = true,
  compareAfterTrim = false,
): Operation {
  return { type: 'removeDuplicates', keys, keep, caseSensitive, compareAfterTrim }
}

const allColumns: DuplicatesKeys = { kind: 'all' }

function named(...names: string[]): DuplicatesKeys {
  return { kind: 'columns', columns: names.map((name) => ({ name, occurrence: 1 })) }
}

describe('removeDuplicates', () => {
  it('removes exact duplicates across all columns and reports the kept record', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(applyOperations(imported, [dedupe(allColumns)]))

    expect(result.dataset.rows).toEqual([
      ['1', 'Ada', 'London', 'a', 'b'],
      ['2', 'ada', 'Paris', 'c', 'd'],
      ['3', ' Ada ', 'London', 'e', 'f'],
      ['4', 'Ada', 'London', 'g', 'h'],
      ['5', 'Grace', 'Oslo', 'a,b', 'c'],
      ['6', 'Grace', 'Bergen', 'a', 'b,c'],
      ['', '', '', '', ''],
      ['007', 'Ada', 'London', 'a', 'b'],
      ['7', 'Ada', 'London', 'a', 'b'],
    ])
    expect(result.rowSources).toEqual([1, 3, 4, 5, 6, 7, 8, 10, 11])
    expect(reportAt(result, 0)).toEqual({
      type: 'removeDuplicates',
      rowsIn: 11,
      rowsOut: 9,
      rowsRemoved: 2,
      valuesChanged: 0,
      columnsAffected: ['col1', 'col2', 'col3', 'col4', 'col5'],
      examples: {
        changedValues: [],
        removedRows: [
          { rowSource: 2, cells: ['1', 'Ada', 'London', 'a', 'b'], keptRowSource: 1 },
          { rowSource: 9, cells: ['', '', '', '', ''], keptRowSource: 8 },
        ],
      },
    })
  })

  it('keeps the last occurrence in its own position', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [dedupe(allColumns, 'last')]),
    )

    expect(result.rowSources).toEqual([2, 3, 4, 5, 6, 7, 9, 10, 11])
    expect(result.dataset.rows[2]).toEqual(['3', ' Ada ', 'London', 'e', 'f'])
    expect(reportAt(result, 0).examples.removedRows).toEqual([
      { rowSource: 1, cells: ['1', 'Ada', 'London', 'a', 'b'], keptRowSource: 2 },
      { rowSource: 8, cells: ['', '', '', '', ''], keptRowSource: 9 },
    ])
    expect(reportAt(result, 0).columnsAffected).toEqual([
      'col1',
      'col2',
      'col3',
      'col4',
      'col5',
    ])
  })

  it('keeps the last occurrence when a selected key repeats', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [dedupe(named('name'), 'last')]),
    )

    expect(result.rowSources).toEqual([3, 4, 7, 9, 11])
    expect(reportAt(result, 0)).toMatchObject({
      rowsIn: 11,
      rowsOut: 5,
      rowsRemoved: 6,
      valuesChanged: 0,
      columnsAffected: ['col2'],
    })
    expect(reportAt(result, 0).examples.removedRows).toEqual([
      { rowSource: 1, cells: ['1', 'Ada', 'London', 'a', 'b'], keptRowSource: 11 },
      { rowSource: 2, cells: ['1', 'Ada', 'London', 'a', 'b'], keptRowSource: 11 },
      { rowSource: 5, cells: ['4', 'Ada', 'London', 'g', 'h'], keptRowSource: 11 },
      { rowSource: 6, cells: ['5', 'Grace', 'Oslo', 'a,b', 'c'], keptRowSource: 7 },
      { rowSource: 8, cells: ['', '', '', '', ''], keptRowSource: 9 },
      { rowSource: 10, cells: ['007', 'Ada', 'London', 'a', 'b'], keptRowSource: 11 },
    ])
  })

  it('compares selected keys case-sensitively unless caseSensitive is false', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const sensitive = successfulResult(
      applyOperations(imported, [dedupe(named('name'))]),
    )
    const insensitive = successfulResult(
      applyOperations(imported, [dedupe(named('name'), 'first', false)]),
    )

    expect(sensitive.rowSources).toEqual([1, 3, 4, 6, 8])
    expect(sensitive.dataset.rows[2]).toEqual(['3', ' Ada ', 'London', 'e', 'f'])
    expect(reportAt(sensitive, 0).rowsRemoved).toBe(6)
    expect(reportAt(sensitive, 0).columnsAffected).toEqual(['col2'])

    expect(insensitive.rowSources).toEqual([1, 4, 6, 8])
    expect(reportAt(insensitive, 0).examples.removedRows.map((row) => row.rowSource)).toEqual([
      2, 3, 5, 7, 9, 10, 11,
    ])
    expect(reportAt(insensitive, 0).examples.removedRows[1]).toEqual({
      rowSource: 3,
      cells: ['2', 'ada', 'Paris', 'c', 'd'],
      keptRowSource: 1,
    })
  })

  it('trims only for comparison when compareAfterTrim is on', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [dedupe(named('name'), 'first', true, true)]),
    )

    expect(result.rowSources).toEqual([1, 3, 6, 8])
    expect(reportAt(result, 0).examples.removedRows).toEqual([
      { rowSource: 2, cells: ['1', 'Ada', 'London', 'a', 'b'], keptRowSource: 1 },
      { rowSource: 4, cells: ['3', ' Ada ', 'London', 'e', 'f'], keptRowSource: 1 },
      { rowSource: 5, cells: ['4', 'Ada', 'London', 'g', 'h'], keptRowSource: 1 },
      { rowSource: 7, cells: ['6', 'Grace', 'Bergen', 'a', 'b,c'], keptRowSource: 6 },
      { rowSource: 9, cells: ['', '', '', '', ''], keptRowSource: 8 },
      { rowSource: 10, cells: ['007', 'Ada', 'London', 'a', 'b'], keptRowSource: 1 },
      { rowSource: 11, cells: ['7', 'Ada', 'London', 'a', 'b'], keptRowSource: 1 },
    ])
  })

  it('folds case and surrounding whitespace together when both options are on', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [dedupe(named('name'), 'first', false, true)]),
    )

    expect(result.rowSources).toEqual([1, 6, 8])
    expect(reportAt(result, 0).rowsRemoved).toBe(8)
  })

  it('keeps leading-zero IDs distinct and does not treat them as numbers', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(applyOperations(imported, [dedupe(named('id'))]))

    expect(result.rowSources).toEqual([1, 3, 4, 5, 6, 7, 8, 10, 11])
    expect(reportAt(result, 0).columnsAffected).toEqual(['col1'])
    expect(reportAt(result, 0).examples.removedRows.map((row) => row.rowSource)).toEqual([2, 9])
  })

  it('does not collide when key cells contain commas', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [dedupe(named('left', 'right'))]),
    )

    expect(result.rowSources).toEqual([1, 3, 4, 5, 6, 7, 8])
    expect(result.dataset.rows).toContainEqual(['5', 'Grace', 'Oslo', 'a,b', 'c'])
    expect(result.dataset.rows).toContainEqual(['6', 'Grace', 'Bergen', 'a', 'b,c'])
    expect(reportAt(result, 0).examples.removedRows.map((row) => row.rowSource)).toEqual([
      2, 9, 10, 11,
    ])
    expect(reportAt(result, 0).columnsAffected).toEqual(['col4', 'col5'])
  })

  it('includes unnamed and synthetic columns when the keys are all columns', () => {
    const imported = freezeDataset(
      makeDataset(
        [column('col1', 'Name'), column('col2', ''), column('col3', 'Extra 1', 1, true)],
        [
          ['Ada', 'x', 'y'],
          ['Ada', 'x', 'z'],
          ['Ada', 'q', 'y'],
        ],
      ),
    )

    const result = successfulResult(applyOperations(imported, [dedupe(allColumns)]))

    expect(result.dataset.rows).toEqual([
      ['Ada', 'x', 'y'],
      ['Ada', 'x', 'z'],
      ['Ada', 'q', 'y'],
    ])
    expect(reportAt(result, 0).rowsRemoved).toBe(0)
    expect(reportAt(result, 0).columnsAffected).toEqual([])
  })

  it('caps removed-row examples at 20 while counting every removed row', () => {
    const rows = Array.from({ length: 25 }, () => ['dup'])
    rows.push(['keep'])
    const imported = freezeDataset(makeDataset([column('col1', 'value')], rows))

    const result = successfulResult(applyOperations(imported, [dedupe(allColumns)]))
    const report = reportAt(result, 0)

    expect(report.rowsIn).toBe(26)
    expect(report.rowsOut).toBe(2)
    expect(report.rowsRemoved).toBe(24)
    expect(report.examples.removedRows).toHaveLength(20)
    expect(report.examples.removedRows[0]).toEqual({
      rowSource: 2,
      cells: ['dup'],
      keptRowSource: 1,
    })
    expect(report.examples.removedRows[19]?.rowSource).toBe(21)
    expect(result.rowSources).toEqual([1, 26])
  })

  it('is deterministic, never mutates a frozen dataset, and reports no changes', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))
    const snapshot = structuredClone(imported)

    const first = successfulResult(applyOperations(imported, [dedupe(named('name'))]))
    const second = successfulResult(applyOperations(imported, [dedupe(named('name'))]))

    expect(second).toEqual(first)
    expect(imported).toEqual(snapshot)
    expect(reportAt(first, 0).valuesChanged).toBe(0)
    expect(reportAt(first, 0).examples.changedValues).toEqual([])
    expect(first.cumulative).toEqual({ rowsRemoved: 6, valuesChanged: 0, columnsAffected: [] })
  })
})
