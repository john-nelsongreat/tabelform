// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import {
  describeHeaderNotes,
  exportHeaders,
  serializeCsv,
  serializeCsvWithStats,
} from '../../../src/core/export/serialize'
import { summarizeFormulaLike } from '../../../src/core/export/formula-like'
import { importCsv } from '../../../src/core/import/import-csv'
import type { Column, Dataset } from '../../../src/core/types'

const FIXTURES = resolve('fixtures')

function columnsFor(
  headers: { raw: string; synthetic?: boolean; name?: string }[],
): Column[] {
  const occurrences = new Map<string, number>()
  return headers.map((header, index) => {
    const name = header.name ?? header.raw.trim()
    const occurrence = (occurrences.get(name) ?? 0) + 1
    occurrences.set(name, occurrence)
    return {
      id: `col${index + 1}`,
      name,
      occurrence,
      rawHeader: header.synthetic === true ? '' : header.raw,
      synthetic: header.synthetic === true,
    }
  })
}

function dataset(rawHeaders: string[], rows: string[][]): Dataset {
  return {
    columns: columnsFor(rawHeaders.map((raw) => ({ raw }))),
    rows,
  }
}

const LF = { bom: false, newline: 'lf' as const, mitigateFormulaLike: false, delimiter: ',' as const }
const CRLF = {
  bom: false,
  newline: 'crlf' as const,
  mitigateFormulaLike: false,
  delimiter: ',' as const,
}

describe('exportHeaders', () => {
  it('keeps original raw headers and uses display names for synthetic columns', () => {
    const columns = columnsFor([
      { raw: ' Name ' },
      { raw: 'Name' },
      { raw: 'Name' },
      { raw: '', synthetic: true },
      { raw: '', synthetic: true },
    ])

    expect(exportHeaders(columns)).toEqual([' Name ', 'Name', 'Name', 'Extra 1', 'Extra 2'])
  })

  it('keeps empty and duplicate headers exactly as they were', () => {
    const columns = columnsFor([
      { raw: 'id' },
      { raw: '' },
      { raw: 'Name' },
      { raw: 'Name' },
    ])

    expect(exportHeaders(columns)).toEqual(['id', '', 'Name', 'Name'])
  })

  it('reports empty, duplicate and generated header counts', () => {
    const columns = columnsFor([
      { raw: 'id' },
      { raw: '  ' },
      { raw: 'Name' },
      { raw: 'Name' },
      { raw: 'Name' },
      { raw: '', synthetic: true },
    ])

    expect(describeHeaderNotes(columns)).toEqual({
      emptyHeaderCount: 1,
      duplicateHeaderCount: 2,
      generatedHeaderCount: 1,
    })
  })
})

