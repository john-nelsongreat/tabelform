// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applyOperations, previewStep } from '../../../src/core/operations/applyOperations'
import type { ApplyOperationsResult, OperationErrorCode } from '../../../src/core/operations/types'
import type { Operation } from '../../../src/core/schemas/operations'
import type { Dataset } from '../../../src/core/types'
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

function trimColumns(name: string, occurrence: number): Operation {
  return { type: 'trim', scope: { kind: 'columns', columns: [{ name, occurrence }] } }
}

function failureOf(
  result: ApplyOperationsResult,
): Extract<ApplyOperationsResult, { ok: false }> {
  if (result.ok) throw new Error('expected applyOperations to fail')
  return result
}

describe('applyOperations', () => {
  it('returns the imported dataset unchanged when there are no steps', () => {
    const imported = freezeDataset(importFixtureDataset('customers-clean.csv'))

    const result = successfulResult(applyOperations(imported, []))

    expect(result.dataset).toEqual(imported)
    expect(result.rowSources).toEqual([1, 2, 3])
    expect(result.steps).toEqual([])
    expect(result.cumulative).toEqual({ rowsRemoved: 0, valuesChanged: 0, columnsAffected: [] })
  })

  it('completes a chained recipe and compares cumulative figures with the imported dataset', () => {
    const imported = freezeDataset(importFixtureDataset('empty-rows-variants.csv'))

    const result = successfulResult(applyOperations(imported, [trimAll, removeEmptyRows]))

    expect(result.steps).toHaveLength(2)
    expect(result.steps[0]?.type).toBe('trim')
    expect(result.steps[0]?.valuesChanged).toBe(3)
    expect(result.steps[1]).toMatchObject({
      type: 'removeEmptyRows',
      rowsIn: 7,
      rowsOut: 3,
      rowsRemoved: 4,
      valuesChanged: 0,
    })
    expect(result.cumulative).toEqual({ rowsRemoved: 4, valuesChanged: 0, columnsAffected: [] })
    expect(result.rowSources).toEqual([5, 6, 7])
  })

  it('counts cumulative changes for surviving rows rather than summing steps', () => {
    const imported = freezeDataset(importFixtureDataset('whitespace-variants.csv'))

    const result = successfulResult(applyOperations(imported, [trimAll, removeEmptyRows]))

    expect(result.steps[0]?.valuesChanged).toBe(9)
    expect(result.steps[1]?.valuesChanged).toBe(0)
    expect(result.cumulative).toEqual({
      rowsRemoved: 0,
      valuesChanged: 9,
      columnsAffected: ['col1', 'col2', 'col3'],
    })
  })

  it('keeps rowSources aligned with the imported record indexes after removals', () => {
    const imported = freezeDataset(
      makeDataset(
        [column('col1', 'value')],
        [['keep 1'], [''], ['keep 2'], ['  '], ['keep 3']],
      ),
    )

    const result = successfulResult(applyOperations(imported, [removeEmptyRows]))

    expect(result.rowSources).toEqual([1, 3, 5])
    expect(result.dataset.rows).toEqual([['keep 1'], ['keep 2'], ['keep 3']])
    expect(reportAt(result, 0).examples.removedRows).toEqual([
      { rowSource: 2, cells: [''] },
      { rowSource: 4, cells: ['  '] },
    ])
  })

  it('recomputes the remaining recipe from the imported dataset, matching a fresh run', () => {
    const imported = freezeDataset(
      makeDataset(
        [column('col1', 'a'), column('col2', 'b')],
        [
          [' x ', ' y '],
          ['  ', '\t'],
          [' a ', ' b '],
        ],
      ),
    )
    const both = successfulResult(applyOperations(imported, [trimAll, removeEmptyRows]))
    const trimOnly = successfulResult(applyOperations(imported, [trimAll]))
    const removeOnly = successfulResult(applyOperations(imported, [removeEmptyRows]))

    const afterRemovingTrim = successfulResult(applyOperations(imported, [removeEmptyRows]))
    const afterRemovingRemove = successfulResult(applyOperations(imported, [trimAll]))

    expect(afterRemovingTrim).toEqual(removeOnly)
    expect(afterRemovingRemove).toEqual(trimOnly)
    // Recomputation starts from the imported data: rowsIn is 3, not the 2 rows left after removal.
    expect(reportAt(afterRemovingTrim, 0).rowsIn).toBe(3)
    expect(reportAt(afterRemovingRemove, 0).rowsIn).toBe(3)
    expect(both).not.toEqual(trimOnly)
    expect(both).not.toEqual(removeOnly)
  })

  it('is deterministic and never mutates a frozen dataset', () => {
    const imported = freezeDataset(importFixtureDataset('whitespace-variants.csv'))
    const snapshot = structuredClone(imported)

    const first = successfulResult(applyOperations(imported, [trimAll, removeEmptyRows]))
    const second = successfulResult(applyOperations(imported, [trimAll, removeEmptyRows]))

    expect(second).toEqual(first)
    expect(imported).toEqual(snapshot)
  })

  describe('validation', () => {
    const regular = freezeDataset(
      makeDataset(
        [column('col1', 'id'), column('col2', 'name')],
        [[' 1 ', ' Ada ']],
      ),
    )
    const unnamed = freezeDataset(
      makeDataset(
        [column('col1', ''), column('col2', 'id')],
        [[' Ada ', '1']],
      ),
    )
    const synthetic = freezeDataset(
      makeDataset(
        [column('col1', 'id'), column('col2', 'extra', 1, true)],
        [['1', 'x']],
      ),
    )

    const invalidCases: Array<{
      name: string
      dataset: Dataset
      operation: Operation
      code: OperationErrorCode
      messageIncludes: string
    }> = [
      {
        name: 'unknown column',
        dataset: regular,
        operation: trimColumns('city', 1),
        code: 'unknown-column',
        messageIncludes: 'does not exist',
      },
      {
        name: 'wrong occurrence',
        dataset: regular,
        operation: trimColumns('name', 2),
        code: 'unknown-column',
        messageIncludes: 'occurrence 2',
      },
      {
        name: 'unnamed column',
        dataset: unnamed,
        operation: trimColumns('', 1),
        code: 'unnamed-column',
        messageIncludes: 'header name',
      },
      {
        name: 'synthetic column',
        dataset: synthetic,
        operation: trimColumns('extra', 1),
        code: 'synthetic-column',
        messageIncludes: 'synthetic',
      },
      {
        name: 'empty column list',
        dataset: regular,
        operation: { type: 'trim', scope: { kind: 'columns', columns: [] } },
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'duplicate column references',
        dataset: regular,
        operation: {
          type: 'trim',
          scope: {
            kind: 'columns',
            columns: [
              { name: 'id', occurrence: 1 },
              { name: 'id', occurrence: 1 },
            ],
          },
        },
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'occurrence zero',
        dataset: regular,
        operation: trimColumns('id', 0),
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'unknown operation type',
        dataset: regular,
        operation: { type: 'sort' } as unknown as Operation,
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
    ]

    for (const invalid of invalidCases) {
      it(`rejects ${invalid.name} without applying anything`, () => {
        const result = applyOperations(invalid.dataset, [invalid.operation])

        expect(result.ok).toBe(false)
        const failure = failureOf(result)
        expect(failure.errors).toHaveLength(1)
        expect(failure.errors[0]?.stepIndex).toBe(0)
        expect(failure.errors[0]?.code).toBe(invalid.code)
        expect(failure.errors[0]?.message).toContain('Step 1')
        expect(failure.errors[0]?.message).toContain(invalid.messageIncludes)
        expect(failure).not.toHaveProperty('dataset')
        expect(failure).not.toHaveProperty('rowSources')
        expect(failure).not.toHaveProperty('steps')
      })
    }

    it('rejects an invalid later step before applying an earlier valid step', () => {
      const result = applyOperations(regular, [trimAll, trimColumns('city', 1)])

      const failure = failureOf(result)
      expect(failure.errors.map((error) => error.stepIndex)).toEqual([1])
      expect(failure.errors[0]?.message).toContain('Step 2')
      expect(failure).not.toHaveProperty('dataset')
    })

    it('reports every invalid step in order', () => {
      const result = applyOperations(regular, [
        trimColumns('city', 1),
        trimAll,
        trimColumns('country', 1),
      ])

      const failure = failureOf(result)
      expect(failure.errors.map((error) => [error.stepIndex, error.code])).toEqual([
        [0, 'unknown-column'],
        [2, 'unknown-column'],
      ])
    })
  })

  describe('previewStep', () => {
    const imported = freezeDataset(importFixtureDataset('empty-rows-variants.csv'))
    const trimNameOnly = trimColumns('name', 1)

    it('equals the last step of applying the appended recipe', () => {
      const cases: Array<{ existing: Operation[]; candidate: Operation }> = [
        { existing: [], candidate: trimAll },
        { existing: [trimAll], candidate: removeEmptyRows },
        { existing: [trimNameOnly], candidate: trimAll },
        { existing: [trimAll, removeEmptyRows], candidate: trimNameOnly },
      ]

      for (const { existing, candidate } of cases) {
        const preview = previewStep(imported, existing, candidate)

        expect(preview.ok).toBe(true)
        if (!preview.ok) continue
        const applied = successfulResult(applyOperations(imported, [...existing, candidate]))
        expect(preview.step).toEqual(applied.steps[applied.steps.length - 1])
      }
    })

    it('never mutates the dataset and can be called repeatedly', () => {
      const snapshot = structuredClone(imported)

      const first = previewStep(imported, [trimAll], removeEmptyRows)
      const second = previewStep(imported, [trimAll], removeEmptyRows)

      expect(second).toEqual(first)
      expect(imported).toEqual(snapshot)
    })

    it('reports invalid candidates against their appended step index', () => {
      const preview = previewStep(imported, [trimAll], trimColumns('missing', 1))

      expect(preview.ok).toBe(false)
      if (!preview.ok) {
        expect(preview.errors.map((error) => [error.stepIndex, error.code])).toEqual([
          [1, 'unknown-column'],
        ])
      }
      expect(preview).not.toHaveProperty('step')
    })

    it('reports an invalid existing recipe without pretending the preview succeeded', () => {
      const preview = previewStep(imported, [trimColumns('missing', 1)], trimAll)

      expect(preview.ok).toBe(false)
      if (!preview.ok) {
        expect(preview.errors.map((error) => [error.stepIndex, error.code])).toEqual([
          [0, 'unknown-column'],
        ])
      }
    })
  })

  it('returns structured-clone-safe plain data for success and failure', () => {
    const imported = freezeDataset(importFixtureDataset('empty-rows-variants.csv'))
    const success = applyOperations(imported, [trimAll, removeEmptyRows])
    const failure = applyOperations(imported, [trimColumns('missing', 1)])

    expect(structuredClone(success)).toEqual(success)
    expect(JSON.parse(JSON.stringify(success))).toEqual(success)
    expect(structuredClone(failure)).toEqual(failure)
    expect(JSON.parse(JSON.stringify(failure))).toEqual(failure)
  })
})


describe('B8.1 advanced filtering, stable sorting and conditional transformations', () => {
  const dataset = freezeDataset(makeDataset(
    [column('id', 'id'), column('amount', 'amount'), column('name', 'name')],
    [['a', '10', 'Ada'], ['b', '', 'Grace'], ['c', '2', 'ada'], ['d', '10', 'Alan']],
  ))

  it('filters with explicit numeric comparisons and preserves source row lineage', () => {
    const result = successfulResult(applyOperations(dataset, [{
      type: 'filterRows',
      conditions: [{ column: { name: 'amount', occurrence: 1 }, condition: { kind: 'greater-than', value: '2', dataType: 'number' } }],
      match: 'all',
      keepMatches: true,
    }]))
    expect(result.dataset.rows.map((row) => row[0])).toEqual(['a', 'd'])
    expect(result.rowSources).toEqual([1, 4])
    expect(result.steps[0]).toMatchObject({ type: 'filterRows', rowsRemoved: 2, rowsOut: 2 })
  })

  it('sorts by multiple typed keys stably and applies explicit empty placement', () => {
    const result = successfulResult(applyOperations(dataset, [{
      type: 'sortRows',
      keys: [
        { column: { name: 'amount', occurrence: 1 }, direction: 'ascending', dataType: 'number', empty: 'last' },
        { column: { name: 'id', occurrence: 1 }, direction: 'descending', dataType: 'text' },
      ],
    }]))
    expect(result.dataset.rows.map((row) => row[0])).toEqual(['c', 'd', 'a', 'b'])
    expect(result.rowSources).toEqual([3, 4, 1, 2])
    expect(result.steps[0]).toMatchObject({ type: 'sortRows', rowsIn: 4, rowsOut: 4 })
  })

  it('conditionally transforms matching cells without mutating imported data', () => {
    const before = structuredClone(dataset)
    const preview = previewStep(dataset, [], {
      type: 'conditionalTransform',
      column: { name: 'name', occurrence: 1 },
      condition: { kind: 'equals', value: 'ada', caseSensitive: false },
      action: { kind: 'set-value', value: 'Ada Lovelace' },
    })
    expect(preview.ok).toBe(true)
    const result = successfulResult(applyOperations(dataset, [{
      type: 'conditionalTransform',
      column: { name: 'name', occurrence: 1 },
      condition: { kind: 'equals', value: 'ada', caseSensitive: false },
      action: { kind: 'set-value', value: 'Ada Lovelace' },
    }]))
    expect(result.dataset.rows.map((row) => row[2])).toEqual(['Ada Lovelace', 'Grace', 'Ada Lovelace', 'Alan'])
    expect(result.steps[0]).toMatchObject({ type: 'conditionalTransform', valuesChanged: 2 })
    expect(dataset).toEqual(before)
  })

  it('rejects unknown columns and malformed typed comparisons before any step applies', () => {
    const result = applyOperations(dataset, [
      { type: 'trim', scope: { kind: 'all' } },
      { type: 'filterRows', conditions: [{ column: { name: 'missing', occurrence: 1 }, condition: { kind: 'equals', value: 'x' } }], match: 'all', keepMatches: true },
    ])
    expect(result).toMatchObject({ ok: false, errors: [{ stepIndex: 1, code: 'unknown-column' }] })
    const malformed = applyOperations(dataset, [{
      type: 'sortRows',
      keys: [{ column: { name: 'id', occurrence: 1 }, direction: 'sideways' }],
    } as unknown as Operation])
    expect(malformed).toMatchObject({ ok: false, errors: [{ code: 'invalid-operation' }] })
  })

  it('combines multiple filter predicates with explicit AND and OR semantics, including repeated columns', () => {
    const all = successfulResult(applyOperations(dataset, [{
      type: 'filterRows',
      conditions: [
        { column: { name: 'amount', occurrence: 1 }, condition: { kind: 'greater-than', value: '5', dataType: 'number' } },
        { column: { name: 'name', occurrence: 1 }, condition: { kind: 'equals', value: 'ada', caseSensitive: false } },
      ],
      match: 'all',
      keepMatches: true,
    }]))
    expect(all.dataset.rows.map((row) => row[0])).toEqual(['a'])

    const any = successfulResult(applyOperations(dataset, [{
      type: 'filterRows',
      conditions: [
        { column: { name: 'amount', occurrence: 1 }, condition: { kind: 'greater-than', value: '5', dataType: 'number' } },
        { column: { name: 'name', occurrence: 1 }, condition: { kind: 'equals', value: 'ada', caseSensitive: false } },
      ],
      match: 'any',
      keepMatches: true,
    }]))
    expect(any.dataset.rows.map((row) => row[0])).toEqual(['a', 'c', 'd'])

    const sameColumn = successfulResult(applyOperations(dataset, [{
      type: 'filterRows',
      conditions: [
        { column: { name: 'amount', occurrence: 1 }, condition: { kind: 'greater-or-equal', value: '2', dataType: 'number' } },
        { column: { name: 'amount', occurrence: 1 }, condition: { kind: 'less-or-equal', value: '10', dataType: 'number' } },
      ],
      match: 'all',
      keepMatches: true,
    }]))
    expect(sameColumn.dataset.rows.map((row) => row[0])).toEqual(['a', 'c', 'd'])
  })


  it('handles invalid numeric values, empty cells and deterministic en-US text comparisons', () => {
    const data = freezeDataset(makeDataset(
      [column('id', 'id'), column('amount', 'amount'), column('label', 'label')],
      [['a', '2', 'I'], ['b', 'bad', 'İ'], ['c', '', 'i'], ['d', '10', 'i'], ['e', '2', 'I']],
    ))
    const sorted = successfulResult(applyOperations(data, [{
      type: 'sortRows',
      keys: [
        { column: { name: 'amount', occurrence: 1 }, direction: 'descending', dataType: 'number', empty: 'last' },
        { column: { name: 'label', occurrence: 1 }, direction: 'ascending', dataType: 'text', caseSensitive: false },
      ],
    }]))
    expect(sorted.dataset.rows.map((row) => row[0])).toEqual(['d', 'a', 'e', 'c', 'b'])
    const filtered = successfulResult(applyOperations(data, [{
      type: 'filterRows',
      conditions: [{ column: { name: 'label', occurrence: 1 }, condition: { kind: 'equals', value: 'i', caseSensitive: false } }],
      match: 'all',
      keepMatches: true,
    }]))
    expect(filtered.dataset.rows.map((row) => row[0])).toEqual(['a', 'c', 'd', 'e'])
  })

  it('uses strict typed date and boolean comparisons without locale-dependent coercion', () => {
    const data = freezeDataset(makeDataset(
      [column('id', 'id'), column('date', 'date'), column('active', 'active')],
      [['a', '2026-01-02', 'true'], ['b', '2026-02-31', 'true'], ['c', '2025-12-31', 'false']],
    ))
    const filtered = successfulResult(applyOperations(data, [{
      type: 'filterRows',
      conditions: [
        { column: { name: 'date', occurrence: 1 }, condition: { kind: 'greater-or-equal', value: '2026-01-01', dataType: 'date' } },
        { column: { name: 'active', occurrence: 1 }, condition: { kind: 'equals', value: 'true', dataType: 'boolean' } },
      ],
      match: 'all',
      keepMatches: true,
    }]))
    expect(filtered.dataset.rows.map((row) => row[0])).toEqual(['a'])
  })

  it('sorts a 20,000-row dataset deterministically without losing or duplicating row lineage', () => {
    const rows = Array.from({ length: 20_000 }, (_, index) => [
      'row-' + index,
      index % 13 === 0 ? '' : index % 17 === 0 ? 'invalid' : String(index % 97),
      index % 2 === 0 ? 'alpha' : 'Beta',
    ])
    const large = freezeDataset(makeDataset(
      [column('id', 'id'), column('amount', 'amount'), column('group', 'group')],
      rows,
    ))
    const result = successfulResult(applyOperations(large, [{
      type: 'sortRows',
      keys: [
        { column: { name: 'amount', occurrence: 1 }, direction: 'ascending', dataType: 'number', empty: 'last' },
        { column: { name: 'group', occurrence: 1 }, direction: 'ascending', dataType: 'text', caseSensitive: false },
      ],
    }]))
    expect(result.dataset.rows).toHaveLength(20_000)
    expect(new Set(result.rowSources).size).toBe(20_000)
    expect([...result.rowSources].sort((left, right) => left - right)).toEqual(Array.from({ length: 20_000 }, (_, index) => index + 1))
  })

})

describe('B8.2 calculated columns', () => {
  const dataset = freezeDataset(makeDataset(
    [column('id', 'id'), column('amount', 'amount'), column('name', 'name')],
    [['1', '10', 'Ada'], ['2', '', 'Bob'], ['3', '2', 'Cy'], ['4', '10', 'Dee']],
  ))
  it('adds a typed calculated column and supports later steps referencing it', () => {
    const result = successfulResult(applyOperations(dataset, [
      { type: 'addCalculatedColumn', name: 'Double amount', expression: 'ROUND(NUMBER(COL("amount")) * 2, 2)' },
      { type: 'addCalculatedColumn', name: 'Tax', expression: 'NUMBER(COL("Double amount")) * 0.1' },
    ]))
    expect(result.dataset.columns.map((column) => column.name)).toEqual(['id', 'amount', 'name', 'Double amount', 'Tax'])
    expect(result.dataset.rows.map((row) => row.slice(3))).toEqual([['20', '2'], ['', ''], ['4', '0.4'], ['20', '2']])
    expect(result.rowSources).toEqual([1, 2, 3, 4])
    expect(result.steps.map((step) => step.columnsAdded)).toEqual([1, 1])
    expect(result.cumulative.columnsAdded).toBe(2)
    expect(result.cumulative.columnsAffected).toEqual(['derived-double-amount', 'derived-tax'])
  })

  it('records row-level calculation errors and leaves failed calculated cells blank', () => {
    const result = successfulResult(applyOperations(dataset, [{
      type: 'addCalculatedColumn',
      name: 'Division',
      expression: 'NUMBER(COL("amount")) / 0',
    }]))
    expect(result.dataset.rows.map((row) => row[3])).toEqual(['', '', '', ''])
    expect(result.steps[0]).toMatchObject({
      type: 'addCalculatedColumn',
      calculationErrorCount: 3,
      calculationErrors: [
        { rowSource: 1, columnName: 'Division', code: 'divide-by-zero' },
        { rowSource: 3, columnName: 'Division', code: 'divide-by-zero' },
        { rowSource: 4, columnName: 'Division', code: 'divide-by-zero' },
      ],
    })
  })

  it('rejects duplicate output names and unknown expression columns before applying any step', () => {
    const duplicate = applyOperations(dataset, [{ type: 'addCalculatedColumn', name: 'AMOUNT', expression: '1 + 1' }])
    expect(duplicate).toMatchObject({ ok: false, errors: [{ code: 'duplicate-column-name' }] })
    const unknown = applyOperations(dataset, [{ type: 'addCalculatedColumn', name: 'New', expression: 'NUMBER(COL("Missing"))' }])
    expect(unknown).toMatchObject({ ok: false, errors: [{ code: 'invalid-expression', message: expect.stringContaining('does not exist') }] })
  })

  it('keeps imported data immutable while previewing a calculated column', () => {
    const before = structuredClone(dataset)
    const preview = previewStep(dataset, [], {
      type: 'addCalculatedColumn',
      name: 'Label',
      expression: 'CONCAT(COL("name"), "!")',
    })
    expect(preview.ok).toBe(true)
    expect(dataset).toEqual(before)
  })
})
