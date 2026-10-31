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

describe('trim', () => {
  it('trims outer whitespace in all columns and reports exact counts for the whitespace fixture', () => {
    const imported = freezeDataset(importFixtureDataset('whitespace-variants.csv'))
    const snapshot = structuredClone(imported)

    const result = successfulResult(applyOperations(imported, [trimAll]))

    expect(result.dataset.rows).toEqual([
      ['00123', 'Ada Lovelace', 'padded'],
      ['00456', 'Tabbed Name', 'tab\tinside'],
      ['00789', 'Zo\u00EB', 'NBSP around'],
      ['00111', 'Multi\nLine', 'note'],
      ['00002', '\u200B', 'zero width space only'],
      ['\u200B', '\u200B', '\u200B'],
      ['00123', 'Clean Row', 'clean'],
    ])
    expect(result.dataset.columns).toEqual(imported.columns)
    expect(result.rowSources).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(reportAt(result, 0)).toEqual({
      type: 'trim',
      rowsIn: 7,
      rowsOut: 7,
      rowsRemoved: 0,
      valuesChanged: 9,
      columnsAffected: ['col1', 'col2', 'col3'],
      examples: {
        changedValues: [
          { rowSource: 1, columnId: 'col1', before: ' 00123 ', after: '00123' },
          { rowSource: 1, columnId: 'col2', before: '  Ada Lovelace  ', after: 'Ada Lovelace' },
          { rowSource: 1, columnId: 'col3', before: '  padded  ', after: 'padded' },
          { rowSource: 2, columnId: 'col2', before: '\tTabbed Name\t', after: 'Tabbed Name' },
          { rowSource: 3, columnId: 'col1', before: ' 00789 ', after: '00789' },
          { rowSource: 3, columnId: 'col2', before: '\u00A0Zo\u00EB\u00A0', after: 'Zo\u00EB' },
          {
            rowSource: 3,
            columnId: 'col3',
            before: '\u00A0NBSP around\u00A0',
            after: 'NBSP around',
          },
          { rowSource: 4, columnId: 'col2', before: 'Multi\nLine ', after: 'Multi\nLine' },
          { rowSource: 4, columnId: 'col3', before: 'note ', after: 'note' },
        ],
        removedRows: [],
      },
    })
    expect(imported).toEqual(snapshot)
  })

  it('keeps internal whitespace and zero-width spaces untouched', () => {
    const imported = freezeDataset(importFixtureDataset('whitespace-variants.csv'))

    const result = successfulResult(applyOperations(imported, [trimAll]))

    expect(result.dataset.rows[1]?.[2]).toBe('tab\tinside')
    expect(result.dataset.rows[4]).toEqual(['00002', '\u200B', 'zero width space only'])
    expect(result.dataset.rows[5]).toEqual(['\u200B', '\u200B', '\u200B'])
  })

  it('trims only the named column occurrence when the scope lists columns', () => {
    const imported = freezeDataset(
      makeDataset(
        [column('col1', 'Name'), column('col2', 'Name', 2), column('col3', 'other')],
        [[' Ada ', ' Grace ', ' x ']],
      ),
    )
    const operation: Operation = {
      type: 'trim',
      scope: { kind: 'columns', columns: [{ name: 'Name', occurrence: 2 }] },
    }

    const result = successfulResult(applyOperations(imported, [operation]))

    expect(result.dataset.rows).toEqual([[' Ada ', 'Grace', ' x ']])
    expect(reportAt(result, 0)).toEqual({
      type: 'trim',
      rowsIn: 1,
      rowsOut: 1,
      rowsRemoved: 0,
      valuesChanged: 1,
      columnsAffected: ['col2'],
      examples: {
        changedValues: [{ rowSource: 1, columnId: 'col2', before: ' Grace ', after: 'Grace' }],
        removedRows: [],
      },
    })
  })

  it('reports exactly 4 changed values when trimming only name on the whitespace fixture', () => {
    const imported = freezeDataset(importFixtureDataset('whitespace-variants.csv'))
    const operation: Operation = {
      type: 'trim',
      scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] },
    }

    const result = successfulResult(applyOperations(imported, [operation]))

    expect(reportAt(result, 0)).toEqual({
      type: 'trim',
      rowsIn: 7,
      rowsOut: 7,
      rowsRemoved: 0,
      valuesChanged: 4,
      columnsAffected: ['col2'],
      examples: {
        changedValues: [
          { rowSource: 1, columnId: 'col2', before: '  Ada Lovelace  ', after: 'Ada Lovelace' },
          { rowSource: 2, columnId: 'col2', before: '\tTabbed Name\t', after: 'Tabbed Name' },
          { rowSource: 3, columnId: 'col2', before: '\u00A0Zo\u00EB\u00A0', after: 'Zo\u00EB' },
          { rowSource: 4, columnId: 'col2', before: 'Multi\nLine ', after: 'Multi\nLine' },
        ],
        removedRows: [],
      },
    })
    expect(result.dataset.rows.map((row) => row[0])).toEqual([
      ' 00123 ',
      '00456',
      ' 00789 ',
      '00111',
      '00002',
      '\u200B',
      '00123',
    ])
  })

  it('preserves leading zeros and long identifiers as strings', () => {
    const imported = freezeDataset(importFixtureDataset('leading-zeros-long-ids.csv'))

    const result = successfulResult(applyOperations(imported, [trimAll]))

    expect(result.dataset.rows).toEqual([
      ['007', '000123', '10'],
      ['012', '000456', '20'],
      ['900719925474099312345', '123456789012345678901234567890', '30'],
    ])
    expect(reportAt(result, 0).valuesChanged).toBe(0)
    expect(reportAt(result, 0).columnsAffected).toEqual([])
  })

  it('is deterministic and never mutates a frozen dataset', () => {
    const imported = freezeDataset(importFixtureDataset('whitespace-variants.csv'))
    const snapshot = structuredClone(imported)

    const first = successfulResult(applyOperations(imported, [trimAll, removeEmptyRows]))
    const second = successfulResult(applyOperations(imported, [trimAll, removeEmptyRows]))

    expect(second).toEqual(first)
    expect(imported).toEqual(snapshot)
  })

  it('caps changed-value examples at 20 while counting every change', () => {
    const rows = Array.from({ length: 21 }, () => [' x '])
    const imported = freezeDataset(makeDataset([column('col1', 'value')], rows))

    const result = successfulResult(applyOperations(imported, [trimAll]))
    const report = reportAt(result, 0)

    expect(report.valuesChanged).toBe(21)
    expect(report.examples.changedValues).toHaveLength(20)
    expect(report.examples.changedValues[0]).toEqual({
      rowSource: 1,
      columnId: 'col1',
      before: ' x ',
      after: 'x',
    })
    expect(report.examples.changedValues[19]?.rowSource).toBe(20)
  })
})
