// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  columnRefSchema,
  operationSchema,
  trimOperationSchema,
} from '../../../src/core/schemas/operations'

describe('columnRefSchema', () => {
  it('accepts a column name and a 1-based occurrence', () => {
    const parsed = columnRefSchema.parse({ name: 'Name', occurrence: 2 })

    expect(parsed).toEqual({ name: 'Name', occurrence: 2 })
  })

  it('rejects an empty name', () => {
    expect(columnRefSchema.safeParse({ name: '', occurrence: 1 }).success).toBe(false)
  })

  it('rejects an occurrence below 1', () => {
    expect(columnRefSchema.safeParse({ name: 'Name', occurrence: 0 }).success).toBe(false)
  })

  it('rejects a fractional occurrence', () => {
    expect(columnRefSchema.safeParse({ name: 'Name', occurrence: 1.5 }).success).toBe(false)
  })
})

describe('trimOperationSchema', () => {
  it('accepts the all-columns scope', () => {
    const parsed = trimOperationSchema.parse({ type: 'trim', scope: { kind: 'all' } })

    expect(parsed).toEqual({ type: 'trim', scope: { kind: 'all' } })
  })

  it('accepts a column list', () => {
    const parsed = trimOperationSchema.parse({
      type: 'trim',
      scope: { kind: 'columns', columns: [{ name: 'Name', occurrence: 1 }] },
    })

    expect(parsed.scope).toEqual({ kind: 'columns', columns: [{ name: 'Name', occurrence: 1 }] })
  })

  it('accepts the same name at different occurrences', () => {
    const parsed = trimOperationSchema.safeParse({
      type: 'trim',
      scope: {
        kind: 'columns',
        columns: [
          { name: 'Name', occurrence: 1 },
          { name: 'Name', occurrence: 2 },
        ],
      },
    })

    expect(parsed.success).toBe(true)
  })

  it('rejects an empty column list', () => {
    const parsed = trimOperationSchema.safeParse({
      type: 'trim',
      scope: { kind: 'columns', columns: [] },
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects duplicate column references', () => {
    const parsed = trimOperationSchema.safeParse({
      type: 'trim',
      scope: {
        kind: 'columns',
        columns: [
          { name: 'Name', occurrence: 1 },
          { name: 'Name', occurrence: 1 },
        ],
      },
    })

    expect(parsed.success).toBe(false)
  })

  it('rejects an unknown scope kind', () => {
    const parsed = trimOperationSchema.safeParse({ type: 'trim', scope: { kind: 'somewhere' } })

    expect(parsed.success).toBe(false)
  })
})

describe('operationSchema', () => {
  it('accepts removeEmptyRows without parameters', () => {
    const parsed = operationSchema.parse({ type: 'removeEmptyRows' })

    expect(parsed).toEqual({ type: 'removeEmptyRows' })
  })

  it('rejects an unknown operation type', () => {
    expect(operationSchema.safeParse({ type: 'remove-duplicates' }).success).toBe(false)
  })

  it('rejects a trim without a scope', () => {
    expect(operationSchema.safeParse({ type: 'trim' }).success).toBe(false)
  })

  it('keeps the discriminated union narrow enough for exhaustive handling', () => {
    const parsed = operationSchema.parse({ type: 'trim', scope: { kind: 'all' } })

    if (parsed.type === 'trim') {
      expect(parsed.scope.kind).toBe('all')
    } else {
      expect(parsed.type).toBe('removeEmptyRows')
    }
  })
})
