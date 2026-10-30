// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { decodeBytes } from '../../../src/core/import/decode'
import type { Encoding } from '../../../src/core/types'

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values)

describe('decodeBytes', () => {
  it('decodes UTF-8 and strips a leading BOM', () => {
    const result = decodeBytes(bytes(0xef, 0xbb, 0xbf, 0x69, 0x64), 'utf-8')

    expect(result.text).toBe('id')
    expect(result.warnings).toEqual([])
  })

  it('decodes windows-1252 bytes with an explicit override', () => {
    const result = decodeBytes(bytes(0x63, 0x61, 0x66, 0xe9), 'windows-1252')

    expect(result.text).toBe('café')
    expect(result.warnings).toEqual([])
  })

  it('treats the ISO-8859-1 label as windows-1252, per WHATWG', () => {
    const result = decodeBytes(bytes(0x80), 'iso-8859-1')

    expect(result.text).toBe('€')
  })

  it('decodes the same bytes differently per encoding', () => {
    const input = bytes(0x63, 0x61, 0x66, 0xe9)
    const encodings: Encoding[] = ['utf-8', 'windows-1252', 'iso-8859-1']

    const texts = encodings.map((encoding) => decodeBytes(input, encoding).text)

    expect(texts).toEqual(['caf\uFFFD', 'café', 'café'])
  })

  it('warns when UTF-8 decoding produced replacement characters', () => {
    const result = decodeBytes(bytes(0x63, 0x61, 0x66, 0xe9), 'utf-8')

    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]?.code).toBe('decode-replacement-characters')
    expect(result.warnings[0]?.message).toContain('encoding')
  })

  it('strips a UTF-8 BOM even when another encoding is selected', () => {
    const result = decodeBytes(bytes(0xef, 0xbb, 0xbf, 0x69, 0x64), 'windows-1252')

    expect(result.text).toBe('id')
  })

  it('does not mutate the input bytes', () => {
    const input = bytes(0xef, 0xbb, 0xbf, 0x61, 0xe9)
    const snapshot = Uint8Array.from(input)

    decodeBytes(input, 'windows-1252')

    expect(Array.from(input)).toEqual(Array.from(snapshot))
  })
})
