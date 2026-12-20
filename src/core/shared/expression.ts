export type ExpressionDataType = 'string' | 'number' | 'boolean' | 'date'
export type ExpressionValue = string | number | boolean | null

export interface ExpressionColumn {
  id: string
  name: string
  occurrence: number
  dataType: ExpressionDataType
}

export interface ExpressionCompileError {
  code: 'syntax' | 'unknown-column' | 'unknown-function' | 'invalid-arguments' | 'type-mismatch'
  message: string
  position: number
}

export interface ExpressionEvaluationError {
  code: 'divide-by-zero' | 'numeric-overflow' | 'invalid-value'
  message: string
}

type ValueType = ExpressionDataType | 'null'
type TokenKind = 'number' | 'string' | 'identifier' | 'operator' | 'punctuation' | 'eof'
interface Token { kind: TokenKind; value: string; position: number }

type RawNode =
  | { kind: 'literal'; value: ExpressionValue; position: number }
  | { kind: 'call'; name: string; args: RawNode[]; position: number }
  | { kind: 'unary'; operator: '-' | '+' | 'NOT'; operand: RawNode; position: number }
  | { kind: 'binary'; operator: string; left: RawNode; right: RawNode; position: number }

type TypedNode =
  | { kind: 'literal'; value: ExpressionValue; valueType: ValueType }
  | { kind: 'column'; index: number; dataType: ExpressionDataType }
  | { kind: 'unary'; operator: '-' | '+' | 'NOT'; operand: TypedNode; valueType: ValueType }
  | { kind: 'binary'; operator: string; left: TypedNode; right: TypedNode; valueType: ValueType }
  | { kind: 'call'; name: string; args: TypedNode[]; valueType: ValueType }

export interface CompiledExpression {
  source: string
  ast: TypedNode
  resultType: ValueType
  dependencies: readonly { columnId: string; name: string; occurrence: number }[]
}

export type CompileExpressionResult =
  | { ok: true; expression: CompiledExpression }
  | { ok: false; errors: readonly ExpressionCompileError[] }

export type EvaluateExpressionResult =
  | { ok: true; value: ExpressionValue }
  | { ok: false; error: ExpressionEvaluationError }

class ExpressionFailure extends Error {
  readonly code: ExpressionCompileError['code']
  readonly position: number
  constructor(code: ExpressionCompileError['code'], message: string, position: number) {
    super(message)
    this.code = code
    this.position = position
  }
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let index = 0
  while (index < source.length) {
    const character = source[index]!
    if (/\s/.test(character)) { index += 1; continue }
    const position = index
    if (character === '"' || character === "'") {
      const quote = character
      index += 1
      let value = ''
      let closed = false
      while (index < source.length) {
        const current = source[index]!
        if (current === quote) { index += 1; closed = true; break }
        if (current === '\\') {
          index += 1
          const escaped = source[index]
          if (escaped === undefined) break
          const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"', "'": "'" }
          value += escapes[escaped] ?? escaped
          index += 1
        } else { value += current; index += 1 }
      }
      if (!closed) throw new ExpressionFailure('syntax', 'The string literal is not closed.', position)
      tokens.push({ kind: 'string', value, position })
      continue
    }
    if (/[0-9]/.test(character) || (character === '.' && /[0-9]/.test(source[index + 1] ?? ''))) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(index))
      if (!match) throw new ExpressionFailure('syntax', 'Invalid numeric literal.', position)
      if (!Number.isFinite(Number(match[0]))) throw new ExpressionFailure('syntax', 'Numeric literals must be finite.', position)
      tokens.push({ kind: 'number', value: match[0], position })
      index += match[0].length
      continue
    }
    if (/[A-Za-z_]/.test(character)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(index))!
      tokens.push({ kind: 'identifier', value: match[0].toUpperCase(), position })
      index += match[0].length
      continue
    }
    const pair = source.slice(index, index + 2)
    if (['>=', '<=', '!=', '<>'].includes(pair)) {
      tokens.push({ kind: 'operator', value: pair === '<>' ? '!=' : pair, position })
      index += 2
      continue
    }
    if ('+-*/%=<>'.includes(character)) {
      tokens.push({ kind: 'operator', value: character, position })
      index += 1
      continue
    }
    if ('(),'.includes(character)) {
      tokens.push({ kind: 'punctuation', value: character, position })
      index += 1
      continue
    }
    throw new ExpressionFailure('syntax', 'Unexpected character "' + character + '".', position)
  }
  if (tokens.length > 256) throw new ExpressionFailure('syntax', 'The expression is too complex. Reduce the number of tokens.', source.length)
  tokens.push({ kind: 'eof', value: '', position: source.length })
  return tokens
}

