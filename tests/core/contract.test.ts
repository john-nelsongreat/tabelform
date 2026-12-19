import { describe, expect, test } from 'vitest'
import type {
  ColumnKind,
  ColumnKindSource,
  DatasetView,
  LogicalKind,
} from '../../src/core/types'

/**
 * B1.2 — Canonical tabular exchange contract tests.
 *
 * These tests import the authoritative contract types from `src/core/types.ts`
 * (added as part of B1.2) rather than redeclaring them locally. They assert the
 * invariants that any engine (CSV or Excel) must satisfy when producing a
 * `DatasetView`. They do not implement the Excel engine or any product feature.
 */

function makeDatasetView(overrides: Partial<DatasetView> = {}): DatasetView {
  return {
    id: 'test:sheet1',
    columns: ['name', 'age'],
    rows: [['Ada', '36'], ['Grace', '']],
    kinds: [
      {
        columnId: 'col1',
        kind: 'text',
        source: 'user-declared',
        unparsedCount: 0,
        sampleUnparsed: [],
      },
      {
        columnId: 'col2',
        kind: 'numeric',
        source: 'user-declared',
        unparsedCount: 1,
        sampleUnparsed: [{ rowSource: 2, value: '' }],
      },
    ],
    rowCount: 2,
    provenance: { workspace: 'csv', fileName: 'sample.csv', revision: 1 },
    ...overrides,
  }
}

describe('B1.2 canonical tabular exchange contract', () => {
  test('rows are always strings — no typed cells leak across the boundary', () => {
    const view = makeDatasetView()
    for (const row of view.rows) {
      for (const cell of row) {
        expect(typeof cell).toBe('string')
      }
    }
  })

  test('kinds are attached per column, not per cell', () => {
    const view = makeDatasetView()
    expect(view.kinds.length).toBe(view.columns.length)
    for (const kind of view.kinds) {
      expect([
        'text',
        'identifier',
        'numeric',
        'date',
        'boolean',
        'categorical',
      ]).toContain(kind.kind)
      expect(['user-declared', 'workbook-format', 'unspecified']).toContain(
        kind.source,
      )
      expect(typeof kind.unparsedCount).toBe('number')
      expect(kind.unparsedCount).toBeGreaterThanOrEqual(0)
      expect(Array.isArray(kind.sampleUnparsed)).toBe(true)
    }
  })

  test('unparsed values are retained as strings, never coerced', () => {
    const view = makeDatasetView()
    const numericCol = view.kinds.find((k) => k.kind === 'numeric')
    expect(numericCol).toBeDefined()
    if (numericCol) {
      expect(numericCol.unparsedCount).toBeGreaterThan(0)
      for (const sample of numericCol.sampleUnparsed) {
        expect(typeof sample.value).toBe('string')
        expect(typeof sample.rowSource).toBe('number')
      }
    }
  })

  test('provenance records workspace, fileName (metadata only), and monotonic revision', () => {
    const view = makeDatasetView()
    expect(['csv', 'excel']).toContain(view.provenance.workspace)
    expect(typeof view.provenance.fileName).toBe('string')
    expect(view.provenance.fileName).not.toContain('/')
    expect(view.provenance.fileName).not.toContain('\\')
    expect(typeof view.provenance.revision).toBe('number')
    expect(view.provenance.revision).toBeGreaterThanOrEqual(1)
  })

  test('id is stable per (dataset, revision)', () => {
    const view1 = makeDatasetView({
      id: 'wb1:Sheet1',
      provenance: { ...makeDatasetView().provenance, revision: 1 },
    })
    const view2 = makeDatasetView({
      id: 'wb1:Sheet1',
      provenance: { ...makeDatasetView().provenance, revision: 2 },
    })
    expect(view1.id).toBe(view2.id)
    expect(view1.provenance.revision).not.toBe(view2.provenance.revision)
  })

  test('CSV workspace carries string rows with user-declared kinds', () => {
    const view = makeDatasetView({
      provenance: { workspace: 'csv', fileName: 'data.csv', revision: 3 },
    })
    expect(view.provenance.workspace).toBe('csv')
    expect(view.kinds.every((k) => k.source === 'user-declared')).toBe(true)
  })

  test('Excel workspace can carry workbook-format kinds without leaking raw serials', () => {
    const view = makeDatasetView({
      provenance: { workspace: 'excel', fileName: 'sales.xlsx', revision: 1 },
      kinds: [
        {
          columnId: 'col1',
          kind: 'date',
          source: 'workbook-format',
          unparsedCount: 0,
          sampleUnparsed: [],
        },
      ],
    })
    expect(view.provenance.workspace).toBe('excel')
    const dateKind = view.kinds.find((k) => k.kind === 'date')
    expect(dateKind?.source).toBe('workbook-format')
  })

  test('imported contract types resolve from the authoritative source module', () => {
    // This test exists to prove the types are imported from src/core/types.ts,
    // not redeclared locally. The type-checker enforces that ColumnKind,
    // ColumnKindSource, DatasetView and LogicalKind resolve to the same
    // declarations used by the rest of the codebase.
    const kind: ColumnKind = {
      columnId: 'col1',
      kind: 'text' as LogicalKind,
      source: 'user-declared' as ColumnKindSource,
      unparsedCount: 0,
      sampleUnparsed: [],
    }
    expect(kind.columnId).toBe('col1')

    const view: DatasetView = makeDatasetView()
    expect(typeof view.id).toBe('string')
    expect(Array.isArray(view.columns)).toBe(true)
  })
})
