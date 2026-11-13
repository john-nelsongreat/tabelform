// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { createExportSummary } from '../../../src/core/export/result'
import { importCsv } from '../../../src/core/import/import-csv'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

// Built from a code point so the emoji never has to appear in this file.
const EMOJI = String.fromCodePoint(0x1f600)

function nonAsciiCellCount(csv: string): number {
  const imported = importCsv(encode(csv), {})
  if (!imported.ok) throw new Error(`the test CSV should import: ${csv}`)
  return createExportSummary(imported.dataset).nonAsciiCellCount
}

describe('createExportSummary nonAsciiCellCount', () => {
  it('counts no cells for ASCII-only data', () => {
    expect(nonAsciiCellCount('id,name\n1,Ada\n2,Grace\n')).toBe(0)
  })

  it('counts cells with accented characters', () => {
    expect(nonAsciiCellCount('id,name\n1,José\n2,André\n3,Ada\n')).toBe(2)
  })

  it('counts cells with Yoruba characters', () => {
    expect(nonAsciiCellCount('id,name\n1,Adékúnlé\n2,Ọlá\n3,Ada\n')).toBe(2)
  })

  it('counts cells with CJK characters', () => {
    expect(nonAsciiCellCount('id,city\n1,東京\n2,北京\n3,Paris\n')).toBe(2)
  })

  it('counts a cell with an emoji once', () => {
    expect(nonAsciiCellCount(`id,note\n1,${EMOJI}\n2,plain\n`)).toBe(1)
  })

  it('counts each qualifying cell once no matter how many non-ASCII characters it holds', () => {
    expect(nonAsciiCellCount('id,name\n1,Àdàkẹ́ Ọlọ́run\n2,aéiouü\n')).toBe(2)
  })

  it('counts non-ASCII headers', () => {
    expect(nonAsciiCellCount('id,näme\n1,Ada\n')).toBe(1)
  })

  it('counts a mix of non-ASCII headers and cells', () => {
    expect(nonAsciiCellCount('id,näme,city\n1,Ada,Lagos\n2,José,東京\n')).toBe(3)
  })

  it('counts nothing for empty data', () => {
    expect(nonAsciiCellCount('id,name\n')).toBe(0)
  })

  it('treats empty cells as ASCII', () => {
    expect(nonAsciiCellCount('id,name\n1,\n')).toBe(0)
  })
})