class Parser {
  private cursor = 0
  private depth = 0
  constructor(private readonly tokens: readonly Token[]) {}
  private current(): Token { return this.tokens[this.cursor]! }
  private take(): Token { const token = this.current(); this.cursor += 1; return token }
  private accept(value: string): boolean {
    if (this.current().value !== value) return false
    this.take()
    return true
  }
  private expect(value: string): Token {
    const token = this.current()
    if (token.value !== value) throw new ExpressionFailure('syntax', 'Expected "' + value + '".', token.position)
    return this.take()
  }
  parse(): RawNode {
    const node = this.expression(0)
    if (this.current().kind !== 'eof') throw new ExpressionFailure('syntax', 'Unexpected token "' + this.current().value + '".', this.current().position)
    return node
  }
  private expression(minimum: number): RawNode {
    this.depth += 1
    if (this.depth > 64) {
      this.depth -= 1
      throw new ExpressionFailure('syntax', 'The expression is nested too deeply.', this.current().position)
    }
    try {
    let left = this.prefix()
    while (true) {
      const token = this.current()
      const operator = token.kind === 'identifier' && ['AND', 'OR'].includes(token.value) ? token.value : token.value
      const precedence = this.precedence(operator)
      if (precedence < minimum) break
      this.take()
      const right = this.expression(precedence + 1)
      left = { kind: 'binary', operator, left, right, position: token.position }
    }
    return left
    } finally {
      this.depth -= 1
    }
  }
  private prefix(): RawNode {
    const token = this.take()
    if (token.kind === 'number') return { kind: 'literal', value: Number(token.value), position: token.position }
    if (token.kind === 'string') return { kind: 'literal', value: token.value, position: token.position }
    if (token.kind === 'operator' && ['-', '+'].includes(token.value)) {
      return { kind: 'unary', operator: token.value as '-' | '+', operand: this.expression(7), position: token.position }
    }
    if (token.kind === 'identifier' && token.value === 'NOT') {
      return { kind: 'unary', operator: 'NOT', operand: this.expression(7), position: token.position }
    }
    if (token.kind === 'punctuation' && token.value === '(') {
      const expression = this.expression(0)
      this.expect(')')
      return expression
    }
    if (token.kind === 'identifier') {
      if (token.value === 'TRUE') return { kind: 'literal', value: true, position: token.position }
      if (token.value === 'FALSE') return { kind: 'literal', value: false, position: token.position }
      if (token.value === 'NULL') return { kind: 'literal', value: null, position: token.position }
      if (!this.accept('(')) throw new ExpressionFailure('syntax', 'A name must be a supported function call.', token.position)
      const args: RawNode[] = []
      if (!this.accept(')')) {
        do { args.push(this.expression(0)) } while (this.accept(','))
        this.expect(')')
      }
      return { kind: 'call', name: token.value, args, position: token.position }
    }
    throw new ExpressionFailure('syntax', 'Expected a value, column reference or function call.', token.position)
  }
  private precedence(operator: string): number {
    if (operator === 'OR') return 1
    if (operator === 'AND') return 2
    if (['=', '!=', '>', '>=', '<', '<='].includes(operator)) return 3
    if (['+', '-'].includes(operator)) return 4
    if (['*', '/', '%'].includes(operator)) return 5
    return -1
  }
}

