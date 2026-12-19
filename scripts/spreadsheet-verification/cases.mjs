// Case definitions for the P13b spreadsheet verification. Expected values are authored here
// from the datasets and from the documented rules in docs/BEHAVIOR.md section 19; they are
// never derived from the export serializer's output.

export const LONG_CELL = 'abcdefghij'.repeat(100)

export const CASES = [
  {
    id: 'A-encoding-bom-off',
    fileName: 'A-encoding-bom-off.csv',
    purpose: 'UTF-8 text without a BOM: accents, Yoruba diacritics, CJK, an emoji',
    headers: ['id', 'name', 'city'],
    rows: [
      ['1', 'José García', 'Zürich'],
      ['2', 'Ẹ̀kọ́ Ìbàdàn', 'Ṣé'],
      ['3', '李雷', '北京'],
      ['4', 'Zoë 😀', 'Ọ̀ṣun'],
    ],
    options: { bom: false, newline: 'crlf', mitigateFormulaLike: false },
  },
  {
    id: 'A-encoding-bom-on',
    fileName: 'A-encoding-bom-on.csv',
    purpose: 'The same UTF-8 text with a BOM',
    headers: ['id', 'name', 'city'],
    rows: [
      ['1', 'José García', 'Zürich'],
      ['2', 'Ẹ̀kọ́ Ìbàdàn', 'Ṣé'],
      ['3', '李雷', '北京'],
      ['4', 'Zoë 😀', 'Ọ̀ṣun'],
    ],
    options: { bom: true, newline: 'crlf', mitigateFormulaLike: false },
  },
  {
    id: 'B-structure-crlf',
    fileName: 'B-structure-crlf.csv',
    purpose: 'Quoting and structure with CRLF record terminators',
    headers: ['id', 'text', 'amount'],
    rows: [
      ['1', 'alpha, beta', 'one'],
      ['2', 'say "hi"', 'two'],
      ['3', 'line one\nline two', 'three'],
      ['4', 'line A\r\nline B', 'four'],
      ['5', ' spaced ', 'five'],
      ['6', '', ''],
      ['7', LONG_CELL, 'seven'],
    ],
    options: { bom: false, newline: 'crlf', mitigateFormulaLike: false },
  },
  {
    id: 'B-structure-lf',
    fileName: 'B-structure-lf.csv',
    purpose: 'The same structure with LF record terminators',
    headers: ['id', 'text', 'amount'],
    rows: [
      ['1', 'alpha, beta', 'one'],
      ['2', 'say "hi"', 'two'],
      ['3', 'line one\nline two', 'three'],
      ['4', 'line A\r\nline B', 'four'],
      ['5', ' spaced ', 'five'],
      ['6', '', ''],
      ['7', LONG_CELL, 'seven'],
    ],
    options: { bom: false, newline: 'lf', mitigateFormulaLike: false },
  },
  {
    id: 'C-numbers-default',
    fileName: 'C-numbers-default.csv',
    purpose: 'Leading zeros, long identifiers, scientific notation and date-looking text',
    headers: ['id', 'code', 'huge16', 'huge20', 'sci1', 'sci2', 'date1', 'date2', 'decimal'],
    rows: [
      [
        '0012',
        '00123',
        '1234567890123456',
        '12345678901234567890',
        '1E+15',
        '1e5',
        '2024-01-02',
        '1/2/2024',
        '00123.50',
      ],
    ],
    options: { bom: false, newline: 'crlf', mitigateFormulaLike: false },
  },
  {
    id: 'D-formulas-off',
    fileName: 'D-formulas-off.csv',
    purpose: 'Harmless formula-like payloads and legitimate lookalikes without mitigation',
    headers: ['id', 'value'],
    rows: [
      ['1', '=1+1'],
      ['2', '=2*3'],
      ['3', '+1+1'],
      ['4', '-1+1'],
      ['5', '@SUM(1,2)'],
      ['6', '\t=1+1'],
      ['7', '\r=1+1'],
      ['8', '-12.5'],
      ['9', '-3'],
      ['10', '+234 803 000 0000'],
      ['11', '+2348030000000'],
      ['12', '(012) 345 6789'],
      ['13', '-'],
      ['14', '+'],
    ],
    options: { bom: false, newline: 'crlf', mitigateFormulaLike: false },
  },
  {
    id: 'D-formulas-on',
    fileName: 'D-formulas-on.csv',
    purpose: 'The same values with the apostrophe mitigation enabled',
    headers: ['id', 'value'],
    rows: [
      ['1', '=1+1'],
      ['2', '=2*3'],
      ['3', '+1+1'],
      ['4', '-1+1'],
      ['5', '@SUM(1,2)'],
      ['6', '\t=1+1'],
      ['7', '\r=1+1'],
      ['8', '-12.5'],
      ['9', '-3'],
      ['10', '+234 803 000 0000'],
      ['11', '+2348030000000'],
      ['12', '(012) 345 6789'],
      ['13', '-'],
      ['14', '+'],
    ],
    options: { bom: false, newline: 'crlf', mitigateFormulaLike: true },
  },
]

const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/
const PHONE_LIKE = /^\+[\d\s().-]{5,}$/

/** The documented rule from docs/BEHAVIOR.md section 19, written out independently. */
export function expectedFormulaLike(value) {
  const first = value.charAt(0)
  if (first === '=' || first === '@' || first === '\t' || first === '\r') return true
  if (first !== '+' && first !== '-') return false
  if (value === '+' || value === '-') return false
  return !PLAIN_NUMBER.test(value) && !PHONE_LIKE.test(value)
}

export function expectedFileValue(value, mitigateFormulaLike) {
  return mitigateFormulaLike && expectedFormulaLike(value) ? `'${value}` : value
}

export function expectedFileGrid(testCase) {
  return {
    headers: testCase.headers.map((value) => expectedFileValue(value, testCase.options.mitigateFormulaLike)),
    rows: testCase.rows.map((row) =>
      row.map((value) => expectedFileValue(value, testCase.options.mitigateFormulaLike)),
    ),
  }
}

export function expectedMitigatedCount(testCase) {
  if (!testCase.options.mitigateFormulaLike) return 0
  let count = 0
  for (const value of testCase.headers) if (expectedFormulaLike(value)) count += 1
  for (const row of testCase.rows) {
    for (const value of row) if (expectedFormulaLike(value)) count += 1
  }
  return count
}

export function toDataset(testCase) {
  return {
    columns: testCase.headers.map((rawHeader, index) => ({
      id: `col${index + 1}`,
      name: rawHeader.trim(),
      occurrence: 1,
      rawHeader,
      synthetic: false,
    })),
    rows: testCase.rows.map((row) => [...row]),
  }
}

export function allCells(testCase) {
  const cells = [...testCase.headers]
  for (const row of testCase.rows) cells.push(...row)
  return cells
}
