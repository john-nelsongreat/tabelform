import { describe, expect, it } from 'vitest'
import {
  compileExpression,
  extractExpressionColumnReferences,
  evaluateExpression,
  expressionValueToCell,
  type ExpressionColumn,
} from '../../../src/core/shared/expression'

const columns: ExpressionColumn[] = [
  { id: 'amount', name: 'Amount', occurrence: 1, dataType: 'string' },
  { id: 'amount-2', name: 'Amount', occurrence: 2, dataType: 'string' },
  { id: 'name', name: 'Name', occurrence: 1, dataType: 'string' },
  { id: 'active', name: 'Active', occurrence: 1, dataType: 'boolean' },
]

function compile(source: string) {
  const result = compileExpression(source, columns)
  if (!result.ok) throw new Error(result.errors.map((error) => error.message).join('; '))
  return result.expression
}

describe('safe calculated expression language', () => {
  it('parses precedence, explicit numeric conversion and deterministic rounding', () => {
    const expression = compile('ROUND(NUMBER(COL("Amount")) * 1.2 + 2, 2)')
    expect(evaluateExpression(expression, ['10', '20', 'Ada', 'TRUE'])).toEqual({ ok: true, value: 14 })
    expect(expression.dependencies).toEqual([{ columnId: 'amount', name: 'Amount', occurrence: 1 }])
  })

  it('resolves duplicate header occurrences explicitly', () => {
    const expression = compile('NUMBER(COL("Amount", 2)) / 4')
    expect(evaluateExpression(expression, ['10', '20', 'Ada', 'TRUE'])).toEqual({ ok: true, value: 5 })
    expect(expression.dependencies.map((dependency) => dependency.columnId)).toEqual(['amount-2'])
  })

  it('supports string functions, comparisons and conditional expressions', () => {
    const expression = compile('IF(UPPER(TRIM(COL("Name"))) = "ADA", CONCAT("Hello ", COL("Name")), "Other")')
    expect(evaluateExpression(expression, ['10', '20', 'Ada', 'TRUE'])).toEqual({ ok: true, value: 'Hello Ada' })
    expect(evaluateExpression(expression, ['10', '20', 'Grace', 'TRUE'])).toEqual({ ok: true, value: 'Other' })
  })

  it('propagates nulls and lets COALESCE provide an explicit fallback', () => {
    const expression = compile('COALESCE(NUMBER(COL("Amount")) / 2, 0)')
    expect(evaluateExpression(expression, ['', '20', 'Ada', 'TRUE'])).toEqual({ ok: true, value: 0 })
    expect(expressionValueToCell(null)).toBe('')
    expect(expressionValueToCell(true)).toBe('TRUE')
  })

  it('reports divide-by-zero and leaves the caller able to isolate a row error', () => {
    const expression = compile('NUMBER(COL("Amount")) / 0')
    expect(evaluateExpression(expression, ['12', '20', 'Ada', 'TRUE'])).toEqual({
      ok: false,
      error: { code: 'divide-by-zero', message: 'Division by zero is not allowed; the calculated cell is left blank.' },
    })
  })

  it('short-circuits IF and COALESCE so unused expressions do not fail', () => {
    const conditional = compile('IF(FALSE, 1 / 0, 7)')
    const fallback = compile('COALESCE(5, 1 / 0)')
    expect(evaluateExpression(conditional, [])).toEqual({ ok: true, value: 7 })
    expect(evaluateExpression(fallback, [])).toEqual({ ok: true, value: 5 })
  })

  it('rejects unknown columns, functions, malformed syntax and type mismatches', () => {
    expect(compileExpression('COL("Missing")', columns)).toMatchObject({ ok: false, errors: [{ code: 'unknown-column' }] })
    expect(compileExpression('EXEC("anything")', columns)).toMatchObject({ ok: false, errors: [{ code: 'unknown-function' }] })
    expect(compileExpression('NUMBER(COL("Amount")', columns)).toMatchObject({ ok: false, errors: [{ code: 'syntax' }] })
    expect(compileExpression('COL("Name") * 2', columns)).toMatchObject({ ok: false, errors: [{ code: 'type-mismatch' }] })
  })

  it('does not interpret code, property access, imports or arbitrary function names', () => {
    for (const source of [
      'window.alert("x")',
      'GLOBALThis',
      'fetch("https://example.com")',
      'constructor("x")',
      'new Function("return 1")',
      'COL("Name").constructor',
    ]) {
      expect(compileExpression(source, columns).ok).toBe(false)
    }
  })

  it('is deterministic across repeated evaluations and treats invalid numeric text as null', () => {
    const expression = compile('COALESCE(NUMBER(COL("Amount")), 99) + 1')
    const first = evaluateExpression(expression, ['not-a-number', '20', 'Ada', 'TRUE'])
    expect(evaluateExpression(expression, ['not-a-number', '20', 'Ada', 'TRUE'])).toEqual(first)
    expect(first).toEqual({ ok: true, value: 100 })
  })
})


  it('supports explicit boolean and ISO date conversion without locale guessing', () => {
    const booleanExpression = compile('IF(BOOLEAN(COL("Active")), "yes", "no")')
    expect(evaluateExpression(booleanExpression, ['10', '20', 'Ada', 'TRUE'])).toEqual({ ok: true, value: 'yes' })
    const dateExpression = compile('DAYS_BETWEEN(DATE("2026-01-01"), DATE("2026-01-11"))')
    expect(evaluateExpression(dateExpression, [])).toEqual({ ok: true, value: 10 })
    const yearExpression = compile('YEAR(DATE("2026-12-21"))')
    expect(evaluateExpression(yearExpression, [])).toEqual({ ok: true, value: 2026 })
  })

  it('returns null for invalid numeric, boolean and date conversions', () => {
    expect(evaluateExpression(compile('NUMBER(COL("Name"))'), ['10', '20', 'not-a-number', 'TRUE'])).toEqual({ ok: true, value: null })
    expect(evaluateExpression(compile('BOOLEAN(COL("Name"))'), ['10', '20', 'maybe', 'TRUE'])).toEqual({ ok: true, value: null })
    expect(evaluateExpression(compile('DATE("2026-02-31")'), [])).toEqual({ ok: true, value: null })
  })


  it('extracts duplicate-header references for recipe preflight without evaluating expressions', () => {
    expect(extractExpressionColumnReferences('CONCAT(COL("Amount"), COL("Amount", 2))')).toEqual({
      ok: true,
      references: [
        { name: 'Amount', occurrence: 1 },
        { name: 'Amount', occurrence: 2 },
      ],
    })
  })

  it('rejects excessive nesting before evaluation', () => {
    const nested = '('.repeat(70) + '1' + ')'.repeat(70)
    expect(compileExpression(nested, columns)).toMatchObject({ ok: false, errors: [{ code: 'syntax' }] })
  })


  it('distinguishes an excluded null dependency from a real empty string', () => {
    const expression = compile('COALESCE(COL("Name"), "fallback")')
    expect(evaluateExpression(expression, [null, '20', 'Ada', 'TRUE'])).toEqual({ ok: true, value: 'fallback' })
    expect(evaluateExpression(expression, ['10', '20', '', 'TRUE'])).toEqual({ ok: true, value: '' })
  })