function isNumeric(type: ValueType): boolean { return type === 'number' || type === 'null' }
function compatible(left: ValueType, right: ValueType): boolean { return left === right || left === 'null' || right === 'null' }

function typecheck(
  node: RawNode,
  columns: readonly ExpressionColumn[],
  dependencies: Map<string, { columnId: string; name: string; occurrence: number }>,
): TypedNode {
  if (node.kind === 'literal') {
    const valueType: ValueType = node.value === null ? 'null' : typeof node.value === 'number' ? 'number' : typeof node.value === 'boolean' ? 'boolean' : 'string'
    return { kind: 'literal', value: node.value, valueType }
  }
  if (node.kind === 'unary') {
    const operand = typecheck(node.operand, columns, dependencies)
    const valid = node.operator === 'NOT' ? operand.valueType === 'boolean' || operand.valueType === 'null' : isNumeric(operand.valueType)
    if (!valid) throw new ExpressionFailure('type-mismatch', 'Operator ' + node.operator + ' does not accept ' + operand.valueType + '.', node.position)
    return { kind: 'unary', operator: node.operator, operand, valueType: node.operator === 'NOT' ? 'boolean' : 'number' }
  }
  if (node.kind === 'binary') {
    const left = typecheck(node.left, columns, dependencies)
    const right = typecheck(node.right, columns, dependencies)
    if (['+', '-', '*', '/', '%'].includes(node.operator)) {
      if (!isNumeric(left.valueType) || !isNumeric(right.valueType)) throw new ExpressionFailure('type-mismatch', 'Arithmetic operators require numbers. Wrap text columns in NUMBER(COL("Name")).', node.position)
      return { kind: 'binary', operator: node.operator, left, right, valueType: 'number' }
    }
    if (['AND', 'OR'].includes(node.operator)) {
      if (!['boolean', 'null'].includes(left.valueType) || !['boolean', 'null'].includes(right.valueType)) throw new ExpressionFailure('type-mismatch', 'AND and OR require boolean values.', node.position)
      return { kind: 'binary', operator: node.operator, left, right, valueType: 'boolean' }
    }
    if (!compatible(left.valueType, right.valueType)) throw new ExpressionFailure('type-mismatch', 'Cannot compare ' + left.valueType + ' with ' + right.valueType + '.', node.position)
    if (['>', '>=', '<', '<='].includes(node.operator) && !['number', 'string', 'date', 'null'].includes(left.valueType)) {
      throw new ExpressionFailure('type-mismatch', 'Ordering comparisons require numbers, dates or text.', node.position)
    }
    return { kind: 'binary', operator: node.operator, left, right, valueType: 'boolean' }
  }
  const args = node.args.map((argument) => typecheck(argument, columns, dependencies))
  const name = node.name
  if (name === 'COL') {
    if (node.args.length < 1 || node.args.length > 2 || node.args[0]?.kind !== 'literal' || typeof node.args[0].value !== 'string') {
      throw new ExpressionFailure('invalid-arguments', 'COL expects a quoted column name and an optional occurrence number.', node.position)
    }
    const columnName = node.args[0].value
    const occurrenceNode = node.args[1]
    const occurrence = occurrenceNode?.kind === 'literal' && typeof occurrenceNode.value === 'number' && Number.isInteger(occurrenceNode.value) ? occurrenceNode.value : 1
    if (occurrenceNode !== undefined && (occurrenceNode.kind !== 'literal' || typeof occurrenceNode.value !== 'number' || !Number.isInteger(occurrenceNode.value) || occurrenceNode.value < 1)) {
      throw new ExpressionFailure('invalid-arguments', 'COL occurrence must be a positive integer literal.', node.position)
    }
    const index = columns.findIndex((column) => column.name === columnName && column.occurrence === occurrence)
    if (index < 0) throw new ExpressionFailure('unknown-column', 'Column "' + columnName + '" occurrence ' + occurrence + ' does not exist.', node.position)
    const column = columns[index]!
    dependencies.set(column.id, { columnId: column.id, name: column.name, occurrence: column.occurrence })
    return { kind: 'column', index, dataType: column.dataType }
  }
  const count = args.length
  const requireCount = (minimum: number, maximum = minimum) => {
    if (count < minimum || count > maximum) throw new ExpressionFailure('invalid-arguments', name + ' expects ' + (minimum === maximum ? String(minimum) : minimum + ' to ' + maximum) + ' argument(s).', node.position)
  }
  const requireType = (index: number, expected: ValueType | readonly ValueType[]) => {
    const actual = args[index]?.valueType
    const allowed = Array.isArray(expected) ? expected : [expected]
    if (actual === undefined || !allowed.includes(actual)) throw new ExpressionFailure('type-mismatch', name + ' argument ' + (index + 1) + ' must be ' + allowed.join(' or ') + '.', node.position)
  }
  let valueType: ValueType
  switch (name) {
    case 'NUMBER':
      requireCount(1); requireType(0, ['string', 'date', 'number', 'null']); valueType = 'number'; break
    case 'BOOLEAN':
      requireCount(1); requireType(0, ['string', 'boolean', 'null']); valueType = 'boolean'; break
    case 'DATE':
      requireCount(1); requireType(0, ['string', 'date', 'null']); valueType = 'date'; break
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
      requireCount(1); requireType(0, ['date', 'null']); valueType = 'number'; break
    case 'DAYS_BETWEEN':
      requireCount(2); requireType(0, ['date', 'null']); requireType(1, ['date', 'null']); valueType = 'number'; break
    case 'TEXT':
      requireCount(1); valueType = 'string'; break
    case 'CONCAT':
      requireCount(1, 32); valueType = 'string'; break
    case 'UPPER':
    case 'LOWER':
    case 'TRIM':
      requireCount(1); requireType(0, ['string', 'date', 'null']); valueType = 'string'; break
    case 'LEN':
      requireCount(1); requireType(0, ['string', 'date', 'null']); valueType = 'number'; break
    case 'ABS':
      requireCount(1); requireType(0, ['number', 'null']); valueType = 'number'; break
    case 'ROUND':
      requireCount(1, 2); requireType(0, ['number', 'null']); if (count === 2) requireType(1, 'number'); valueType = 'number'; break
    case 'MIN':
    case 'MAX':
      requireCount(1, 32); args.forEach((_, index) => requireType(index, ['number', 'null'])); valueType = 'number'; break
    case 'IF':
      requireCount(3); requireType(0, ['boolean', 'null'])
      if (!compatible(args[1]!.valueType, args[2]!.valueType)) throw new ExpressionFailure('type-mismatch', 'IF result branches must have compatible types.', node.position)
      valueType = args[1]!.valueType === 'null' ? args[2]!.valueType : args[1]!.valueType; break
    case 'COALESCE':
      requireCount(1, 32)
      valueType = args.find((argument) => argument.valueType !== 'null')?.valueType ?? 'null'
      if (args.some((argument) => !compatible(argument.valueType, valueType))) throw new ExpressionFailure('type-mismatch', 'COALESCE arguments must have compatible types.', node.position)
      break
    case 'ISBLANK':
      requireCount(1); valueType = 'boolean'; break
    default:
      throw new ExpressionFailure('unknown-function', 'Function ' + name + ' is not supported.', node.position)
  }
  return { kind: 'call', name, args, valueType }
}


