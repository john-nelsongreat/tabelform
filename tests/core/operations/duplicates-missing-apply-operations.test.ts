// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applyOperations, previewStep } from '../../../src/core/operations/applyOperations'
import type { ApplyOperationsResult, OperationErrorCode } from '../../../src/core/operations/types'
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

function dedupeAll(keep: 'first' | 'last' = 'first'): Operation {
  return {
    type: 'removeDuplicates',
    keys: { kind: 'all' },
    keep,
    caseSensitive: true,
    compareAfterTrim: false,
  }
}

function dedupeByName(
  caseSensitive = true,
  compareAfterTrim = false,
  keep: 'first' | 'last' = 'first',
): Operation {
  return {
    type: 'removeDuplicates',
    keys: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] },
    keep,
    caseSensitive,
    compareAfterTrim,
  }
}

function dropRows(match: 'any' | 'all', ...names: string[]): Operation {
  return {
    type: 'handleMissingValues',
    action: {
      kind: 'dropRows',
      columns: names.map((name) => ({ name, occurrence: 1 })),
      match,
    },
  }
}

function fill(value: string, ...names: string[]): Operation {
  return {
    type: 'handleMissingValues',
    action: {
      kind: 'fill',
      columns: names.map((name) => ({ name, occurrence: 1 })),
      value,
    },
  }
}

function failureOf(
  result: ApplyOperationsResult,
): Extract<ApplyOperationsResult, { ok: false }> {
  if (result.ok) throw new Error('expected applyOperations to fail')
  return result
}

