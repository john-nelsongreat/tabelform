// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  handleMissingValuesOperationSchema,
  operationSchema,
  removeDuplicatesOperationSchema,
} from '../../../src/core/schemas/operations'

describe('removeDuplicatesOperationSchema', () => {
  it('accepts all columns keys with keep first and case-sensitive comparison', () => {
    const parsed = removeDuplicatesOperationSchema.parse({
      type: 'removeDuplicates',
      keys: { kind: 'all' },
      keep: 'first',
      caseSensitive: true,
      compareAfterTrim: false,
    })

    expect(parsed).toEqual({
      type: 'removeDuplicates',
      keys: { kind: 'all' },
      keep: 'first',
      caseSensitive: true,
      compareAfterTrim: false,
    })
  })

  it('accepts selected columns with keep last and trim-based comparison', () => {
    const parsed = removeDuplicatesOperationSchema.parse({
      type: 'removeDuplicates',
      keys: {
        kind: 'columns',
        columns: [
          { name: 'Name', occurrence: 1 },
          { name: 'Name', occurrence: 2 },
        ],
      },
      keep: 'last',
      caseSensitive: false,
      compareAfterTrim: true,
    })

    expect(parsed.keys).toEqual({
      kind: 'columns',
      columns: [
        { name: 'Name', occurrence: 1 },
        { name: 'Name', occurrence: 2 },
      ],
    })
    expect(parsed.keep).toBe('last')
  })

  it('rejects an unknown keep value', () => {
    const parsed = removeDuplicatesOperationSchema.safeParse({
      type: 'removeDuplicates',
      keys: { kind: 'all' },
      keep: 'middle',
      caseSensitive: true,
      compareAfterTrim: false,
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects a missing comparison flag', () => {
    const parsed = removeDuplicatesOperationSchema.safeParse({
      type: 'removeDuplicates',
      keys: { kind: 'all' },
      keep: 'first',
      caseSensitive: true,
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects an empty key column list', () => {
    const parsed = removeDuplicatesOperationSchema.safeParse({
      type: 'removeDuplicates',
      keys: { kind: 'columns', columns: [] },
      keep: 'first',
      caseSensitive: true,
      compareAfterTrim: false,
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects duplicate key columns', () => {
    const parsed = removeDuplicatesOperationSchema.safeParse({
      type: 'removeDuplicates',
      keys: { kind: 'columns', columns: [nameRef(), nameRef()] },
      keep: 'first',
      caseSensitive: true,
      compareAfterTrim: false,
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects a key column with occurrence 0', () => {
    const parsed = removeDuplicatesOperationSchema.safeParse({
      type: 'removeDuplicates',
      keys: { kind: 'columns', columns: [{ name: 'Name', occurrence: 0 }] },
      keep: 'first',
      caseSensitive: true,
      compareAfterTrim: false,
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects an unknown keys kind', () => {
    const parsed = removeDuplicatesOperationSchema.safeParse({
      type: 'removeDuplicates',
      keys: { kind: 'somewhere' },
      keep: 'first',
      caseSensitive: true,
      compareAfterTrim: false,
    })

    expect(parsed.success).toBe(false)
  })
})

describe('handleMissingValuesOperationSchema', () => {
  it('accepts dropping rows when any selected column is missing', () => {
    const parsed = handleMissingValuesOperationSchema.parse({
      type: 'handleMissingValues',
      action: { kind: 'dropRows', columns: [nameRef()], match: 'any' },
    })

    expect(parsed).toEqual({
      type: 'handleMissingValues',
      action: { kind: 'dropRows', columns: [nameRef()], match: 'any' },
    })
  })

  it('accepts dropping rows when all selected columns are missing', () => {
    const parsed = handleMissingValuesOperationSchema.parse({
      type: 'handleMissingValues',
      action: { kind: 'dropRows', columns: [nameRef()], match: 'all' },
    })

    expect(parsed.action).toEqual({ kind: 'dropRows', columns: [nameRef()], match: 'all' })
  })

  it('accepts filling selected columns with a literal value', () => {
    const parsed = handleMissingValuesOperationSchema.parse({
      type: 'handleMissingValues',
      action: { kind: 'fill', columns: [nameRef()], value: 'unknown' },
    })

    expect(parsed.action).toEqual({ kind: 'fill', columns: [nameRef()], value: 'unknown' })
  })

  it('accepts a 1000-character fill value and rejects 1001 characters', () => {
    const accept = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'fill', columns: [nameRef()], value: 'x'.repeat(1000) },
    })
    const reject = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'fill', columns: [nameRef()], value: 'x'.repeat(1001) },
    })

    expect(accept.success).toBe(true)
    expect(reject.success).toBe(false)
  })

  it('rejects an empty fill value', () => {
    const parsed = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'fill', columns: [nameRef()], value: '' },
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects an empty column list for both actions', () => {
    const drop = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'dropRows', columns: [], match: 'any' },
    })
    const fill = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'fill', columns: [], value: 'unknown' },
    })

    expect(drop.success).toBe(false)
    expect(fill.success).toBe(false)
  })

  it('rejects duplicate columns for both actions', () => {
    const drop = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'dropRows', columns: [nameRef(), nameRef()], match: 'any' },
    })
    const fill = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'fill', columns: [nameRef(), nameRef()], value: 'unknown' },
    })

    expect(drop.success).toBe(false)
    expect(fill.success).toBe(false)
  })

  it('rejects a column with occurrence 0', () => {
    const parsed = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'fill', columns: [{ name: 'Name', occurrence: 0 }], value: 'unknown' },
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects an unknown action kind', () => {
    const parsed = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'interpolate', columns: [nameRef()] },
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects an unknown match value', () => {
    const parsed = handleMissingValuesOperationSchema.safeParse({
      type: 'handleMissingValues',
      action: { kind: 'dropRows', columns: [nameRef()], match: 'some' },
    })

    expect(parsed.success).toBe(false)
  })
})

describe('operationSchema with the P5 members', () => {
  it('accepts removeDuplicates and handleMissingValues', () => {
    const duplicates = operationSchema.parse({
      type: 'removeDuplicates',
      keys: { kind: 'all' },
      keep: 'first',
      caseSensitive: true,
      compareAfterTrim: true,
    })
    const missing = operationSchema.parse({
      type: 'handleMissingValues',
      action: { kind: 'fill', columns: [nameRef()], value: '0' },
    })

    expect(duplicates.type).toBe('removeDuplicates')
    expect(missing.type).toBe('handleMissingValues')
  })

  it('still rejects an unknown operation type', () => {
    expect(operationSchema.safeParse({ type: 'remove-duplicates' }).success).toBe(false)
  })
})

function nameRef() {
  return { name: 'Name', occurrence: 1 }
}
