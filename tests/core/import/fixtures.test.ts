// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { columnDisplayNames } from '../../../src/core/import/dataset'
import { importCsv } from '../../../src/core/import/import-csv'
import type { Cell, ImportSettings, ImportWarningCode } from '../../../src/core/types'

const FIXTURES = resolve(process.cwd(), 'fixtures')

const readFixture = (file: string): Buffer => readFileSync(join(FIXTURES, file))

const importFixture = (file: string, settings?: Partial<ImportSettings>) =>
  importCsv(readFixture(file), settings)

interface FixtureCase {
  file: string
  settings?: Partial<ImportSettings>
  headers: string[]
  rows: Cell[][]
  warningCodes: ImportWarningCode[]
}

const CASES: FixtureCase[] = [
  {
    file: 'customers-clean.csv',
    headers: ['id', 'name', 'email', 'city'],
    rows: [
      ['1', 'Ada Lovelace', 'ada@example.com', 'London'],
      ['2', 'Grace Hopper', 'grace@example.com', 'New York'],
      ['3', 'Alan Turing', 'alan@example.com', 'Manchester'],
    ],
    warningCodes: [],
  },
  {
    file: 'customers-messy.csv',
    headers: ['id', 'name', 'email', 'city'],
    rows: [
      ['1', 'Ada Lovelace ', 'ada@example.com', 'London'],
      ['2', ' Grace Hopper', 'grace@example.com', 'New York'],
      ['', 'Alan Turing', 'alan@example.com', ''],
      ['', '', '', ''],
      ['3', 'Ada Lovelace', 'ada@example.com', 'London'],
    ],
    warningCodes: ['short-row-padded'],
  },
  {
    file: 'inventory-messy.csv',
    headers: ['sku', 'item', 'qty', 'price', 'warehouse'],
    rows: [
      ['0001', ' Widget ', '10', '1.50', 'North'],
      ['0002', 'Gadget', '', '2.00', 'South'],
      ['0003', 'Doohickey', '5', '3.25', ''],
      ['SKU-0001234567890123', 'Long-Named Item', '7', '10.00', 'East'],
    ],
    warningCodes: [],
  },
  {
    file: 'customers-messy-renamed-column.csv',
    headers: ['id', 'full_name', 'email', 'city'],
    rows: [
      ['1', 'Ada Lovelace', 'ada@example.com', 'London'],
      ['2', 'Grace Hopper', 'grace@example.com', 'New York'],
    ],
    warningCodes: [],
  },
  {
    file: 'customers-messy-missing-column.csv',
    headers: ['id', 'name', 'email'],
    rows: [
      ['1', 'Ada Lovelace', 'ada@example.com'],
      ['2', 'Grace Hopper', 'grace@example.com'],
    ],
    warningCodes: [],
  },
  {
    file: 'customers-messy-extra-column.csv',
    headers: ['id', 'name', 'email', 'city', 'notes'],
    rows: [
      ['1', 'Ada Lovelace', 'ada@example.com', 'London', 'first'],
      ['2', 'Grace Hopper', 'grace@example.com', 'New York', 'second'],
    ],
    warningCodes: [],
  },
  {
    file: 'quoted-delimiters-newlines.csv',
    headers: ['id', 'note', 'tag'],
    rows: [
      ['1', 'Hello, world', 'a'],
      ['2', 'Line one\nLine two', 'b'],
      ['3', 'She said "hi"', 'c'],
    ],
    warningCodes: [],
  },
  {
    file: 'leading-zeros-long-ids.csv',
    headers: ['id', 'account', 'amount'],
    rows: [
      ['007', '000123', '10'],
      ['012', '000456', '20'],
      ['900719925474099312345', '123456789012345678901234567890', '30'],
    ],
    warningCodes: [],
  },
  {
    file: 'unicode.csv',
    headers: ['id', 'name', 'city'],
    rows: [
      ['1', 'José García', 'Zürich'],
      ['2', '李雷', '北京'],
      ['3', 'Zoë Øster', 'Oslo'],
    ],
    warningCodes: [],
  },
  {
    file: 'utf8-bom.csv',
    headers: ['id', 'name'],
    rows: [['1', 'Ada']],
    warningCodes: [],
  },
  {
    file: 'windows-1252.csv',
    settings: { encoding: 'windows-1252' },
    headers: ['id', 'city'],
    rows: [
      ['1', 'Zürich'],
      ['2', 'Café'],
    ],
    warningCodes: [],
  },
  {
    file: 'semicolon.csv',
    headers: ['id', 'name', 'city'],
    rows: [
      ['1', 'Ada', 'London'],
      ['2', 'Grace', 'New York'],
    ],
    warningCodes: [],
  },
  {
    file: 'tab.csv',
    headers: ['id', 'name', 'city'],
    rows: [
      ['1', 'Ada', 'London'],
      ['2', 'Grace', 'New York'],
    ],
    warningCodes: [],
  },
  {
    file: 'pipe.csv',
    headers: ['id', 'name', 'city'],
    rows: [
      ['1', 'Ada', 'London'],
      ['2', 'Grace', 'New York'],
    ],
    warningCodes: [],
  },
  {
    file: 'lf.csv',
    headers: ['id', 'name'],
    rows: [
      ['1', 'A'],
      ['2', 'B'],
    ],
    warningCodes: [],
  },
  {
    file: 'crlf.csv',
    headers: ['id', 'name'],
    rows: [
      ['1', 'A'],
      ['2', 'B'],
    ],
    warningCodes: [],
  },
  {
    file: 'no-trailing-newline.csv',
    headers: ['id', 'name'],
    rows: [
      ['1', 'A'],
      ['2', 'B'],
    ],
    warningCodes: [],
  },
  {
    file: 'ragged.csv',
    headers: ['id', 'name', 'city', 'Extra 1'],
    rows: [
      ['1', 'Ada', 'London', ''],
      ['2', 'Grace', '', ''],
      ['3', 'Alan', 'Turing', 'Extra'],
      ['4', 'Ada', 'London', ''],
    ],
    warningCodes: ['short-row-padded', 'extra-columns-added'],
  },
  {
    file: 'ragged-long-only.csv',
    headers: ['id', 'name', 'city', 'Extra 1', 'Extra 2'],
    rows: [
      ['1', 'A', 'Paris', 'X', 'Y'],
      ['2', 'B', 'Lyon', 'Z', ''],
      ['3', 'C', 'Rome', '', ''],
    ],
    warningCodes: ['extra-columns-added'],
  },
  {
    file: 'header-collisions.csv',
    headers: ['Name', 'Name (3)', 'Name (2)', 'Column 4 (2)', 'Column 4', 'Column 2'],
    rows: [
      ['1', 'a', 'b', 'c', 'd', 'e'],
      ['2', 'f', 'g', 'h', 'i', 'j'],
      ['3', 'l', 'm', 'n', 'o', 'p'],
    ],
    warningCodes: ['duplicate-header', 'empty-header'],
  },
  {
    file: 'duplicate-headers.csv',
    headers: ['id', 'Name', 'Name (2)', 'city'],
    rows: [
      ['1', 'Ada', 'Lovelace', 'London'],
      ['2', 'Grace', 'Hopper', 'New York'],
    ],
    warningCodes: ['duplicate-header'],
  },
  {
    file: 'empty-header.csv',
    headers: ['id', 'Column 2', 'city'],
    rows: [
      ['1', 'Ada', 'London'],
      ['2', 'Grace', 'New York'],
    ],
    warningCodes: ['empty-header'],
  },
  {
    file: 'header-on-row-3.csv',
    settings: { headerRecordIndex: 3 },
    headers: ['id', 'name'],
    rows: [
      ['1', 'Ada'],
      ['2', 'Grace'],
    ],
    warningCodes: [],
  },
  {
    file: 'headers-only.csv',
    headers: ['id', 'name', 'city'],
    rows: [],
    warningCodes: [],
  },
  {
    file: 'single-column.csv',
    headers: ['id'],
    rows: [['1'], ['2'], ['3']],
    warningCodes: [],
  },
  {
    file: 'delimiter-preamble-semicolon.csv',
    headers: ['Report export'],
    rows: [['Generated 2026-01-05'], ['id;name'], ['1;Ada'], ['2;Grace']],
    warningCodes: ['delimiter-undetectable'],
  },
  {
    file: 'html-like-cells.csv',
    headers: ['id', 'note', 'tag'],
    rows: [
      ['1', '<img src=x onerror=alert(1)>', 'a'],
      ['2', '<script>alert(1)</script>', 'b'],
      ['3', 'javascript:alert(1)', 'c'],
      ['4', '[CleanSheet](https://example.com/privacy)', 'd'],
      ['5', 'Ordinary text with no markup', 'e'],
    ],
    warningCodes: [],
  },
  {
    file: 'formula-like.csv',
    headers: ['id', 'value'],
    rows: [
      ['1', '=1+2'],
      ['2', '@SUM(A1)'],
      ['3', '-42'],
      ['4', '+234 803 000 0000'],
    ],
    warningCodes: [],
  },
  {
    file: 'export-edge-cases.csv',
    headers: ['id', 'note', 'detail', 'value'],
    rows: [
      ['001', 'alpha, beta; gamma', 'say "hi"', '-12.5'],
      ['002', 'line one\nline two', 'plain', '+234 803 000 0000'],
      ['003', 'line A\r\nline B', ' padded ', '+5'],
      ['004', '=1+2', '@SUM(A1)', '-3'],
      ['005', 'José 李', '😀', ''],
      ['006', '', 'plain', ''],
      ['007', '-2+3', '+1-1', '-A1'],
      ['008', 'tab\tinside', ' leading', 'trailing '],
    ],
    warningCodes: [],
  },
  {
    file: 'blank-lines.csv',
    headers: ['id', 'name'],
    rows: [
      ['', ''],
      ['1', 'Ada'],
      ['', ''],
      ['2', 'Grace'],
    ],
    warningCodes: ['short-row-padded'],
  },
  {
    file: 'whitespace-variants.csv',
    headers: ['id', 'name', 'note'],
    rows: [
      [' 00123 ', '  Ada Lovelace  ', '  padded  '],
      ['00456', '\tTabbed Name\t', 'tab\tinside'],
      [' 00789 ', '\u00A0Zo\u00EB\u00A0', '\u00A0NBSP around\u00A0'],
      ['00111', 'Multi\nLine ', 'note '],
      ['00002', '\u200B', 'zero width space only'],
      ['\u200B', '\u200B', '\u200B'],
      ['00123', 'Clean Row', 'clean'],
    ],
    warningCodes: [],
  },
  {
    file: 'empty-rows-variants.csv',
    headers: ['id', 'name', 'note'],
    rows: [
      ['', '', ''],
      ['', '', ''],
      [' ', ' ', ' '],
      ['', '', ''],
      ['42', '', ''],
      ['7', 'Ada', ''],
      ['8', 'Grace', 'note'],
    ],
    warningCodes: ['short-row-padded'],
  },
]

