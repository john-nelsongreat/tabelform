import { describe, expect, it } from 'vitest'

import type { Column, Dataset } from '../../../src/core/types.ts'
import {
  analyzeJoin,
  joinDatasets,
  suggestJoinKeyMappings,
  type JoinOptions,
  type JoinType,
} from '../../../src/core/join/join-datasets.ts'

function column(id: string, name: string, occurrence = 1, synthetic = false): Column {
  return { id, name, occurrence, rawHeader: name, synthetic }
}

function dataset(columns: Column[], rows: string[][]): Dataset {
  return { columns, rows }
}

function options(joinType: JoinType, leftId = 'left-id', rightId = 'right-id'): JoinOptions {
  return {
    joinType,
    keyMappings: [{ leftColumnId: leftId, rightColumnId: rightId }],
  }
}

describe('B8.5 relational joins', () => {
  const left = dataset(
    [column('left-id', 'id'), column('left-name', 'name')],
    [['A', 'Ada'], ['B', 'Bob']],
  )
  const right = dataset(
    [column('right-id', 'id'), column('right-city', 'city')],
    [['A', 'Lagos'], ['C', 'Port Harcourt']],
  )

  it.each([
    ['inner', [['A', 'Ada', 'A', 'Lagos']]],
    ['left', [['A', 'Ada', 'A', 'Lagos'], ['B', 'Bob', '', '']]],
    ['right', [['A', 'Ada', 'A', 'Lagos'], ['', '', 'C', 'Port Harcourt']]],
    ['full', [['A', 'Ada', 'A', 'Lagos'], ['B', 'Bob', '', ''], ['', '', 'C', 'Port Harcourt']]],
  ] as const)('implements the %s join truth table with deterministic source order', (joinType, expectedRows) => {
    const result = joinDatasets(left, right, options(joinType))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid join.')
    expect(result.dataset.rows).toEqual(expectedRows)
    expect(result.dataset.columns.map((item) => item.name)).toEqual(['id_left', 'name', 'id_right', 'city'])
  })

  it('suggests join keys by exact header name and duplicate occurrence', () => {
    const leftColumns = dataset([
      column('left-code-1', 'code', 1),
      column('left-code-2', 'code', 2),
      column('left-name', 'name'),
      column('left-blank', '', 1, true),
    ], [])
    const rightColumns = dataset([
      column('right-code-2', 'code', 2),
      column('right-code-1', 'code', 1),
      column('right-other', 'other'),
      column('right-blank', '', 1, true),
    ], [])
    expect(suggestJoinKeyMappings(leftColumns, rightColumns)).toEqual([
      { leftColumnId: 'left-code-1', rightColumnId: 'right-code-1' },
      { leftColumnId: 'left-code-2', rightColumnId: 'right-code-2' },
    ])
  })

  it('previews unmatched rows, matched pairs and output size before execution', () => {
    const result = analyzeJoin(left, right, options('full'))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected join analysis to succeed.')
    expect(result.preview).toMatchObject({
      cardinality: 'one-to-one',
      leftRows: 2,
      rightRows: 2,
      matchedKeyGroups: 1,
      matchedRowPairs: 1,
      unmatchedLeftRows: 1,
      unmatchedRightRows: 1,
      estimatedOutputRows: 3,
      outputColumns: 4,
      estimatedOutputCells: 12,
      withinRowLimit: true,
      withinColumnLimit: true,
      withinCellLimit: true,
    })
  })

  it('reports one-to-many and many-to-many multiplication before allocating output rows', () => {
    const one = dataset([column('left-id', 'id')], [['A']])
    const many = dataset([column('right-id', 'id')], [['A'], ['A'], ['A']])
    const oneToMany = analyzeJoin(one, many, options('inner'))
    expect(oneToMany).toMatchObject({
      ok: true,
      preview: {
        cardinality: 'one-to-many',
        matchedRowPairs: 3,
        rowMultiplicationGroups: 1,
        estimatedOutputRows: 3,
      },
    })

    const manyLeft = dataset([column('left-id', 'id')], [['A'], ['A']])
    const oneRight = dataset([column('right-id', 'id')], [['A']])
    expect(analyzeJoin(manyLeft, oneRight, options('inner'))).toMatchObject({
      ok: true,
      preview: { cardinality: 'many-to-one', matchedRowPairs: 2, rowMultiplicationGroups: 1 },
    })
    const manyRight = dataset([column('right-id', 'id')], [['A'], ['A'], ['A']])
    const manyToMany = joinDatasets(manyLeft, manyRight, options('inner'))
    expect(manyToMany).toMatchObject({
      ok: true,
      preview: {
        cardinality: 'many-to-many',
        matchedRowPairs: 6,
        manyToManyKeyGroups: 1,
        rowMultiplicationGroups: 1,
        estimatedOutputRows: 6,
      },
      rowSources: [
        { leftRowSource: 1, rightRowSource: 1 },
        { leftRowSource: 1, rightRowSource: 2 },
        { leftRowSource: 1, rightRowSource: 3 },
        { leftRowSource: 2, rightRowSource: 1 },
        { leftRowSource: 2, rightRowSource: 2 },
        { leftRowSource: 2, rightRowSource: 3 },
      ],
    })
  })

  it('reports mixed one-to-many and many-to-one groups without overstating many-to-many', () => {
    const mixedLeft = dataset([column('left-id', 'id')], [['A'], ['A'], ['B']])
    const mixedRight = dataset([column('right-id', 'id')], [['A'], ['B'], ['B']])
    expect(analyzeJoin(mixedLeft, mixedRight, options('inner'))).toMatchObject({
      ok: true,
      preview: {
        cardinality: 'mixed',
        manyToManyKeyGroups: 0,
        rowMultiplicationGroups: 2,
        matchedRowPairs: 4,
      },
    })
  })

  it('treats blank key components as unmatched rather than matching empty strings', () => {
    const leftBlank = dataset([column('left-id', 'id')], [[''], ['A']])
    const rightBlank = dataset([column('right-id', 'id')], [[''], ['A']])
    const result = joinDatasets(leftBlank, rightBlank, options('full'))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid full join.')
    expect(result.dataset.rows).toEqual([['', ''], ['A', 'A'], ['', '']])
    expect(result.preview).toMatchObject({
      missingLeftKeyRows: 1,
      missingRightKeyRows: 1,
      unmatchedLeftRows: 1,
      unmatchedRightRows: 1,
      matchedRowPairs: 1,
      estimatedOutputRows: 3,
    })
  })

  it('supports composite keys and explicit trim/case normalization', () => {
    const leftComposite = dataset(
      [column('left-region', 'region'), column('left-id', 'id')],
      [[' North ', '001']],
    )
    const rightComposite = dataset(
      [column('right-region', 'region'), column('right-id', 'id')],
      [['north', '001']],
    )
    const keyMappings = [
      { leftColumnId: 'left-region', rightColumnId: 'right-region' },
      { leftColumnId: 'left-id', rightColumnId: 'right-id' },
    ]
    expect(joinDatasets(leftComposite, rightComposite, {
      joinType: 'inner',
      keyMappings,
      keyNormalization: 'exact',
    })).toMatchObject({ ok: true, preview: { matchedRowPairs: 0 } })
    expect(joinDatasets(leftComposite, rightComposite, {
      joinType: 'inner',
      keyMappings,
      keyNormalization: 'trim-case-insensitive',
    })).toMatchObject({ ok: true, preview: { matchedRowPairs: 1 } })
  })

  it('preserves source rows and reports both source-row references for each result', () => {
    const beforeLeft = structuredClone(left)
    const beforeRight = structuredClone(right)
    const result = joinDatasets(left, right, options('full'))
    expect(left).toEqual(beforeLeft)
    expect(right).toEqual(beforeRight)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid full join.')
    expect(result.rowSources).toEqual([
      { leftRowSource: 1, rightRowSource: 1 },
      { leftRowSource: 2, rightRowSource: null },
      { leftRowSource: null, rightRowSource: 2 },
    ])
  })

  it('applies user-selected conflict suffixes to overlapping columns', () => {
    const result = joinDatasets(left, right, {
      ...options('inner'),
      leftSuffix: '_old',
      rightSuffix: '_new',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid join.')
    expect(result.dataset.columns.map((item) => item.name)).toEqual(['id_old', 'name', 'id_new', 'city'])
    expect(result.dataset.columns.map((item) => item.id)).toEqual([
      'left:left-id', 'left:left-name', 'right:right-id', 'right:right-city',
    ])
  })

  it('allows explicit output-header renames in addition to conflict suffixes', () => {
    const result = joinDatasets(left, right, {
      ...options('inner'),
      columnNameOverrides: {
        'left:left-id': 'Customer ID',
        'right:right-id': 'Account ID',
      },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected a valid renamed join.')
    expect(result.dataset.columns.map((item) => item.name)).toEqual(['Customer ID', 'name', 'Account ID', 'city'])
  })

  it('rejects empty-header join keys and invalid runtime join options', () => {
    const emptyHeaderLeft = dataset([column('empty-header', '')], [['A']])
    const namedRight = dataset([column('right-id', 'id')], [['A']])
    expect(analyzeJoin(emptyHeaderLeft, namedRight, options('inner', 'empty-header', 'right-id'))).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'synthetic-key-column' })],
    })
    expect(analyzeJoin(left, right, { ...options('inner'), joinType: 'cross' } as unknown as JoinOptions)).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'invalid-join-type' })],
    })
    expect(analyzeJoin(left, right, { ...options('inner'), keyNormalization: 'lower' } as unknown as JoinOptions)).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'invalid-key-normalization' })],
    })
  })

  it('rejects missing, duplicate and synthetic key mappings', () => {
    expect(analyzeJoin(left, right, { joinType: 'inner', keyMappings: [] })).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'no-key-columns' })],
    })
    expect(analyzeJoin(left, right, {
      joinType: 'inner',
      keyMappings: [
        { leftColumnId: 'left-id', rightColumnId: 'right-id' },
        { leftColumnId: 'left-id', rightColumnId: 'right-city' },
      ],
    })).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'duplicate-left-key-column' })],
    })
    const syntheticLeft = dataset([column('synthetic', '', 1, true)], [['A']])
    const syntheticRight = dataset([column('right-id', 'id')], [['A']])
    expect(analyzeJoin(syntheticLeft, syntheticRight, options('inner', 'synthetic', 'right-id'))).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'synthetic-key-column' })],
    })
  })

  it('rejects output above the row limit before allocating joined rows', () => {
    const largeLeft = dataset([column('left-id', 'id')], new Array(500_001).fill(['A']))
    const emptyRight = dataset([column('right-id', 'id')], [])
    expect(joinDatasets(largeLeft, emptyRight, options('left'))).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'too-many-rows' })],
    })
  })

  it('reports output cell and column limits during preflight', () => {
    const columnsLeft = Array.from({ length: 100 }, (_, index) => column('left-' + index, 'left-' + index))
    const columnsRight = Array.from({ length: 100 }, (_, index) => column('right-' + index, 'right-' + index))
    const largeLeft = dataset(columnsLeft, new Array(250_000).fill(columnsLeft.map((_, index) => String(index))))
    const emptyRight = dataset(columnsRight, [])
    const cellLimited = analyzeJoin(largeLeft, emptyRight, options('left', 'left-0', 'right-0'))
    expect(cellLimited).toMatchObject({ ok: true, preview: { withinCellLimit: false, estimatedOutputRows: 250_000 } })
    expect(joinDatasets(largeLeft, emptyRight, options('left', 'left-0', 'right-0'))).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'too-many-cells' })],
    })

    const wideLeft = dataset(Array.from({ length: 8_193 }, (_, index) => column('wl-' + index, 'left-' + index)), [])
    const wideRight = dataset(Array.from({ length: 8_192 }, (_, index) => column('wr-' + index, 'right-' + index)), [])
    const columnLimited = analyzeJoin(wideLeft, wideRight, options('inner', 'wl-0', 'wr-0'))
    expect(columnLimited).toMatchObject({ ok: true, preview: { withinColumnLimit: false, outputColumns: 16_385 } })
    expect(joinDatasets(wideLeft, wideRight, options('inner', 'wl-0', 'wr-0'))).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ code: 'too-many-columns' })],
    })
  })
})
