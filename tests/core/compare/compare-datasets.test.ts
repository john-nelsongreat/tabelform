import { describe, expect, it } from 'vitest'

import type { Column, Dataset } from '../../../src/core/types.ts'
import { compareDatasets } from '../../../src/core/compare/compare-datasets.ts'

function column(id: string, name: string, occurrence = 1, synthetic = false): Column {
  return { id, name, occurrence, rawHeader: name, synthetic }
}

function dataset(columns: Column[], rows: string[][]): Dataset {
  return { columns, rows }
}

const idKey = [{ leftColumnId: 'left-id', rightColumnId: 'right-id' }]

describe('B8.3 deterministic dataset comparison', () => {
  it('reports changed, added, removed and unchanged records plus structural column differences', () => {
    const left = dataset(
      [column('left-id', 'id'), column('left-name', 'name'), column('left-amount', 'amount'), column('left-legacy', 'legacy')],
      [['1', 'Ada', '10', 'x'], ['2', 'Bob', '20', 'y'], ['3', 'Cy', '30', 'z']],
    )
    const right = dataset(
      [column('right-id', 'id'), column('right-name', 'name'), column('right-amount', 'amount'), column('right-new', 'newField')],
      [['1', 'Ada', '11', 'N'], ['2', 'Bob', '20', 'N'], ['4', 'Dee', '40', 'N']],
    )

    const leftBefore = structuredClone(left)
    const rightBefore = structuredClone(right)
    const result = compareDatasets(left, right, { keyMappings: idKey })
    expect(left).toEqual(leftBefore)
    expect(right).toEqual(rightBefore)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid comparison.')
    expect(result.counts).toMatchObject({
      leftRows: 3, rightRows: 3, matchedRecords: 2, unchangedRecords: 1,
      changedRecords: 1, addedRecords: 1, removedRecords: 1, ambiguousRecords: 0,
      addedColumns: 1, removedColumns: 1, changedColumns: 1, changedCells: 1,
    })
    expect(result.changedColumns).toEqual([{ name: 'amount', occurrence: 1, changedCells: 1 }])
    expect(result.addedColumns).toEqual([{ name: 'newField', occurrence: 1 }])
    expect(result.removedColumns).toEqual([{ name: 'legacy', occurrence: 1 }])
    expect(result.changedCells).toEqual([{
      leftRowSource: 1, rightRowSource: 1, keyValues: ['1'],
      columnName: 'amount', occurrence: 1, leftValue: '10', rightValue: '11',
    }])
    expect(result.addedRecords).toEqual([{ rowSource: 3, keyValues: ['4'] }])
    expect(result.removedRecords).toEqual([{ rowSource: 3, keyValues: ['3'] }])
  })

  it('does not silently pair duplicate keys, including a unique counterpart on the other side', () => {
    const left = dataset([column('left-id', 'id'), column('left-value', 'value')], [
      ['A', 'first'], ['A', 'second'], ['B', 'same'],
    ])
    const right = dataset([column('right-id', 'id'), column('right-value', 'value')], [
      ['A', 'third'], ['C', 'new'], ['B', 'same'],
    ])
    const result = compareDatasets(left, right, { keyMappings: idKey })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid comparison.')
    expect(result.counts).toMatchObject({
      matchedRecords: 1, unchangedRecords: 1, changedRecords: 0,
      addedRecords: 1, removedRecords: 0, ambiguousRecords: 3, duplicateKeyGroups: 1,
    })
    expect(result.duplicateKeyGroups).toEqual([{
      keyValues: ['A'], leftCount: 2, rightCount: 1,
      leftRowSources: [1, 2], rightRowSources: [1],
      leftRowSourcesTruncated: false, rightRowSourcesTruncated: false,
    }])
    expect(result.ambiguousRecords.map((row) => [row.side, row.rowSource, row.reason])).toEqual([
      ['left', 1, 'duplicate-key'], ['left', 2, 'duplicate-key'], ['right', 1, 'duplicate-key'],
    ])
  })

  it('treats missing key components as ambiguous and applies the selected normalization explicitly', () => {
    const left = dataset([column('left-id', 'id')], [[''], ['   '], ['A']])
    const right = dataset([column('right-id', 'id')], [['A']])
    const exact = compareDatasets(left, right, { keyMappings: idKey, keyNormalization: 'exact' })
    expect(exact.ok).toBe(true)
    if (!exact.ok) throw new Error('Expected exact comparison.')
    expect(exact.counts).toMatchObject({ missingKeyRows: 2, ambiguousRecords: 2, removedRecords: 0, matchedRecords: 1 })

    const trimmed = compareDatasets(left, right, { keyMappings: idKey, keyNormalization: 'trim' })
    expect(trimmed.ok).toBe(true)
    if (!trimmed.ok) throw new Error('Expected trimmed comparison.')
    expect(trimmed.counts).toMatchObject({ missingKeyRows: 2, ambiguousRecords: 2, removedRecords: 0, matchedRecords: 1 })
  })

  it('supports composite keys and maps different key-column names without guessing by position', () => {
    const left = dataset(
      [column('region', 'region'), column('customer', 'customer'), column('amount-left', 'amount')],
      [[' North ', 'A-1', '10'], ['South', 'B-2', '20']],
    )
    const right = dataset(
      [column('territory', 'territory'), column('client', 'client'), column('amount-right', 'amount')],
      [['north', 'a-1', '10'], ['South', 'B-2', '21']],
    )
    const result = compareDatasets(left, right, {
      keyMappings: [
        { leftColumnId: 'region', rightColumnId: 'territory' },
        { leftColumnId: 'customer', rightColumnId: 'client' },
      ],
      keyNormalization: 'trim-case-insensitive',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid composite-key comparison.')
    expect(result.counts).toMatchObject({ matchedRecords: 2, unchangedRecords: 1, changedRecords: 1, changedCells: 1 })
    expect(result.changedCells[0]).toMatchObject({ columnName: 'amount', leftValue: '20', rightValue: '21', leftRowSource: 2, rightRowSource: 2 })
  })

  it('matches duplicate headers by name and occurrence, not by column position', () => {
    const left = dataset(
      [column('left-id', 'id'), column('left-x1', 'x', 1), column('left-x2', 'x', 2)],
      [['1', 'first', 'old']],
    )
    const right = dataset(
      [column('right-x2', 'x', 2), column('right-id', 'id'), column('right-x1', 'x', 1)],
      [['new', '1', 'first']],
    )
    const result = compareDatasets(left, right, { keyMappings: idKey })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid comparison.')
    expect(result.changedCells).toEqual([{
      leftRowSource: 1, rightRowSource: 1, keyValues: ['1'],
      columnName: 'x', occurrence: 2, leftValue: 'old', rightValue: 'new',
    }])
  })

  it('validates missing, duplicate and synthetic key selections', () => {
    const left = dataset([column('id', 'id'), column('blank', '', 1, true)], [['1', 'x']])
    const right = dataset([column('right-id', 'id'), column('right-blank', '', 1, true)], [['1', 'x']])
    expect(compareDatasets(left, right, { keyMappings: [] })).toMatchObject({
      ok: false, errors: [{ code: 'no-key-columns' }],
    })
    expect(compareDatasets(left, right, {
      keyMappings: [
        { leftColumnId: 'id', rightColumnId: 'right-id' },
        { leftColumnId: 'id', rightColumnId: 'right-id' },
      ],
    })).toMatchObject({ ok: false, errors: [{ code: 'duplicate-left-key-column' }, { code: 'duplicate-right-key-column' }] })
    expect(compareDatasets(left, right, {
      keyMappings: [{ leftColumnId: 'blank', rightColumnId: 'right-blank' }],
    })).toMatchObject({ ok: false, errors: [{ code: 'synthetic-key-column' }, { code: 'synthetic-key-column' }] })
  })

  it('caps all row/cell samples while retaining exact totals for large duplicate groups', () => {
    const leftRows = Array.from({ length: 500 }, (_, index) => ['DUP', String(index)])
    const rightRows = [['DUP', 'right']]
    const left = dataset([column('left-id', 'id'), column('left-value', 'value')], leftRows)
    const right = dataset([column('right-id', 'id'), column('right-value', 'value')], rightRows)
    const result = compareDatasets(left, right, { keyMappings: idKey, sampleLimit: 5 })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid duplicate-key comparison.')
    expect(result.counts.ambiguousRecords).toBe(501)
    expect(result.duplicateKeyGroups[0]).toMatchObject({
      leftCount: 500, rightCount: 1, leftRowSources: [1, 2, 3, 4, 5],
      leftRowSourcesTruncated: true, rightRowSourcesTruncated: false,
    })
    expect(result.ambiguousRecords).toHaveLength(5)
    expect(result.truncated.ambiguousRecords).toBe(true)
  })

  it('compares 25,000 rows deterministically and preserves one-based source row references', () => {
    const leftRows = Array.from({ length: 25_000 }, (_, index) => [String(index + 1), 'value-' + index])
    const rightRows = leftRows.map((row) => [...row])
    rightRows[12_345]![1] = 'changed'
    rightRows.pop()
    rightRows.push(['25001', 'added'])
    const left = dataset([column('left-id', 'id'), column('left-value', 'value')], leftRows)
    const right = dataset([column('right-id', 'id'), column('right-value', 'value')], rightRows)
    const result = compareDatasets(left, right, { keyMappings: idKey, sampleLimit: 10, cellChangeLimit: 10 })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid large comparison.')
    expect(result.counts).toMatchObject({
      matchedRecords: 24_999, changedRecords: 1, addedRecords: 1, removedRecords: 1, changedCells: 1,
    })
    expect(result.changedRecords[0]).toMatchObject({ leftRowSource: 12_346, rightRowSource: 12_346 })
    expect(result.addedRecords[0]).toMatchObject({ rowSource: 25_000, keyValues: ['25001'] })
    expect(result.removedRecords[0]).toMatchObject({ rowSource: 25_000, keyValues: ['25000'] })
  })

  it('validates composite-key and sample bounds and keeps totals when samples are disabled', () => {
    const left = dataset([column('left-id', 'id'), column('left-value', 'value')], [['1', 'old']])
    const right = dataset([column('right-id', 'id'), column('right-value', 'value')], [['1', 'new']])
    expect(compareDatasets(left, right, {
      keyMappings: Array.from({ length: 17 }, () => ({ leftColumnId: 'left-id', rightColumnId: 'right-id' })),
    })).toMatchObject({ ok: false, errors: expect.arrayContaining([expect.objectContaining({ code: 'too-many-key-columns' })]) })
    expect(compareDatasets(left, right, { keyMappings: idKey, sampleLimit: 1001 }))
      .toMatchObject({ ok: false, errors: [{ code: 'invalid-sample-limit' }] })
    expect(compareDatasets(left, right, { keyMappings: idKey, cellChangeLimit: 5001 }))
      .toMatchObject({ ok: false, errors: [{ code: 'invalid-cell-change-limit' }] })

    const bounded = compareDatasets(left, right, { keyMappings: idKey, sampleLimit: 0, cellChangeLimit: 0 })
    expect(bounded.ok).toBe(true)
    if (!bounded.ok) throw new Error('Expected a valid bounded comparison.')
    expect(bounded.counts.changedCells).toBe(1)
    expect(bounded.changedCells).toEqual([])
    expect(bounded.changedRecords).toEqual([])
    expect(bounded.truncated.changedCells).toBe(true)
    expect(bounded.truncated.changedRecords).toBe(true)
  })
})