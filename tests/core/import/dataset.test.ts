// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildDataset, columnDisplayName } from '../../../src/core/import/dataset'

describe('buildDataset', () => {
  it('builds columns with stable ids, trimmed names, occurrences, and raw headers', () => {
    const { dataset, warnings } = buildDataset(
      [
        [' id ', 'Name', 'Name', ''],
        ['001', 'A', 'B', 'x'],
      ],
      1,
    )

    expect(dataset.columns).toEqual([
      { id: 'col1', name: 'id', occurrence: 1, rawHeader: ' id ' },
      { id: 'col2', name: 'Name', occurrence: 1, rawHeader: 'Name' },
      { id: 'col3', name: 'Name', occurrence: 2, rawHeader: 'Name' },
      { id: 'col4', name: 'Column 4', occurrence: 1, rawHeader: '' },
    ])
    expect(dataset.columns.map(columnDisplayName)).toEqual(['id', 'Name', 'Name (2)', 'Column 4'])
    expect(warnings.map((warning) => warning.code)).toEqual(['duplicate-header', 'empty-header'])
    expect(warnings[0]?.message).toContain('Name')
    expect(warnings[1]?.message).toContain('Column 4')
  })

  it('keeps duplicate header names case-sensitive', () => {
    const { dataset, warnings } = buildDataset(
      [
        ['Name', 'name'],
        ['A', 'B'],
      ],
      1,
    )

    expect(dataset.columns.map((column) => [column.name, column.occurrence])).toEqual([
      ['Name', 1],
      ['name', 1],
    ])
    expect(warnings).toEqual([])
  })

  it('numbers each empty header by its column position', () => {
    const { dataset, warnings } = buildDataset(
      [
        ['', '', 'x'],
        ['a', 'b', 'c'],
      ],
      1,
    )

    expect(dataset.columns.map((column) => column.name)).toEqual(['Column 1', 'Column 2', 'x'])
    expect(warnings.filter((warning) => warning.code === 'empty-header')).toHaveLength(2)
    expect(warnings.some((warning) => warning.code === 'duplicate-header')).toBe(false)
  })

  it('pads short data rows with empty strings and reports their data record indexes', () => {
    const { dataset, warnings } = buildDataset(
      [
        ['a', 'b', 'c'],
        ['1', '2'],
        ['3', '4', '5'],
      ],
      1,
    )

    expect(dataset.rows[0]).toEqual(['1', '2', ''])
    expect(dataset.rows[1]).toEqual(['3', '4', '5'])
    const shortWarning = warnings.find((warning) => warning.code === 'short-row-padded')
    expect(shortWarning?.recordIndexes).toEqual([1])
  })

  it('keeps extra cells in long rows and reports their data record indexes', () => {
    const { dataset, warnings } = buildDataset(
      [
        ['a', 'b'],
        ['1', '2'],
        ['3', '4', '5'],
        ['6', '7', '8', '9'],
      ],
      1,
    )

    expect(dataset.columns).toHaveLength(2)
    expect(dataset.rows[1]).toEqual(['3', '4', '5'])
    expect(dataset.rows[2]).toEqual(['6', '7', '8', '9'])
    const longWarning = warnings.find((warning) => warning.code === 'long-row-extra-cells')
    expect(longWarning?.recordIndexes).toEqual([2, 3])
  })

  it('returns records above the header as ignored and starts data after it', () => {
    const { dataset, ignoredRecords } = buildDataset(
      [
        ['preamble'],
        ['also ignored', 'two cells'],
        ['id', 'name'],
        ['1', 'A'],
      ],
      3,
    )

    expect(ignoredRecords).toEqual([['preamble'], ['also ignored', 'two cells']])
    expect(dataset.rows).toEqual([['1', 'A']])
    expect(dataset.columns.map((column) => column.name)).toEqual(['id', 'name'])
  })

  it('never coerces cells, preserving leading zeros and long identifiers', () => {
    const { dataset } = buildDataset([['id', 'amount'], ['007', '00123'], ['900719925474099312345', '42']], 1)

    expect(dataset.rows).toEqual([
      ['007', '00123'],
      ['900719925474099312345', '42'],
    ])
  })

  it('produces no warnings for a clean dataset', () => {
    const { warnings } = buildDataset([['id', 'name'], ['1', 'A']], 1)

    expect(warnings).toEqual([])
  })
})