describe('fixture datasets', () => {
  for (const fixture of CASES) {
    it(`imports ${fixture.file} with the expected headers, rows, and warnings`, () => {
      const result = importFixture(fixture.file, fixture.settings)

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(columnDisplayNames(result.dataset.columns)).toEqual(fixture.headers)
      expect(result.dataset.rows).toHaveLength(fixture.rows.length)
      expect(result.dataset.rows).toEqual(fixture.rows)
      expect(result.warnings.map((warning) => warning.code)).toEqual(fixture.warningCodes)
      expect(result.settingsUsed.headerRecordIndex).toBe(fixture.settings?.headerRecordIndex ?? 1)
    })
  }
})

describe('fixture details', () => {
  it('decodes windows-1252 without the override, replacing invalid bytes and warning', () => {
    const result = importCsv(readFixture('windows-1252.csv'))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.rows).toEqual([
      ['1', 'Z\uFFFDrich'],
      ['2', 'Caf\uFFFD'],
    ])
    expect(result.warnings.map((warning) => warning.code)).toEqual([
      'decode-replacement-characters',
    ])
  })

  it('gives identical datasets for the LF, CRLF, and no-trailing-newline fixtures', () => {
    const lf = importFixture('lf.csv')
    const crlf = importFixture('crlf.csv')
    const noTrailing = importFixture('no-trailing-newline.csv')

    expect(lf.ok && crlf.ok && noTrailing.ok).toBe(true)
    if (!lf.ok || !crlf.ok || !noTrailing.ok) return
    expect(crlf.dataset).toEqual(lf.dataset)
    expect(noTrailing.dataset).toEqual(lf.dataset)
  })

  it('detects each supported delimiter fixture', () => {
    const detected = ['semicolon.csv', 'tab.csv', 'pipe.csv'].map((file) => {
      const result = importFixture(file)
      return result.ok ? result.detected.delimiter : 'not imported'
    })

    expect(detected).toEqual([';', '\t', '|'])
  })

  it('keeps markup-shaped cells as plain text and detects the comma delimiter', () => {
    const result = importFixture('html-like-cells.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.detected).toEqual({ delimiter: ',', delimiterSource: 'detected' })
    expect(result.warnings).toEqual([])
    expect(result.dataset.rows.map((row) => row[1])).toEqual([
      '<img src=x onerror=alert(1)>',
      '<script>alert(1)</script>',
      'javascript:alert(1)',
      '[CleanSheet](https://example.com/privacy)',
      'Ordinary text with no markup',
    ])
    expect(result.dataset.columns.map((column) => column.synthetic)).toEqual([false, false, false])
  })

  it('strips the BOM from the raw first header as well as its display name', () => {
    const result = importFixture('utf8-bom.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.columns[0]?.rawHeader).toBe('id')
  })

  it('returns the two records above the header as ignored', () => {
    const result = importFixture('header-on-row-3.csv', { headerRecordIndex: 3 })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.ignoredRecords).toEqual([[''], ['']])
    expect(result.settingsUsed.headerRecordIndex).toBe(3)
  })

  it('names duplicate headers by occurrence and keeps the base reference name', () => {
    const result = importFixture('duplicate-headers.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const nameColumns = result.dataset.columns.filter((column) => column.name === 'Name')
    expect(nameColumns.map((column) => [column.occurrence, column.rawHeader])).toEqual([
      [1, 'Name'],
      [2, 'Name'],
    ])
    expect(columnDisplayNames(result.dataset.columns)[2]).toBe('Name (2)')
  })

  it('reports ragged row indexes over data records', () => {
    const result = importFixture('ragged.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.warnings.find((warning) => warning.code === 'short-row-padded')?.recordIndexes).toEqual([
      2,
    ])
    expect(
      result.warnings.find((warning) => warning.code === 'extra-columns-added')?.recordIndexes,
    ).toEqual([3])
  })

  it('adds a synthetic column for ragged-long-only and keeps every value in its original position', () => {
    const result = importFixture('ragged-long-only.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.columns.map((column) => column.synthetic)).toEqual([
      false,
      false,
      false,
      true,
      true,
    ])
    expect(result.dataset.rows.map((row) => row.length)).toEqual([5, 5, 5])
    expect(result.dataset.rows[0]).toEqual(['1', 'A', 'Paris', 'X', 'Y'])
    expect(result.dataset.rows[2]).toEqual(['3', 'C', 'Rome', '', ''])
    const warning = result.warnings.find((entry) => entry.code === 'extra-columns-added')
    expect(warning?.recordIndexes).toEqual([1, 2])
    expect(warning?.message).toContain('2 extra column(s)')
  })

  it('gives the header-collisions fixture the exact display names the spec requires', () => {
    const result = importFixture('header-collisions.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(columnDisplayNames(result.dataset.columns)).toEqual([
      'Name',
      'Name (3)',
      'Name (2)',
      'Column 4 (2)',
      'Column 4',
      'Column 2',
    ])
    expect(result.dataset.columns.map((column) => [column.name, column.occurrence])).toEqual([
      ['Name', 1],
      ['Name', 2],
      ['Name (2)', 1],
      ['', 1],
      ['Column 4', 1],
      ['Column 2', 1],
    ])
  })

  it('reports blank-line padding indexes over data records', () => {
    const result = importFixture('blank-lines.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.warnings[0]?.recordIndexes).toEqual([1, 3])
  })

  it('reports the comma fallback for a single-column file without warning about it', () => {
    const result = importFixture('single-column.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.detected).toEqual({ delimiter: ',', delimiterSource: 'fallback' })
    expect(result.warnings).toEqual([])
  })

  it('still warns when a fallback leaves semicolon text unparsed in the preamble fixture', () => {
    const result = importFixture('delimiter-preamble-semicolon.csv')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.detected).toEqual({ delimiter: ',', delimiterSource: 'fallback' })
    expect(result.warnings.map((warning) => warning.code)).toEqual(['delimiter-undetectable'])
    expect(result.warnings[0]?.message).toContain(',')
  })

  it('parses the preamble fixture correctly once the delimiter and header row are set', () => {
    const result = importFixture('delimiter-preamble-semicolon.csv', {
      delimiter: ';',
      headerRecordIndex: 3,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.detected.delimiterSource).toBe('override')
    expect(columnDisplayNames(result.dataset.columns)).toEqual(['id', 'name'])
    expect(result.dataset.rows).toEqual([
      ['1', 'Ada'],
      ['2', 'Grace'],
    ])
    expect(result.ignoredRecords).toEqual([['Report export'], ['Generated 2026-01-05']])
    expect(result.warnings).toEqual([])
  })

  it('gives every column of every fixture a unique display name', () => {
    const files = readdirSync(FIXTURES)
      .filter((name) => name.endsWith('.csv'))
      .sort()
      .map((file) => ({ file, result: importFixture(file) }))

    for (const { file, result } of files) {
      if (!result.ok) continue
      const names = columnDisplayNames(result.dataset.columns)
      expect({ file, names }).toEqual({ file, names: [...new Set(names)] })
    }
    // The property must be exercised on datasets wide enough to collide.
    expect(files.filter(({ result }) => result.ok && result.dataset.columns.length >= 4)).not.toHaveLength(0)
  })

  it('rejects the malformed fixture with a record index', () => {
    const result = importFixture('malformed-unterminated-quote.csv')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((error) => error.code)).toEqual(['parse-error'])
    expect(result.errors[0]?.recordIndexes).toEqual([2])
    expect(result.errors[0]?.message).toContain('MissingQuotes')
  })

  it('rejects the zero-byte fixture', () => {
    const result = importFixture('empty-file.csv')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((error) => error.code)).toEqual(['empty-file'])
  })
})

describe('fixtures manifest', () => {
  const readme = readFileSync(join(FIXTURES, 'README.md'), 'utf8')

  it('lists every CSV file on disk exactly once', () => {
    const listed = [...readme.matchAll(/^\|\s*`([^`]+\.csv)`\s*\|/gm)].map((match) => match[1]!)
    const onDisk = readdirSync(FIXTURES)
      .filter((name) => name.endsWith('.csv'))
      .sort()

    expect(new Set(listed).size).toBe(listed.length)
    expect(listed.sort()).toEqual(onDisk)
    expect(onDisk).toHaveLength(38)
  })

  it('lists no fixture that is missing from disk', () => {
    const listed = [...readme.matchAll(/^\|\s*`([^`]+\.csv)`\s*\|/gm)].map((match) => match[1]!)
    const onDisk = new Set(readdirSync(FIXTURES).filter((name) => name.endsWith('.csv')))

    for (const file of listed) {
      expect(onDisk.has(file)).toBe(true)
    }
  })

  it('contains no table row without a fixture name', () => {
    const tableRows = readme.split('\n').filter((line) => line.startsWith('|'))
    // One header row, one separator row, plus one row per fixture.
    expect(tableRows).toHaveLength(38 + 2)
  })
})
