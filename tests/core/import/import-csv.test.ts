// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { importCsv } from '../../../src/core/import/import-csv'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

function bytesWithInvalidUtf8Byte(): Uint8Array {
  const prefix = encode('id,name\n1,caf')
  const bytes = new Uint8Array(prefix.length + 1)
  bytes.set(prefix)
  bytes[prefix.length] = 0xe9
  return bytes
}

function warningCodes(result: ReturnType<typeof importCsv>): string[] {
  return result.ok ? result.warnings.map((warning) => warning.code) : []
}

describe('importCsv', () => {
  it('imports a clean UTF-8 CSV with defaults', () => {
    const result = importCsv(encode('id,name\n1,A\n2,B'))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.columns.map((column) => column.name)).toEqual(['id', 'name'])
    expect(result.dataset.rows).toEqual([
      ['1', 'A'],
      ['2', 'B'],
    ])
    expect(result.warnings).toEqual([])
    expect(result.ignoredRecords).toEqual([])
    expect(result.settingsUsed).toEqual({ delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 })
    expect(result.detected).toEqual({ delimiter: ',', delimiterSource: 'detected' })
  })

  it('gives the same dataset with and without a final newline', () => {
    const withNewline = importCsv(encode('id,name\n1,A\n2,B\n'))
    const withoutNewline = importCsv(encode('id,name\n1,A\n2,B'))

    expect(withNewline.ok).toBe(true)
    expect(withoutNewline.ok).toBe(true)
    if (!withNewline.ok || !withoutNewline.ok) return
    expect(withNewline.dataset).toEqual(withoutNewline.dataset)
    expect(withNewline.ignoredRecords).toEqual(withoutNewline.ignoredRecords)
    expect(withNewline.warnings).toEqual(withoutNewline.warnings)
  })

  it('lets a manual delimiter override win over detection', () => {
    const result = importCsv(encode('a;b\n1;2'), { delimiter: ',' })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.columns.map((column) => column.name)).toEqual(['a;b'])
    expect(result.dataset.rows).toEqual([['1;2']])
    expect(result.settingsUsed.delimiter).toBe(',')
    expect(result.detected).toEqual({ delimiter: ',', delimiterSource: 'override' })
  })

  it('warns about invalid UTF-8 and suggests another encoding', () => {
    const result = importCsv(bytesWithInvalidUtf8Byte())

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.rows[0]?.[1]).toBe('caf\uFFFD')
    expect(warningCodes(result)).toContain('decode-replacement-characters')
    const message = result.warnings.find((warning) => warning.code === 'decode-replacement-characters')?.message
    expect(message).toContain('may contain invalid bytes')
    expect(message).toContain('Windows-1252')
    expect(message).not.toContain('are not valid UTF-8')
  })

  it('decodes windows-1252 on request without a replacement warning', () => {
    const result = importCsv(bytesWithInvalidUtf8Byte(), { encoding: 'windows-1252' })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.rows[0]?.[1]).toBe('café')
    expect(warningCodes(result)).not.toContain('decode-replacement-characters')
    expect(result.settingsUsed.encoding).toBe('windows-1252')
  })

  it('strips a leading UTF-8 BOM from the first header', () => {
    const body = encode('id,name\n1,A')
    const bytes = new Uint8Array(body.length + 3)
    bytes.set([0xef, 0xbb, 0xbf])
    bytes.set(body, 3)

    const result = importCsv(bytes)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.dataset.columns[0]?.name).toBe('id')
    expect(result.dataset.columns[0]?.rawHeader).toBe('id')
  })

  it('uses the selected header record and returns earlier records as ignored', () => {
    const result = importCsv(encode('meta\nmeta2\nid,name\n1,A'), { headerRecordIndex: 3 })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.ignoredRecords).toEqual([['meta'], ['meta2']])
    expect(result.dataset.columns.map((column) => column.name)).toEqual(['id', 'name'])
    expect(result.dataset.rows).toEqual([['1', 'A']])
    expect(result.settingsUsed.headerRecordIndex).toBe(3)
  })

  it('returns parser errors with a record index for malformed CSV', () => {
    const result = importCsv(encode('id,name\n1,"oops'))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((error) => error.code)).toEqual(['parse-error'])
    expect(result.errors[0]?.recordIndexes).toEqual([2])
  })

  it('rejects an empty file with a clear error', () => {
    const empty = importCsv(new Uint8Array(0))
    const newlineOnly = importCsv(encode('\n'))

    expect(empty.ok).toBe(false)
    expect(newlineOnly.ok).toBe(false)
    if (empty.ok || newlineOnly.ok) return
    expect(empty.errors[0]?.code).toBe('empty-file')
    expect(newlineOnly.errors[0]?.code).toBe('empty-file')
  })

  it('rejects a header record that does not exist', () => {
    const result = importCsv(encode('id,name\n1,A'), { headerRecordIndex: 3 })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]?.code).toBe('header-row-out-of-range')
  })

  it('reports a delimiter fallback for single-column files without warning', () => {
    const result = importCsv(encode('one\ntwo'))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.detected).toEqual({ delimiter: ',', delimiterSource: 'fallback' })
    expect(warningCodes(result)).not.toContain('delimiter-undetectable')
    expect(result.dataset.columns.map((column) => column.name)).toEqual(['one'])
    expect(result.dataset.rows).toEqual([['two']])
  })

  it('still warns on fallback when the text carries a delimiter it could not decide on', () => {
    const notes = Array.from({ length: 60 }, (_, index) => `note ${index}`).join('\n')
    const result = importCsv(encode(`${notes}\nid,name\n1,A\n`))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.detected).toEqual({ delimiter: ',', delimiterSource: 'fallback' })
    expect(warningCodes(result)).toContain('delimiter-undetectable')
  })

  it('does not mutate the input bytes', () => {
    const input = encode('id,name\n1,A\n')
    const snapshot = Uint8Array.from(input)

    importCsv(input)

    expect(Array.from(input)).toEqual(Array.from(snapshot))
  })

  it('does not mutate the input bytes of a file that gains synthetic columns', () => {
    const input = encode('id,name\n1,A,extra,more\n2,B\n')
    const snapshot = Uint8Array.from(input)

    const result = importCsv(input)

    expect(Array.from(input)).toEqual(Array.from(snapshot))
    if (result.ok) expect(result.dataset.columns).toHaveLength(4)
  })

  it('is deterministic for the same input and settings', () => {
    const input = encode(' a ,b\n1,2,3\n4\n\n5,6')

    expect(importCsv(input, { delimiter: ';' })).toEqual(importCsv(input, { delimiter: ';' }))
  })

  it('is deterministic for ragged input with colliding display names', () => {
    const input = encode('Name,Name,Name (2),,\n1,a,b,c,d\n2,e,f\n3,g,h,i,j,k\n')

    expect(importCsv(input)).toEqual(importCsv(input))
  })

  it('warns above 200,000 records', () => {
    const result = importCsv(encode(`id\n${'1\n'.repeat(200_000)}`))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(warningCodes(result)).toContain('many-rows')
    expect(result.dataset.rows).toHaveLength(200_000)
  })

  it('hard-stops above 500,000 records', () => {
    const result = importCsv(encode(`id\n${'1\n'.repeat(500_000)}`))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((error) => error.code)).toEqual(['too-many-rows'])
  })

  it('warns above 20 MiB', () => {
    const bytes = new Uint8Array(20 * 1024 * 1024 + 1).fill(0x61)

    const result = importCsv(bytes)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(warningCodes(result)).toContain('large-file')
  })

  it('hard-stops above 50 MiB before decoding', () => {
    const result = importCsv(new Uint8Array(50 * 1024 * 1024 + 1))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((error) => error.code)).toEqual(['file-too-large'])
  })
})