describe('serializeCsv quoting', () => {
  it('enforces an optional UTF-8 byte ceiling before joining the complete output', () => {
    const data = dataset(['id', 'name'], [['1', 'Ada']])
    expect(() => serializeCsv(data, { ...LF, maxBytes: 4 })).toThrow(/remaining batch output byte limit/)
    expect(serializeCsv(data, { ...LF, maxBytes: 32 })).toBe(['id,name', '1,Ada', ''].join('\n'))
  })

  it('writes comma-delimited records with a chosen terminator after every record', () => {
    const data = dataset(['id', 'name'], [
      ['1', 'Ada'],
      ['2', 'Grace'],
    ])

    expect(serializeCsv(data, LF)).toBe('id,name\n1,Ada\n2,Grace\n')
    expect(serializeCsv(data, CRLF)).toBe('id,name\r\n1,Ada\r\n2,Grace\r\n')
    expect(serializeCsv(data, { ...CRLF, bom: true })).toBe('id,name\r\n1,Ada\r\n2,Grace\r\n')
  })

  it('quotes commas, quotes, CR, LF and leading or trailing whitespace', () => {
    const data = dataset(['id', 'note'], [
      ['1', 'a,b'],
      ['2', 'say "hi"'],
      ['3', 'line one\nline two'],
      ['4', 'line one\r\nline two'],
      ['5', ' padded '],
      ['6', '\ttabbed'],
      ['7', 'plain'],
      ['8', ''],
    ])

    expect(serializeCsv(data, LF)).toBe(
      'id,note\n' +
        '1,"a,b"\n' +
        '2,"say ""hi"""\n' +
        '3,"line one\nline two"\n' +
        '4,"line one\r\nline two"\n' +
        '5," padded "\n' +
        '6,"\ttabbed"\n' +
        '7,plain\n' +
        '8,\n',
    )
  })

  it('quotes header fields by the same rules and keeps empty headers as empty fields', () => {
    const columns = columnsFor([
      { raw: '=h' },
      { raw: 'a,b' },
      { raw: '' },
      { raw: ' padded ' },
    ])
    const data: Dataset = { columns, rows: [['1', '2', '3', '4']] }

    expect(serializeCsv(data, LF)).toBe('=h,"a,b",," padded "\n1,2,3,4\n')
  })

  it('exports a header line only when there are no rows', () => {
    expect(serializeCsv(dataset(['id', 'name'], []), LF)).toBe('id,name\n')
    expect(serializeCsv(dataset(['id', 'name'], []), CRLF)).toBe('id,name\r\n')
  })

  it('preserves Unicode, leading zeros and long identifiers exactly', () => {
    const data = dataset(['id', 'name'], [
      ['007', 'José García'],
      ['000123', '李雷'],
      ['900719925474099312345', 'Zoë Øster 😀'],
    ])

    expect(serializeCsv(data, LF)).toBe(
      'id,name\n007,José García\n000123,李雷\n900719925474099312345,Zoë Øster 😀\n',
    )
  })

  it('keeps embedded CRLF and quotes inside quoted fields intact', () => {
    const data = dataset(['id', 'note'], [['1', 'a"b\r\nc']])

    expect(serializeCsv(data, LF)).toBe('id,note\n1,"a""b\r\nc"\n')
  })

  it('serializes the export edge-case fixture with the expected quoting', () => {
    const result = importCsv(readFileSync(join(FIXTURES, 'export-edge-cases.csv')))
    if (!result.ok) throw new Error('the fixture must import')

    expect(serializeCsv(result.dataset, LF)).toBe(
      'id,note,detail,value\n' +
        '001,"alpha, beta; gamma","say ""hi""",-12.5\n' +
        '002,"line one\nline two",plain,+234 803 000 0000\n' +
        '003,"line A\r\nline B"," padded ",+5\n' +
        '004,=1+2,@SUM(A1),-3\n' +
        '005,José 李,😀,\n' +
        '006,,plain,\n' +
        '007,-2+3,+1-1,-A1\n' +
        '008,tab\tinside," leading","trailing "\n',
    )
  })
})

describe('export delimiter inheritance', () => {
  const data = dataset(['id', 'note'], [
    ['1', 'alpha;beta|comma\there'],
    ['2', 'x,y'],
    ['3', 'say "hi"'],
    ['4', ' padded '],
  ])

  it('quotes the semicolon cell and leaves commas, pipes and tabs bare in a semicolon export', () => {
    expect(serializeCsv(data, { ...LF, delimiter: ';' })).toBe(
      'id;note\n' +
        '1;"alpha;beta|comma\there"\n' +
        '2;x,y\n' +
        '3;"say ""hi"""\n' +
        '4;" padded "\n',
    )
  })

  it('quotes the pipe cell and leaves commas, semicolons and tabs bare in a pipe export', () => {
    expect(serializeCsv(data, { ...LF, delimiter: '|' })).toBe(
      'id|note\n' +
        '1|"alpha;beta|comma\there"\n' +
        '2|x,y\n' +
        '3|"say ""hi"""\n' +
        '4|" padded "\n',
    )
  })

  it('quotes the tab cell and leaves commas, semicolons and pipes bare in a tab export', () => {
    expect(serializeCsv(data, { ...LF, delimiter: '\t' })).toBe(
      'id\tnote\n' +
        '1\t"alpha;beta|comma\there"\n' +
        '2\tx,y\n' +
        '3\t"say ""hi"""\n' +
        '4\t" padded "\n',
    )
  })

  it('re-imports the semicolon fixture with the delimiter it was exported with', () => {
    const first = importCsv(readFileSync(join(FIXTURES, 'semicolon-embedded.csv')))
    if (!first.ok) throw new Error('the fixture must import')
    const delimiter = first.settingsUsed.delimiter

    const text = serializeCsv(first.dataset, {
      bom: false,
      newline: 'lf',
      mitigateFormulaLike: false,
      delimiter,
    })
    const second = importCsv(new TextEncoder().encode(text), { delimiter })

    expect(delimiter).toBe(';')
    expect(text).toBe('id;note\n1;"alpha;beta"\n2;"say ""hi"", done"\n')
    if (!second.ok) throw new Error('the exported file must import')
    expect(second.dataset.rows).toEqual(first.dataset.rows)
  })
})