describe('duplicates and missing values in applyOperations', () => {
  it('runs trim before dedupe and recomputes cumulative figures from surviving rows', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const withoutTrimComparison = successfulResult(
      applyOperations(imported, [trimAll, dedupeByName()]),
    )
    const withTrimComparison = successfulResult(
      applyOperations(imported, [trimAll, dedupeByName(true, true)]),
    )

    expect(withoutTrimComparison.steps[0]?.valuesChanged).toBe(1)
    expect(withoutTrimComparison.steps[1]).toMatchObject({
      type: 'removeDuplicates',
      rowsIn: 11,
      rowsOut: 4,
      rowsRemoved: 7,
      valuesChanged: 0,
      columnsAffected: ['col2'],
    })
    expect(withoutTrimComparison.rowSources).toEqual([1, 3, 6, 8])
    expect(withoutTrimComparison.cumulative).toEqual({
      rowsRemoved: 7,
      valuesChanged: 0,
      columnsAffected: [],
    })
    expect(withTrimComparison.steps[1]).toEqual(withoutTrimComparison.steps[1])
  })

  it('runs dedupe before fill so only surviving rows can be filled', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [dedupeByName(), fill('unknown', 'left')]),
    )

    expect(result.rowSources).toEqual([1, 3, 4, 6, 8])
    expect(result.steps[1]).toMatchObject({
      type: 'handleMissingValues',
      rowsIn: 5,
      rowsOut: 5,
      rowsRemoved: 0,
      valuesChanged: 1,
      columnsAffected: ['col4'],
    })
    expect(result.steps[1]).not.toHaveProperty('notes')
    expect(result.dataset.rows[4]).toEqual(['', '', '', 'unknown', ''])
    expect(result.cumulative).toEqual({
      rowsRemoved: 6,
      valuesChanged: 1,
      columnsAffected: ['col4'],
    })
  })

  it('runs fill before dedupe and keeps the filled value in a surviving row', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const result = successfulResult(
      applyOperations(imported, [fill('missing', 'name'), dedupeByName()]),
    )

    expect(result.steps[0]).toMatchObject({
      type: 'handleMissingValues',
      valuesChanged: 2,
      columnsAffected: ['col2'],
    })
    expect(result.steps[1]).toMatchObject({
      type: 'removeDuplicates',
      rowsIn: 11,
      rowsOut: 5,
      rowsRemoved: 6,
      valuesChanged: 0,
      columnsAffected: ['col2'],
    })
    expect(result.rowSources).toEqual([1, 3, 4, 6, 8])
    expect(result.dataset.rows[4]).toEqual(['', 'missing', '', '', ''])
    expect(result.cumulative).toEqual({
      rowsRemoved: 6,
      valuesChanged: 1,
      columnsAffected: ['col2'],
    })
  })

  it('makes trim-then-missing differ from missing alone when whitespace becomes empty', () => {
    const imported = freezeDataset(importFixtureDataset('missing-variants.csv'))

    const missingAlone = successfulResult(applyOperations(imported, [dropRows('any', 'note')]))
    const trimThenMissing = successfulResult(
      applyOperations(imported, [trimAll, dropRows('any', 'note')]),
    )

    expect(missingAlone.rowSources).toEqual([3, 6, 7, 8, 9])
    expect(trimThenMissing.steps[0]?.valuesChanged).toBe(5)
    expect(trimThenMissing.steps[1]).toMatchObject({
      type: 'handleMissingValues',
      rowsIn: 10,
      rowsOut: 3,
      rowsRemoved: 7,
      valuesChanged: 0,
      columnsAffected: ['col4'],
    })
    expect(trimThenMissing.steps[1]).not.toHaveProperty('notes')
    expect(trimThenMissing.rowSources).toEqual([6, 7, 8])
    expect(trimThenMissing.cumulative).toEqual({
      rowsRemoved: 7,
      valuesChanged: 1,
      columnsAffected: ['col3'],
    })
  })

  it('recomputes the remaining recipe from the imported dataset, matching a fresh run', () => {
    const imported = freezeDataset(importFixtureDataset('duplicates-variants.csv'))

    const both = successfulResult(
      applyOperations(imported, [dedupeByName(), fill('unknown', 'left')]),
    )
    const fillOnly = successfulResult(applyOperations(imported, [fill('unknown', 'left')]))

    const afterRemovingDedupe = successfulResult(
      applyOperations(imported, [fill('unknown', 'left')]),
    )
    const afterRemovingFill = successfulResult(
      applyOperations(imported, [dedupeByName()]),
    )

    expect(afterRemovingDedupe).toEqual(fillOnly)
    expect(afterRemovingFill).toEqual(successfulResult(applyOperations(imported, [dedupeByName()])))
    // Recomputation starts from all 11 imported rows, not the 5 rows left after dedupe.
    expect(reportAt(afterRemovingDedupe, 0).rowsIn).toBe(11)
    expect(reportAt(both, 1).rowsIn).toBe(5)
    expect(both).not.toEqual(fillOnly)
  })

  it('equals the last step of applying the appended recipe for every P5 mode', () => {
    const duplicates = freezeDataset(importFixtureDataset('duplicates-variants.csv'))
    const missing = freezeDataset(importFixtureDataset('missing-variants.csv'))

    const cases: Array<{
      dataset: typeof duplicates
      existing: Operation[]
      candidate: Operation
    }> = [
      { dataset: duplicates, existing: [], candidate: dedupeAll() },
      { dataset: duplicates, existing: [], candidate: dedupeAll('last') },
      { dataset: duplicates, existing: [trimAll], candidate: dedupeByName() },
      { dataset: duplicates, existing: [trimAll], candidate: dedupeByName(false, true) },
      { dataset: missing, existing: [], candidate: dropRows('any', 'email') },
      { dataset: missing, existing: [trimAll], candidate: dropRows('all', 'name', 'email') },
      { dataset: missing, existing: [], candidate: fill('unknown', 'email') },
      { dataset: missing, existing: [], candidate: fill('00', 'name', 'email', 'note') },
    ]

    for (const { dataset, existing, candidate } of cases) {
      const preview = previewStep(dataset, existing, candidate)
      expect(preview.ok).toBe(true)
      if (!preview.ok) continue
      const applied = successfulResult(applyOperations(dataset, [...existing, candidate]))
      expect(preview.step).toEqual(applied.steps[applied.steps.length - 1])
    }
  })

  describe('validation', () => {
    const regular = freezeDataset(
      makeDataset(
        [column('col1', 'id'), column('col2', 'name')],
        [['1', ''], ['2', 'Ada'], ['3', 'Ada']],
      ),
    )
    const unnamed = freezeDataset(
      makeDataset(
        [column('col1', ''), column('col2', 'id')],
        [['Ada', '1']],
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
      dataset: typeof regular
      operation: Operation
      code: OperationErrorCode
      messageIncludes: string
    }> = [
      {
        name: 'dedupe with an unknown column',
        dataset: regular,
        operation: {
          type: 'removeDuplicates',
          keys: { kind: 'columns', columns: [{ name: 'city', occurrence: 1 }] },
          keep: 'first',
          caseSensitive: true,
          compareAfterTrim: false,
        },
        code: 'unknown-column',
        messageIncludes: 'does not exist',
      },
      {
        name: 'dedupe by an unnamed column',
        dataset: unnamed,
        operation: {
          type: 'removeDuplicates',
          keys: { kind: 'columns', columns: [{ name: '', occurrence: 1 }] },
          keep: 'first',
          caseSensitive: true,
          compareAfterTrim: false,
        },
        code: 'unnamed-column',
        messageIncludes: 'header name',
      },
      {
        name: 'dedupe by a synthetic column name',
        dataset: synthetic,
        operation: {
          type: 'removeDuplicates',
          keys: { kind: 'columns', columns: [{ name: 'extra', occurrence: 1 }] },
          keep: 'first',
          caseSensitive: true,
          compareAfterTrim: false,
        },
        code: 'synthetic-column',
        messageIncludes: 'synthetic',
      },
      {
        name: 'dedupe with an unknown keep value',
        dataset: regular,
        operation: {
          type: 'removeDuplicates',
          keys: { kind: 'all' },
          keep: 'middle',
          caseSensitive: true,
          compareAfterTrim: false,
        } as unknown as Operation,
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'dedupe with an empty key list',
        dataset: regular,
        operation: {
          type: 'removeDuplicates',
          keys: { kind: 'columns', columns: [] },
          keep: 'first',
          caseSensitive: true,
          compareAfterTrim: false,
        },
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'missing-value drop with an unknown column',
        dataset: regular,
        operation: dropRows('any', 'city'),
        code: 'unknown-column',
        messageIncludes: 'does not exist',
      },
      {
        name: 'missing-value fill with an unnamed column',
        dataset: unnamed,
        operation: {
          type: 'handleMissingValues',
          action: { kind: 'fill', columns: [{ name: '', occurrence: 1 }], value: 'x' },
        },
        code: 'unnamed-column',
        messageIncludes: 'header name',
      },
      {
        name: 'missing-value fill with an empty value',
        dataset: regular,
        operation: {
          type: 'handleMissingValues',
          action: {
            kind: 'fill',
            columns: [{ name: 'id', occurrence: 1 }],
            value: '',
          },
        },
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'missing-value fill with a 1001-character value',
        dataset: regular,
        operation: {
          type: 'handleMissingValues',
          action: {
            kind: 'fill',
            columns: [{ name: 'id', occurrence: 1 }],
            value: 'x'.repeat(1001),
          },
        },
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'missing-value action with occurrence zero',
        dataset: regular,
        operation: {
          type: 'handleMissingValues',
          action: {
            kind: 'dropRows',
            columns: [{ name: 'id', occurrence: 0 }],
            match: 'any',
          },
        },
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'missing-value action with an unknown kind',
        dataset: regular,
        operation: {
          type: 'handleMissingValues',
          action: { kind: 'interpolate', columns: [{ name: 'id', occurrence: 1 }] },
        } as unknown as Operation,
        code: 'invalid-operation',
        messageIncludes: 'Step 1',
      },
      {
        name: 'missing-value drop with an unknown match value',
        dataset: regular,
        operation: {
          type: 'handleMissingValues',
          action: {
            kind: 'dropRows',
            columns: [{ name: 'id', occurrence: 1 }],
            match: 'some',
          },
        } as unknown as Operation,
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
        expect(failure).not.toHaveProperty('steps')
      })
    }

    it('rejects an invalid later step before applying an earlier valid step', () => {
      const result = applyOperations(regular, [
        trimAll,
        dedupeByName(),
        dropRows('any', 'city'),
      ])

      const failure = failureOf(result)
      expect(failure.errors.map((error) => [error.stepIndex, error.code])).toEqual([
        [2, 'unknown-column'],
      ])
      expect(failure).not.toHaveProperty('dataset')
    })

    it('reports every invalid P5 step in order', () => {
      const result = applyOperations(regular, [
        dropRows('any', 'city'),
        trimAll,
        {
          type: 'removeDuplicates',
          keys: { kind: 'columns', columns: [{ name: 'country', occurrence: 1 }] },
          keep: 'first',
          caseSensitive: true,
          compareAfterTrim: false,
        },
      ])

      const failure = failureOf(result)
      expect(failure.errors.map((error) => [error.stepIndex, error.code])).toEqual([
        [0, 'unknown-column'],
        [2, 'unknown-column'],
      ])
    })

    it('previews an invalid candidate against its appended step index', () => {
      const preview = previewStep(regular, [trimAll], fill('x', 'city'))

      expect(preview.ok).toBe(false)
      if (!preview.ok) {
        expect(preview.errors.map((error) => [error.stepIndex, error.code])).toEqual([
          [1, 'unknown-column'],
        ])
      }
      expect(preview).not.toHaveProperty('step')
    })
  })
})
