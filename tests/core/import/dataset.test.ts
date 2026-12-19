// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildDataset, columnDisplayNames } from '../../../src/core/import/dataset'

describe('buildDataset', () => {
  it('builds columns with stable ids, trimmed names, occurrences, raw headers, and flags', () => {
    const { dataset, warnings } = buildDataset(
      [
        [' id ', 'Name', 'Name', ''],
        ['001', 'A', 'B', 'x'],
      ],
      1,
    )

    expect(dataset.columns).toEqual([
      { id: 'col1', name: 'id', occurrence: 1, rawHeader: ' id ', synthetic: false },
      { id: 'col2', name: 'Name', occurrence: 1, rawHeader: 'Name', synthetic: false },
      { id: 'col3', name: 'Name', occurrence: 2, rawHeader: 'Name', synthetic: false },
      { id: 'col4', name: '', occurrence: 1, rawHeader: '', synthetic: false },
    ])
    expect(columnDisplayNames(dataset.columns)).toEqual(['id', 'Name', 'Name (2)', 'Column 4'])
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

  it('leaves the reference name empty and displays each empty header by its column position', () => {
    const { dataset, warnings } = buildDataset(
      [
        ['', '', 'x'],
        ['a', 'b', 'c'],
      ],
      1,
    )

    expect(dataset.columns.map((column) => [column.name, column.occurrence, column.synthetic])).toEqual([
      ['', 1, false],
      ['', 2, false],
      ['x', 1, false],
    ])
    expect(columnDisplayNames(dataset.columns)).toEqual(['Column 1', 'Column 2', 'x'])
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

  it('turns cells wider than the header into synthetic columns and keeps every value in place', () => {
    const { dataset, warnings } = buildDataset(
      [
        ['a', 'b'],
        ['1', '2'],
        ['3', '4', '5'],
        ['6', '7', '8', '9'],
      ],
      1,
    )

    expect(dataset.columns).toEqual([
      { id: 'col1', name: 'a', occurrence: 1, rawHeader: 'a', synthetic: false },
      { id: 'col2', name: 'b', occurrence: 1, rawHeader: 'b', synthetic: false },
      { id: 'col3', name: '', occurrence: 1, rawHeader: '', synthetic: true },
      { id: 'col4', name: '', occurrence: 2, rawHeader: '', synthetic: true },
    ])
    expect(columnDisplayNames(dataset.columns)).toEqual(['a', 'b', 'Extra 1', 'Extra 2'])
    expect(dataset.rows).toEqual([
      ['1', '2', '', ''],
      ['3', '4', '5', ''],
      ['6', '7', '8', '9'],
    ])
    expect(dataset.rows.map((row) => row.length)).toEqual([4, 4, 4])
    expect(warnings).toEqual([
      {
        code: 'extra-columns-added',
        message:
          '2 data row(s) were wider than the header; 2 extra column(s) were added for the extra cells.',
        recordIndexes: [2, 3],
        recordCount: 2,
        columnPositions: [3, 4],
        columnsAdded: 2,
      },
    ])
  })

  it('does not report short rows for padding that only reaches a synthetic column', () => {
    const { dataset, warnings } = buildDataset(
      [
        ['a', 'b'],
        ['1', '2', '3'],
        ['4', '5'],
      ],
      1,
    )

    expect(dataset.rows).toEqual([
      ['1', '2', '3'],
      ['4', '5', ''],
    ])
    expect(warnings.map((warning) => warning.code)).toEqual(['extra-columns-added'])
    expect(warnings[0]?.recordIndexes).toEqual([1])
  })

  it('keeps (name, occurrence) unique across empty headers and synthetic columns', () => {
    const { dataset } = buildDataset(
      [
        ['x', '', ''],
        ['1', '2', '3', '4'],
      ],
      1,
    )

    expect(dataset.columns.map((column) => [column.name, column.occurrence, column.synthetic])).toEqual([
      ['x', 1, false],
      ['', 1, false],
      ['', 2, false],
      ['', 3, true],
    ])
    expect(columnDisplayNames(dataset.columns)).toEqual(['x', 'Column 2', 'Column 3', 'Extra 1'])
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

describe('structured warning data (BEHAVIOR section 10)', () => {
  it('caps recordIndexes at 100 entries and reports the true recordCount', () => {
    const records: string[][] = [['a', 'b', 'c']]
    for (let index = 0; index < 150; index += 1) records.push(['1'])

    const { warnings } = buildDataset(records, 1)
    const short = warnings.find((warning) => warning.code === 'short-row-padded')

    expect(short?.recordIndexes).toHaveLength(100)
    expect(short?.recordIndexes?.[0]).toBe(1)
    expect(short?.recordIndexes?.[99]).toBe(100)
    expect(short?.recordCount).toBe(150)
  })

  it('reports a recordCount equal to the list when nothing is capped', () => {
    const { warnings } = buildDataset(
      [
        ['a', 'b', 'c'],
        ['1', '2'],
        ['3', '4', '5'],
      ],
      1,
    )

    const short = warnings.find((warning) => warning.code === 'short-row-padded')
    expect(short?.recordIndexes).toEqual([1])
    expect(short?.recordCount).toBe(1)
  })

  it('gives extra-columns-added the number of columns added and their 1-based positions', () => {
    const { warnings } = buildDataset(
      [
        ['a', 'b'],
        ['1', '2'],
        ['3', '4', '5', '6'],
      ],
      1,
    )

    const extra = warnings.find((warning) => warning.code === 'extra-columns-added')
    expect(extra?.columnsAdded).toBe(2)
    expect(extra?.columnPositions).toEqual([3, 4])
    expect(extra?.recordIndexes).toEqual([2])
    expect(extra?.recordCount).toBe(1)
  })

  it('gives empty-header the 1-based position of the unnamed column', () => {
    const { warnings } = buildDataset(
      [
        ['a', '', 'c'],
        ['1', '2', '3'],
      ],
      1,
    )

    const empty = warnings.find((warning) => warning.code === 'empty-header')
    expect(empty?.columnPositions).toEqual([2])
    expect(empty?.recordIndexes).toBeUndefined()
    expect(empty?.recordCount).toBeUndefined()
  })

  it('gives duplicate-header every 1-based position that shares the repeated text', () => {
    const { warnings } = buildDataset(
      [
        ['id', 'Name', 'Name', 'city'],
        ['1', 'a', 'b', 'c'],
      ],
      1,
    )

    const duplicate = warnings.find((warning) => warning.code === 'duplicate-header')
    expect(duplicate?.columnPositions).toEqual([2, 3])
  })

  it('emits one duplicate-header warning per repeated name, each with its own positions', () => {
    const { warnings } = buildDataset(
      [
        ['x', 'x', 'y', 'y'],
        ['1', '2', '3', '4'],
      ],
      1,
    )

    const duplicates = warnings.filter((warning) => warning.code === 'duplicate-header')
    expect(duplicates).toHaveLength(2)
    expect(duplicates.map((warning) => warning.columnPositions)).toEqual([
      [1, 2],
      [3, 4],
    ])
  })

  it('lists every duplicate position for a header repeated three times', () => {
    const { warnings } = buildDataset(
      [
        ['Name', 'Name', 'Name'],
        ['a', 'b', 'c'],
      ],
      1,
    )

    const duplicate = warnings.find((warning) => warning.code === 'duplicate-header')
    expect(duplicate?.columnPositions).toEqual([1, 2, 3])
  })
})

describe('columnDisplayNames', () => {
  it('numbers repeated headers by occurrence', () => {
    const { dataset } = buildDataset(
      [
        ['Name', 'Name', 'Name'],
        ['a', 'b', 'c'],
      ],
      1,
    )

    expect(columnDisplayNames(dataset.columns)).toEqual(['Name', 'Name (2)', 'Name (3)'])
  })

  it('moves a generated occurrence name off a literal header that already reads like one', () => {
    const { dataset } = buildDataset(
      [
        ['Name', 'Name', 'Name (2)', '', 'Column 4', 'Column 2'],
        ['1', '2', '3', '4', '5', '6'],
      ],
      1,
    )

    expect(dataset.columns.map((column) => [column.name, column.occurrence])).toEqual([
      ['Name', 1],
      ['Name', 2],
      ['Name (2)', 1],
      ['', 1],
      ['Column 4', 1],
      ['Column 2', 1],
    ])
    expect(columnDisplayNames(dataset.columns)).toEqual([
      'Name',
      'Name (3)',
      'Name (2)',
      'Column 4 (2)',
      'Column 4',
      'Column 2',
    ])
  })

  it('suffixes an Extra display name that collides with a literal header', () => {
    const { dataset } = buildDataset(
      [
        ['Extra 1', 'id'],
        ['a', 'b', 'c'],
      ],
      1,
    )

    expect(columnDisplayNames(dataset.columns)).toEqual(['Extra 1', 'id', 'Extra 1 (2)'])
  })

  it('suffixes a Column display name that collides with a literal header', () => {
    const { dataset } = buildDataset(
      [
        ['Column 2', ''],
        ['a', 'b'],
      ],
      1,
    )

    expect(columnDisplayNames(dataset.columns)).toEqual(['Column 2', 'Column 2 (2)'])
  })

  it('keeps a header column its own literal text even when another column wanted it', () => {
    const { dataset } = buildDataset(
      [
        ['A', 'A', 'A (2)', 'A (2)'],
        ['1', '2', '3', '4'],
      ],
      1,
    )

    expect(columnDisplayNames(dataset.columns)).toEqual(['A', 'A (3)', 'A (2)', 'A (2) (2)'])
  })

  it('gives every column a display name in column order', () => {
    const { dataset } = buildDataset(
      [
        ['id', 'name'],
        ['1', 'Ada'],
      ],
      1,
    )

    expect(columnDisplayNames(dataset.columns)).toEqual(['id', 'name'])
  })
})