describe('CSV export byte accounting', () => {
  it('does not construct a UTF-8 encoder when no byte ceiling is configured', () => {
    vi.stubGlobal('TextEncoder', class {
      constructor() {
        throw new Error('TextEncoder should not be used without maxBytes')
      }
    })
    try {
      expect(serializeCsv(dataset(['id'], [['1']]), LF)).toBe('id\\n1\\n')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('enforces maxBytes using UTF-8 output bytes', () => {
    expect(() =>
      serializeCsv(dataset(['id'], [['é']]), { ...LF, maxBytes: 4 }),
    ).toThrow('remaining batch output byte limit')
  })
})

describe('serializeCsvWithStats formula-like mitigation', () => {
  const data = dataset(['=header', 'value'], [
    ['=1+1', '-3'],
    ['+234 803 000 0000', 'plain'],
    ['-2+3', '@SUM(A1)'],
  ])

  it('leaves every value unchanged when mitigation is off', () => {
    const result = serializeCsvWithStats(data, LF)
    const headers = exportHeaders(data.columns)
    const summary = summarizeFormulaLike(headers, data.rows, data.columns)

    expect(result.text).toBe(
      '=header,value\n' +
        '=1+1,-3\n' +
        '+234 803 000 0000,plain\n' +
        '-2+3,@SUM(A1)\n',
    )
    expect(result.mitigatedCount).toBe(0)
    expect(summary.flaggedCellCount + summary.flaggedHeaderCount).toBe(4)
  })

  it('prefixes only flagged values and counts headers and cells', () => {
    const result = serializeCsvWithStats(data, { ...LF, mitigateFormulaLike: true })

    expect(result.text).toBe(
      "'=header,value\n" +
        "'=1+1,-3\n" +
        '+234 803 000 0000,plain\n' +
        "'-2+3,'@SUM(A1)\n",
    )
    expect(result.mitigatedCount).toBe(4)
  })

  it('reports the same count as the detector for every value it changes', () => {
    const headers = exportHeaders(data.columns)
    const summary = summarizeFormulaLike(headers, data.rows, data.columns)
    const result = serializeCsvWithStats(data, { ...LF, mitigateFormulaLike: true })

    expect(result.mitigatedCount).toBe(summary.flaggedCellCount + summary.flaggedHeaderCount)
    expect(result.text).not.toContain("'-3")
    expect(result.text).toContain('+234 803 000 0000')
  })

  it('does not double-prefix values that already start with an apostrophe', () => {
    const already = dataset(['value'], [["'=1+1"]])
    const result = serializeCsvWithStats(already, { ...LF, mitigateFormulaLike: true })

    expect(result.text).toBe("value\n'=1+1\n")
    expect(result.mitigatedCount).toBe(0)
  })
})

describe('CSV round trip', () => {
  const SPECIAL_SETTINGS: Record<string, { encoding?: 'windows-1252'; headerRecordIndex?: number }> = {
    'windows-1252.csv': { encoding: 'windows-1252' },
    'header-on-row-3.csv': { headerRecordIndex: 3 },
  }

  const files = readdirSync(FIXTURES)
    .filter((name) => name.endsWith('.csv'))
    .sort()

  it('round-trips every importable fixture for every BOM and newline combination', () => {
    for (const newline of ['crlf', 'lf'] as const) {
      for (const bom of [false, true]) {
        for (const file of files) {
          const first = importCsv(
            readFileSync(join(FIXTURES, file)),
            SPECIAL_SETTINGS[file] ?? {},
          )
          if (!first.ok) continue

          const text = serializeCsv(first.dataset, {
            bom,
            newline,
            mitigateFormulaLike: false,
            delimiter: first.settingsUsed.delimiter,
          })
          const encoded = new TextEncoder().encode(text)
          const bytes =
            bom === true
              ? new Uint8Array([0xef, 0xbb, 0xbf, ...encoded])
              : encoded
          const second = importCsv(bytes, { delimiter: first.settingsUsed.delimiter })

          expect(second.ok, `${file} ${newline} bom=${String(bom)}`).toBe(true)
          if (!second.ok) continue
          expect(second.dataset.rows, `${file} ${newline} bom=${String(bom)}`).toEqual(
            first.dataset.rows,
          )
        }
      }
    }
  })
})