function parseIsoDate(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(timestamp).toISOString().slice(0, 10) !== value) return null
  return value
}

function parseNumber(value: string): number | null {
  const trimmed = value.trim()
  if (trimmed === '' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null
  const number = Number(trimmed)
  return Number.isFinite(number) ? number : null
}

function evaluateNode(node: TypedNode, row: readonly (string | null)[]): EvaluateExpressionResult {
  if (node.kind === 'literal') return { ok: true, value: node.value }
  if (node.kind === 'column') {
    const cell = row[node.index]
    if (cell === null || cell === undefined) return { ok: true, value: null }
    const raw = cell
    if (raw === '') return { ok: true, value: node.dataType === 'string' ? '' : null }
    if (node.dataType === 'number') return { ok: true, value: parseNumber(raw) }
    if (node.dataType === 'boolean') {
      const value = raw.trim().toLocaleLowerCase('en-US')
      return { ok: true, value: value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : null }
    }
    if (node.dataType === 'date') return { ok: true, value: parseIsoDate(raw) }
    return { ok: true, value: raw }
  }
  const evaluateArgs = (): ExpressionValue[] | ExpressionEvaluationError => {
    const values: ExpressionValue[] = []
    for (const argument of node.kind === 'call' ? node.args : []) {
      const result = evaluateNode(argument, row)
      if (!result.ok) return result.error
      values.push(result.value)
    }
    return values
  }
  if (node.kind === 'unary') {
    const result = evaluateNode(node.operand, row)
    if (!result.ok) return result
    if (result.value === null) return { ok: true, value: null }
    if (node.operator === 'NOT') return { ok: true, value: !result.value }
    if (typeof result.value !== 'number') return { ok: false, error: { code: 'invalid-value', message: 'A numeric value was expected.' } }
    return { ok: true, value: node.operator === '-' ? -result.value : result.value }
  }
  if (node.kind === 'binary') {
    const left = evaluateNode(node.left, row)
    if (!left.ok) return left
    if (node.operator === 'AND' && left.value === false) return { ok: true, value: false }
    if (node.operator === 'OR' && left.value === true) return { ok: true, value: true }
    const right = evaluateNode(node.right, row)
    if (!right.ok) return right
    if (node.operator === 'AND') {
      if (right.value === false) return { ok: true, value: false }
      if (left.value === null || right.value === null) return { ok: true, value: null }
      return { ok: true, value: Boolean(left.value && right.value) }
    }
    if (node.operator === 'OR') {
      if (right.value === true) return { ok: true, value: true }
      if (left.value === null || right.value === null) return { ok: true, value: null }
      return { ok: true, value: Boolean(left.value || right.value) }
    }
    if (left.value === null || right.value === null) return { ok: true, value: null }
    if (['+', '-', '*', '/', '%'].includes(node.operator)) {
      if (typeof left.value !== 'number' || typeof right.value !== 'number') return { ok: false, error: { code: 'invalid-value', message: 'A numeric value was expected.' } }
      if ((node.operator === '/' || node.operator === '%') && right.value === 0) return { ok: false, error: { code: 'divide-by-zero', message: 'Division by zero is not allowed; the calculated cell is left blank.' } }
      const value = node.operator === '+' ? left.value + right.value : node.operator === '-' ? left.value - right.value : node.operator === '*' ? left.value * right.value : node.operator === '/' ? left.value / right.value : left.value % right.value
      return Number.isFinite(value) ? { ok: true, value } : { ok: false, error: { code: 'numeric-overflow', message: 'The calculation produced a non-finite number.' } }
    }
    if (node.operator === '=') return { ok: true, value: left.value === right.value }
    if (node.operator === '!=') return { ok: true, value: left.value !== right.value }
    if (typeof left.value === 'number' && typeof right.value === 'number') {
      const comparison = left.value - right.value
      return { ok: true, value: node.operator === '>' ? comparison > 0 : node.operator === '>=' ? comparison >= 0 : node.operator === '<' ? comparison < 0 : comparison <= 0 }
    }
    if (typeof left.value === 'string' && typeof right.value === 'string') {
      return { ok: true, value: node.operator === '>' ? left.value > right.value : node.operator === '>=' ? left.value >= right.value : node.operator === '<' ? left.value < right.value : left.value <= right.value }
    }
    return { ok: false, error: { code: 'invalid-value', message: 'The values cannot be compared.' } }
  }
  if (node.name === 'IF') {
    const condition = evaluateNode(node.args[0]!, row)
    if (!condition.ok) return condition
    return evaluateNode(node.args[condition.value === true ? 1 : 2]!, row)
  }
  if (node.name === 'COALESCE') {
    for (const argument of node.args) {
      const result = evaluateNode(argument, row)
      if (!result.ok) return result
      if (result.value !== null) return result
    }
    return { ok: true, value: null }
  }
  const values = evaluateArgs()
  if (!Array.isArray(values)) return { ok: false, error: values }
  const first = values[0] ?? null
  switch (node.name) {
    case 'NUMBER':
      if (typeof first === 'number' || first === null) return { ok: true, value: first }
      return { ok: true, value: parseNumber(String(first)) }
    case 'BOOLEAN':
      if (typeof first === 'boolean' || first === null) return { ok: true, value: first }
      const booleanValue = String(first).trim().toLocaleLowerCase('en-US')
      return { ok: true, value: booleanValue === 'true' || booleanValue === '1' ? true : booleanValue === 'false' || booleanValue === '0' ? false : null }
    case 'DATE': {
      if (first === null) return { ok: true, value: null }
      const value = String(first)
      if (!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return { ok: true, value: null }
      const timestamp = Date.parse(value)
      if (!Number.isFinite(timestamp)) return { ok: true, value: null }
      if (/^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(timestamp).toISOString().slice(0, 10) !== value) return { ok: true, value: null }
      return { ok: true, value }
    }
    case 'YEAR':
    case 'MONTH':
    case 'DAY': {
      if (first === null) return { ok: true, value: null }
      const date = new Date(String(first) + (String(first).length === 10 ? 'T00:00:00.000Z' : ''))
      if (!Number.isFinite(date.getTime())) return { ok: true, value: null }
      return { ok: true, value: node.name === 'YEAR' ? date.getUTCFullYear() : node.name === 'MONTH' ? date.getUTCMonth() + 1 : date.getUTCDate() }
    }
    case 'DAYS_BETWEEN': {
      const second = values[1]
      if (first === null || second === null || second === undefined) return { ok: true, value: null }
      const leftDate = Date.parse(String(first))
      const rightDate = Date.parse(String(second))
      if (!Number.isFinite(leftDate) || !Number.isFinite(rightDate)) return { ok: true, value: null }
      return { ok: true, value: Math.trunc((rightDate - leftDate) / 86_400_000) } }
    case 'TEXT':
      return { ok: true, value: first === null ? '' : String(first) }
    case 'CONCAT':
      return { ok: true, value: values.map((value) => value === null ? '' : String(value)).join('') }
    case 'UPPER':
      return { ok: true, value: first === null ? null : String(first).toLocaleUpperCase('en-US') }
    case 'LOWER':
      return { ok: true, value: first === null ? null : String(first).toLocaleLowerCase('en-US') }
    case 'TRIM':
      return { ok: true, value: first === null ? null : String(first).trim() }
    case 'LEN':
      return { ok: true, value: first === null ? null : String(first).length }
    case 'ABS':
      return { ok: true, value: first === null ? null : Math.abs(Number(first)) }
    case 'ROUND': {
      if (first === null) return { ok: true, value: null }
      const digits = values[1] === undefined ? 0 : Number(values[1])
      if (values[1] !== undefined && (!Number.isInteger(digits) || Math.abs(digits) > 12)) return { ok: false, error: { code: 'invalid-value', message: 'ROUND digits must be a whole number from -12 to 12.' } }
      const factor = Math.pow(10, digits)
      const rounded = Math.round((Number(first) + Number.EPSILON) * factor) / factor
      return Number.isFinite(rounded) ? { ok: true, value: rounded } : { ok: false, error: { code: 'numeric-overflow', message: 'ROUND produced a non-finite number.' } }
    }
    case 'MIN':
    case 'MAX': {
      const numbers = values.filter((value): value is number => typeof value === 'number')
      if (numbers.length === 0) return { ok: true, value: null }
      return { ok: true, value: node.name === 'MIN' ? Math.min(...numbers) : Math.max(...numbers) }
    }
    case 'ISBLANK':
      return { ok: true, value: first === null || first === '' }
    default:
      return { ok: false, error: { code: 'invalid-value', message: 'The function could not be evaluated.' } }
  }
}


export interface ExpressionColumnReference {
  name: string
  occurrence: number
}

export type ExpressionColumnReferencesResult =
  | { ok: true; references: readonly ExpressionColumnReference[] }
  | { ok: false; errors: readonly ExpressionCompileError[] }

export function extractExpressionColumnReferences(source: string): ExpressionColumnReferencesResult {
  try {
    const root = new Parser(tokenize(source)).parse()
    const references = new Map<string, ExpressionColumnReference>()
    const visit = (node: RawNode): void => {
      if (node.kind === 'call') {
        if (node.name === 'COL') {
          const name = node.args[0]
          const occurrence = node.args[1]
          if (name?.kind !== 'literal' || typeof name.value !== 'string' || node.args.length > 2) {
            throw new ExpressionFailure('invalid-arguments', 'COL expects a quoted column name and an optional occurrence number.', node.position)
          }
          const occurrenceValue = occurrence === undefined ? 1 : occurrence.kind === 'literal' && typeof occurrence.value === 'number' ? occurrence.value : NaN
          if (!Number.isInteger(occurrenceValue) || occurrenceValue < 1) {
            throw new ExpressionFailure('invalid-arguments', 'COL occurrence must be a positive integer literal.', node.position)
          }
          const reference = { name: name.value, occurrence: occurrenceValue }
          references.set(reference.name + '\\u0000' + reference.occurrence, reference)
        }
        node.args.forEach(visit)
      } else if (node.kind === 'unary') visit(node.operand)
      else if (node.kind === 'binary') { visit(node.left); visit(node.right) }
    }
    visit(root)
    return { ok: true, references: [...references.values()] }
  } catch (error) {
    if (error instanceof ExpressionFailure) {
      return { ok: false, errors: [{ code: error.code, message: error.message, position: error.position }] }
    }
    return { ok: false, errors: [{ code: 'syntax', message: 'The expression could not be parsed.', position: 0 }] }
  }
}

export function compileExpression(source: string, columns: readonly ExpressionColumn[]): CompileExpressionResult {
  try {
    if (source.trim() === '') throw new ExpressionFailure('syntax', 'Enter an expression.', 0)
    const raw = new Parser(tokenize(source)).parse()
    const dependencies = new Map<string, { columnId: string; name: string; occurrence: number }>()
    const ast = typecheck(raw, columns, dependencies)
    return { ok: true, expression: { source, ast, resultType: ast.valueType, dependencies: [...dependencies.values()] } }
  } catch (error) {
    if (error instanceof ExpressionFailure) {
      return { ok: false, errors: [{ code: error.code, message: error.message, position: error.position }] }
    }
    return { ok: false, errors: [{ code: 'syntax', message: 'The expression could not be parsed.', position: 0 }] }
  }
}

export function evaluateExpression(expression: CompiledExpression, row: readonly (string | null)[]): EvaluateExpressionResult {
  return evaluateNode(expression.ast, row)
}

export function expressionValueToCell(value: ExpressionValue): string {
  if (value === null) return ''
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return String(value)
}
