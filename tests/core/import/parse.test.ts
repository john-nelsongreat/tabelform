// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  detectDelimiter,
  parseCsv,
  stripFinalLineTerminator,
} from '../../../src/core/import/parse'

describe('stripFinalLineTerminator', () => {
  it('removes one trailing LF', () => {
    expect(stripFinalLineTerminator('a,b\n1,2\n')).toBe('a,b\n1,2')
  })

  it('removes one trailing CRLF as a unit', () => {
    expect(stripFinalLineTerminator('a,b\r\n1,2\r\n')).toBe('a,b\r\n1,2')
  })

  it('leaves text without a trailing terminator unchanged', () => {
    expect(stripFinalLineTerminator('a,b\n1,2')).toBe('a,b\n1,2')
  })

  it('removes exactly one of several trailing terminators', () => {
    expect(stripFinalLineTerminator('a\n\n')).toBe('a\n')
  })
})

describe('detectDelimiter', () => {
  it.each([
    ['comma', 'a,b\n1,2', ','],
    ['semicolon', 'a;b\n1;2', ';'],
    ['tab', 'a\tb\n1\t2', '\t'],
    ['pipe', 'a|b\n1|2', '|'],
  ])('detects a %s delimiter', (_label, text, expected) => {
    expect(detectDelimiter(text)).toEqual({ delimiter: expected, source: 'detected' })
  })

  it('detects a delimiter when the file ends with a newline', () => {
    expect(detectDelimiter('a,b\n1,2\n')).toEqual({ delimiter: ',', source: 'detected' })
  })

  it('ignores blank lines while guessing', () => {
    expect(detectDelimiter('a,b\n\n1,2\n')).toEqual({ delimiter: ',', source: 'detected' })
  })

  it('falls back to comma for single-column text and reports it', () => {
    expect(detectDelimiter('a\nb\nc')).toEqual({ delimiter: ',', source: 'fallback' })
  })

  it('falls back to comma for empty text', () => {
    expect(detectDelimiter('')).toEqual({ delimiter: ',', source: 'fallback' })
  })
})

describe('parseCsv', () => {
  it('does not invent a record from a final newline', () => {
    const withNewline = parseCsv('a,b\n1,2\n', ',')
    const withoutNewline = parseCsv('a,b\n1,2', ',')

    expect(withNewline.records).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
    expect(withNewline.records).toEqual(withoutNewline.records)
    expect(withNewline.errors).toEqual([])
  })

  it('keeps genuinely blank lines between records', () => {
    const result = parseCsv('a,b\n\n1,2', ',')

    expect(result.records).toEqual([['a', 'b'], [''], ['1', '2']])
  })

  it('keeps embedded newlines and delimiters inside quoted cells', () => {
    const text = 'id,note\n1,"first line\nsecond, with comma"\n2,plain'
    const result = parseCsv(text, ',')

    expect(result.records).toEqual([
      ['id', 'note'],
      ['1', 'first line\nsecond, with comma'],
      ['2', 'plain'],
    ])
    expect(result.errors).toEqual([])
  })

  it('parses LF and CRLF input to identical records', () => {
    const lf = parseCsv('a,b\n1,2\n3,4', ',')
    const crlf = parseCsv('a,b\r\n1,2\r\n3,4', ',')

    expect(crlf.records).toEqual(lf.records)
  })

  it('reports an unterminated quote with its 1-based record index', () => {
    const result = parseCsv('a,b\n1,"oops\n2,3', ',')

    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]?.code).toBe('parse-error')
    expect(result.errors[0]?.recordIndexes).toEqual([2])
    expect(result.errors[0]?.message).toContain('MissingQuotes')
  })

  it('keeps leading zeros and long identifiers as exact strings', () => {
    const result = parseCsv('id,amount\n007,00123\n900719925474099312345,42', ',')

    expect(result.records[1]).toEqual(['007', '00123'])
    expect(result.records[2]).toEqual(['900719925474099312345', '42'])
  })
})
