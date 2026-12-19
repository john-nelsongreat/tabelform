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

const trimAll: Operation = { type: 'trim', scope: { kind: 'all' } }
const removeEmptyRows: Operation = { type: 'removeEmptyRows' }

describe('removeEmptyRows', () => {
  it('removes every row that is empty after trimming, with exact counts and examples', () => {
    const imported = freezeDataset(importFixtureDataset('empty-rows-variants.csv'))
    const snapshot = structuredClone(imported)

    const result = successfulResult(applyOperations(imported, [removeEmptyRows]))

    expect(result.dataset.rows).toEqual([
      ['42', '', ''],
      ['7', 'Ada', ''],
      ['8', 'Grace', 'note'],
    ])
    expect(result.rowSources).toEqual([5, 6, 7])
    expect(reportAt(result, 0)).toEqual({
      type: 'removeEmptyRows',
      rowsIn: 7,
      rowsOut: 3,
      rowsRemoved: 4,
      valuesChanged: 0,
      columnsAffected: [],
      examples: {
        changedValues: [],
        removedRows: [
          { rowSource: 1, cells: ['', '', ''] },
          { rowSource: 2, cells: ['', '', ''] },
          { rowSource: 3, cells: [' ', ' ', ' '] },
          { rowSource: 4, cells: ['', '', ''] },
        ],
      },
    })
    expect(imported).toEqual(snapshot)
  })

  it('does not trim or otherwise change the cells it keeps or reports', () => {
    const imported = freezeDataset(
      makeDataset(
        [column('col1', 'a'), column('col2', 'b')],
        [
          ['  ', '\t'],
          [' a ', 'b'],
        ],
      ),
    )

    const result = successfulResult(applyOperations(imported, [removeEmptyRows]))

    expect(result.dataset.rows).toEqual([[' a ', 'b']])
    expect(result.rowSources).toEqual([2])
    expect(reportAt(result, 0)).toEqual({
      type: 'removeEmptyRows',
      rowsIn: 2,
      rowsOut: 1,
      rowsRemoved: 1,
      valuesChanged: 0,
      columnsAffected: [],
      examples: {
        changedValues: [],
        removedRows: [{ rowSource: 1, cells: ['  ', '\t'] }],
      },
    })
  })

  it('does not treat a zero-width-space-only row as empty', () => {
    const imported = freezeDataset(importFixtureDataset('whitespace-variants.csv'))

    const result = successfulResult(applyOperations(imported, [removeEmptyRows]))

    expect(result.dataset.rows).toEqual(imported.rows)
    expect(result.rowSources).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(reportAt(result, 0)).toEqual({
      type: 'removeEmptyRows',
      rowsIn: 7,
      rowsOut: 7,
      rowsRemoved: 0,
      valuesChanged: 0,
      columnsAffected: [],
      examples: { changedValues: [], removedRows: [] },
    })
  })

  it('reports removed rows by imported record index after an earlier trim', () => {
    const imported = freezeDataset(importFixtureDataset('empty-rows-variants.csv'))

    const result = successfulResult(applyOperations(imported, [trimAll, removeEmptyRows]))

    expect(result.rowSources).toEqual([5, 6, 7])
    expect(reportAt(result, 0).valuesChanged).toBe(3)
    expect(reportAt(result, 1)).toEqual({
      type: 'removeEmptyRows',
      rowsIn: 7,
      rowsOut: 3,
      rowsRemoved: 4,
      valuesChanged: 0,
      columnsAffected: [],
      examples: {
        changedValues: [],
        removedRows: [
          { rowSource: 1, cells: ['', '', ''] },
          { rowSource: 2, cells: ['', '', ''] },
          { rowSource: 3, cells: ['', '', ''] },
          { rowSource: 4, cells: ['', '', ''] },
        ],
      },
    })
  })

  it('caps removed-row examples at 20 while counting every removed row', () => {
    const rows = [...Array.from({ length: 25 }, () => ['']), ['keep']]
    const imported = freezeDataset(makeDataset([column('col1', 'value')], rows))

    const result = successfulResult(applyOperations(imported, [removeEmptyRows]))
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
