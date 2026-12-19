// P13b payload guard: only harmless values may ever reach a spreadsheet application.
// Substring matching is deliberate: it is the rule stated in the P13b prompt, and it fails
// closed (a false positive blocks generation instead of letting a payload through).

const FORBIDDEN_TOKENS = [
  'cmd',
  'powershell',
  'dde',
  'http',
  'https',
  'ftp',
  'file:',
  '\\\\',
  '|',
  '!',
  'hyperlink',
  'webservice',
  'import',
  'exec',
  'call',
  'register',
  '.exe',
  '..\\',
]

const ARITHMETIC = /^[\d\s+\-*/().]+$/
const SUM = /^SUM\(\s*[\d,\s]*\)$/i

export const FORBIDDEN = Object.freeze([...FORBIDDEN_TOKENS])

/**
 * True only for plain text and simple arithmetic. Formula-shaped values must reduce to
 * digits with + - * / ( ) . and spaces, or SUM(...) over digits and commas.
 */
export function isHarmlessPayload(value) {
  if (typeof value !== 'string') return false

  const lower = value.toLowerCase()
  for (const token of FORBIDDEN_TOKENS) {
    if (lower.includes(token)) return false
  }

  if (value === '+' || value === '-') return true

  const trimmed = value.trimStart()
  const first = trimmed.charAt(0)
  if (first !== '=' && first !== '+' && first !== '-' && first !== '@') return true

  const payload = trimmed.slice(1).trimStart()
  if (SUM.test(payload)) return true
  return ARITHMETIC.test(payload) && /\d/.test(payload)
}
