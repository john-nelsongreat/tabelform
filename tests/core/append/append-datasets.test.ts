import { describe, expect, it } from 'vitest'

import type { Column, Dataset } from '../../../src/core/types.ts'
import {
  appendDatasets,
  inferAppendColumnType,
  inferAppendColumnTypes,
  suggestAppendPlan,
} from '../../../src/core/append/append-datasets.ts'

function column(id: string, name: string, occurrence = 1, synthetic = false, rawHeader = name): Column {
  return { id, name, occurrence, rawHeader, synthetic }
}

function dataset(columns: Column[], rows: string[][]): Dataset {
  return { columns, rows }
}

describe('B8.4 dataset append/union', () => {
  it('aligns reordered columns by exact header and occurrence, unions missing columns, and preserves lineage', () => {
    const left = dataset(
      [column('left-id', 'id'), column('left-name', 'name'), column('left-amount', 'amount')],
      [['1', 'Ada', '10'], ['2', 'Bob', '20']],
    )
    const right = dataset(
      [column('right-amount', 'amount'), column('right-region', 'region'), column('right-id', 'id')],
      [['30', 'North', '3'], ['40', 'South', '4']],
    )
    const leftBefore = structuredClone(left)
    const rightBefore = structuredClone(right)
    const plan = suggestAppendPlan(left, right)
    expect(plan).toEqual([
      { leftColumnId: 'left-id', rightColumnId: 'right-id', outputName: 'id' },
      { leftColumnId: 'left-name', rightColumnId: null, outputName: 'name' },
      { leftColumnId: 'left-amount', rightColumnId: 'right-amount', outputName: 'amount' },
      { leftColumnId: null, rightColumnId: 'right-region', outputName: 'region' },
    ])

    const result = appendDatasets(left, right, {
      columnPlan: plan,
      leftSourceName: 'baseline.csv',
      rightSourceName: 'new.csv',
    })
    expect(left).toEqual(leftBefore)
    expect(right).toEqual(rightBefore)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid append.')
    expect(result.dataset.columns.map((item) => item.name)).toEqual(['id', 'name', 'amount', 'region'])
    expect(result.dataset.rows).toEqual([
      ['1', 'Ada', '10', ''],
      ['2', 'Bob', '20', ''],
      ['3', '', '30', 'North'],
      ['4', '', '40', 'South'],
    ])
    expect(result.summary).toEqual({
      leftRows: 2, rightRows: 2, totalRows: 4,
      leftColumns: 3, rightColumns: 3, outputColumns: 4,
      mappedColumns: 2, leftOnlyColumns: 1, rightOnlyColumns: 1,
    })
    expect(result.rowSources).toEqual([
      { sourceSide: 'left', sourceName: 'baseline.csv', sourceRow: 1 },
      { sourceSide: 'left', sourceName: 'baseline.csv', sourceRow: 2 },
      { sourceSide: 'right', sourceName: 'new.csv', sourceRow: 1 },
      { sourceSide: 'right', sourceName: 'new.csv', sourceRow: 2 },
    ])
    expect(result.columnTypes.map((item) => item.resultType)).toEqual(['number', 'text', 'number', 'text'])
  })

  it('supports explicit mappings between differently named columns', () => {
    const left = dataset([column('customer-id', 'customer_id')], [['001'], ['002']])
    const right = dataset([column('client-id', 'client_id')], [['003']])
    const result = appendDatasets(left, right, {
      columnPlan: [{ leftColumnId: 'customer-id', rightColumnId: 'client-id', outputName: 'customer_id' }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected an explicit mapping to succeed.')
    expect(result.dataset.columns).toMatchObject([{ name: 'customer_id', occurrence: 1 }])
    expect(result.dataset.rows).toEqual([['001'], ['002'], ['003']])
    expect(result.summary.mappedColumns).toBe(1)
  })

  it('rejects incompatible inferred types and permits keeping the columns separate', () => {
    const left = dataset([column('left-amount', 'amount')], [['10'], ['20']])
    const right = dataset([column('right-amount', 'amount')], [['high']])
    const suggested = suggestAppendPlan(left, right)
    expect(appendDatasets(left, right, { columnPlan: suggested })).toMatchObject({
      ok: false,
      errors: [{ code: 'type-conflict', leftType: 'number', rightType: 'text' }],
    })

    const separate = appendDatasets(left, right, {
      columnPlan: [
        { leftColumnId: 'left-amount', rightColumnId: null, outputName: 'amount' },
        { leftColumnId: null, rightColumnId: 'right-amount', outputName: 'amount (text)' },
      ],
    })
    expect(separate.ok).toBe(true)
    if (!separate.ok) throw new Error('Expected separate columns to be valid.')
    expect(separate.dataset.rows).toEqual([['10', ''], ['20', ''], ['', 'high']])
    expect(separate.columnTypes.map((item) => item.resultType)).toEqual(['number', 'text'])
  })

  it('infers every column type in one dataset pass with the same deterministic classifications', () => {
    const source = dataset(
      [column('amount', 'amount'), column('active', 'active'), column('date', 'date'), column('note', 'note')],
      [['10', 'true', '2024-02-29', 'ready'], ['20', 'false', '2025-12-31', ''], ['', '', '', '']],
    )
    expect([...inferAppendColumnTypes(source)]).toEqual([
      ['amount', 'number'], ['active', 'boolean'], ['date', 'date'], ['note', 'text'],
    ])
  })

  it('classifies only real ISO calendar dates as dates', () => {
    const valid = dataset([column('date', 'date')], [['2024-02-29'], ['2025-12-31']])
    const invalid = dataset([column('date', 'date')], [['2024-02-30'], ['2025-13-01']])
    expect(inferAppendColumnType(valid, 'date')).toBe('date')
    expect(inferAppendColumnType(invalid, 'date')).toBe('text')
  })

  it('allows empty datasets and treats an all-empty source column as unknown', () => {
    const left = dataset([column('left-id', 'id'), column('left-note', 'note')], [])
    const right = dataset([column('right-id', 'id'), column('right-note', 'note')], [['1', 'ready']])
    expect(inferAppendColumnType(left, 'left-note')).toBe('unknown')
    const result = appendDatasets(left, right, { columnPlan: suggestAppendPlan(left, right) })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected an empty-side append to succeed.')
    expect(result.dataset.rows).toEqual([['1', 'ready']])
    expect(result.rowSources).toEqual([{ sourceSide: 'right', sourceName: 'Right dataset', sourceRow: 1 }])
    expect(result.columnTypes.map((item) => item.resultType)).toEqual(['number', 'text'])
  })

  it('matches duplicate headers by occurrence and keeps unnamed synthetic columns separate', () => {
    const left = dataset(
      [column('left-id', 'id'), column('left-a1', 'amount', 1), column('left-a2', 'amount', 2), column('left-blank', '', 1, true)],
      [['1', '10', '20', 'x']],
    )
    const right = dataset(
      [column('right-a2', 'amount', 2), column('right-id', 'id'), column('right-a1', 'amount', 1), column('right-blank', '', 1, true)],
      [['200', '2', '100', 'y']],
    )
    const plan = suggestAppendPlan(left, right)
    expect(plan).toEqual([
      { leftColumnId: 'left-id', rightColumnId: 'right-id', outputName: 'id' },
      { leftColumnId: 'left-a1', rightColumnId: 'right-a1', outputName: 'amount' },
      { leftColumnId: 'left-a2', rightColumnId: 'right-a2', outputName: 'amount' },
      { leftColumnId: 'left-blank', rightColumnId: null, outputName: '' },
      { leftColumnId: null, rightColumnId: 'right-blank', outputName: '' },
    ])
    const result = appendDatasets(left, right, { columnPlan: plan })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected duplicate-header append to succeed.')
    expect(result.dataset.columns.map((item) => [item.name, item.occurrence, item.synthetic])).toEqual([
      ['id', 1, false], ['amount', 1, false], ['amount', 2, false], ['', 1, true], ['', 2, true],
    ])
    expect(result.dataset.rows).toEqual([
      ['1', '10', '20', 'x', ''],
      ['2', '100', '200', '', 'y'],
    ])
  })

  it('preserves an imported empty header instead of converting it into a synthetic column', () => {
    const left = dataset([column('empty-header', '', 1, false, '   ')], [['value']])
    const right = dataset([], [])
    const result = appendDatasets(left, right, {
      columnPlan: [{ leftColumnId: 'empty-header', rightColumnId: null, outputName: '' }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected an empty imported header to be preserved.')
    expect(result.dataset.columns[0]).toMatchObject({ name: '', rawHeader: '   ', synthetic: false })
  })

  it('validates complete one-to-one input coverage and output names', () => {
    const left = dataset([column('left-a', 'a'), column('left-b', 'b')], [['1', '2']])
    const right = dataset([column('right-a', 'a')], [['3']])
    expect(appendDatasets(left, right, {
      columnPlan: [{ leftColumnId: 'left-a', rightColumnId: 'right-a', outputName: 'a' }],
    })).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ code: 'unmapped-left-column', leftColumnId: 'left-b' }),
      ]),
    })
    expect(appendDatasets(left, right, {
      columnPlan: [
        { leftColumnId: 'left-a', rightColumnId: 'right-a', outputName: 'a' },
        { leftColumnId: 'left-b', rightColumnId: null, outputName: '' },
      ],
    })).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([expect.objectContaining({ code: 'empty-output-name' })]),
    })
  })

  it('rejects output schemas above the worksheet column limit before row allocation', () => {
    const columns = Array.from({ length: 16_385 }, (_, index) => column('column-' + index, 'column-' + index))
    const left = dataset(columns, [])
    const right = dataset([], [])
    const plan = columns.map((item) => ({
      leftColumnId: item.id,
      rightColumnId: null,
      outputName: item.name,
    }))
    expect(appendDatasets(left, right, { columnPlan: plan })).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'too-many-columns' })],
    })
  })

  it('enforces the combined cell budget before building output rows', () => {
    const columns = Array.from({ length: 100 }, (_, index) => column('column-' + index, 'column-' + index))
    const sourceRow = columns.map((_, index) => String(index))
    const left = dataset(columns.map((item) => ({ ...item, id: 'left-' + item.id })), new Array(250_000).fill(sourceRow))
    const right = dataset(columns.map((item) => ({ ...item, id: 'right-' + item.id })), new Array(250_000).fill(sourceRow))
    const plan = columns.map((item, index) => ({
      leftColumnId: 'left-' + item.id,
      rightColumnId: 'right-' + item.id,
      outputName: item.name,
    }))
    expect(appendDatasets(left, right, { columnPlan: plan })).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'too-many-cells' })],
    })
  })

  it('enforces the combined row limit before building output rows', () => {
    const columns = [column('left-id', 'id')]
    const left = dataset(columns, Array.from({ length: 500_000 }, (_, index) => [String(index)]))
    const right = dataset([column('right-id', 'id')], [['extra']])
    const result = appendDatasets(left, right, { columnPlan: suggestAppendPlan(left, right) })
    expect(result).toMatchObject({ ok: false, errors: [expect.objectContaining({ code: 'too-many-rows' })] })
  })
})
