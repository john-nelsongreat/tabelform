import { describe, expect, it } from 'vitest'
import { CASES, allCells, expectedFileGrid, expectedMitigatedCount } from '../../scripts/spreadsheet-verification/cases.mjs'
import { isHarmlessPayload } from '../../scripts/spreadsheet-verification/guard.mjs'

const HARMLESS = [
  '=1+1',
  '=2*3',
  '+1+1',
  '-1+1',
  '@SUM(1,2)',
  '\t=1+1',
  '\r=1+1',
  '-12.5',
  '-3',
  '+234 803 000 0000',
  '+2348030000000',
  '(012) 345 6789',
  '-',
  '+',
  '',
  'alpha, beta',
  'say "hi"',
  'line one\nline two',
  ' spaced ',
  'José García',
  'Ẹ̀kọ́ Ìbàdàn',
  '李雷',
  'Zoë 😀',
  '00123',
  '2024-01-02',
]

const DANGEROUS = [
  "=cmd|' /C calc'!A0",
  'http://example.com',
  'https://example.com',
  '\\\\server\\share',
  '=HYPERLINK("http://example.com","click")',
  '=1+1|2',
  '=1+1!',
  '=powershell -c calc',
  'file:///C:/Windows/System32/calc.exe',
  '..\\..\\secret.txt',
  'run.exe',
  '=WEBSERVICE("http://example.com")',
  '=IMPORTDATA("http://example.com")',
  '=DDE("cmd";"/C calc";"__DdeLink__0_0")',
  '=REGISTER("x")',
]

describe('isHarmlessPayload', () => {
  for (const value of HARMLESS) {
    it(`accepts ${JSON.stringify(value)}`, () => {
      expect(isHarmlessPayload(value)).toBe(true)
    })
  }

  for (const value of DANGEROUS) {
    it(`rejects ${JSON.stringify(value)}`, () => {
      expect(isHarmlessPayload(value)).toBe(false)
    })
  }

  it('rejects non-strings', () => {
    expect(isHarmlessPayload(undefined)).toBe(false)
    expect(isHarmlessPayload(42)).toBe(false)
    expect(isHarmlessPayload(null)).toBe(false)
  })

  it('does not accept unknown formulas that contain no forbidden token', () => {
    expect(isHarmlessPayload('=EVIL(1)')).toBe(false)
    expect(isHarmlessPayload('=1+1,2')).toBe(false)
  })
})

describe('generated cases', () => {
  it('defines exactly the seven planned cases', () => {
    expect(CASES.map((testCase) => testCase.id)).toEqual([
      'A-encoding-bom-off',
      'A-encoding-bom-on',
      'B-structure-crlf',
      'B-structure-lf',
      'C-numbers-default',
      'D-formulas-off',
      'D-formulas-on',
    ])
  })

  it('passes the guard for every dataset cell and every expected file cell', () => {
    for (const testCase of CASES) {
      const fileGrid = expectedFileGrid(testCase)
      const cells = [...allCells(testCase), ...fileGrid.headers, ...fileGrid.rows.flat()]
      for (const value of cells) {
        expect(isHarmlessPayload(value), `${testCase.id}: ${JSON.stringify(value)}`).toBe(true)
      }
    }
  })

  it('predicts seven mitigated values for the mitigation-on case and zero otherwise', () => {
    const byId = new Map(CASES.map((testCase) => [testCase.id, testCase]))
    expect(expectedMitigatedCount(byId.get('D-formulas-on'))).toBe(7)
    expect(expectedMitigatedCount(byId.get('D-formulas-off'))).toBe(0)
    expect(expectedMitigatedCount(byId.get('A-encoding-bom-off'))).toBe(0)
  })

  it('wraps only flagged values in the expected mitigated file grid', () => {
    const testCase = CASES.find((candidate) => candidate.id === 'D-formulas-on')
    const fileGrid = expectedFileGrid(testCase)
    expect(fileGrid.rows[0]).toEqual(['1', "'=1+1"])
    expect(fileGrid.rows[6]).toEqual(['7', "'\r=1+1"])
    expect(fileGrid.rows[7]).toEqual(['8', '-12.5'])
    expect(fileGrid.rows[12]).toEqual(['13', '-'])
  })
})
