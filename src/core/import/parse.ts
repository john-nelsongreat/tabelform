import Papa from 'papaparse'
import type { Cell, Delimiter, ImportError } from '../types.ts'

const GUESS_DELIMITERS: readonly Delimiter[] = [',', ';', '\t', '|']

const FALLBACK_DELIMITER: Delimiter = ','

// Papa reports one empty record for a final line terminator. The terminator is not a
// record, so remove exactly one before guessing or parsing; additional blank lines stay.
export function stripFinalLineTerminator(text: string): string {
  if (text.endsWith('\r\n')) return text.slice(0, -2)
  if (text.endsWith('\n') || text.endsWith('\r')) return text.slice(0, -1)
  return text
}

export interface DelimiterResolution {
  delimiter: Delimiter
  source: 'detected' | 'fallback'
}

export function detectDelimiter(text: string): DelimiterResolution {
  const sample = stripFinalLineTerminator(text)
  if (sample === '') {
    return { delimiter: FALLBACK_DELIMITER, source: 'fallback' }
  }

  const guessed = Papa.parse<string[]>(sample, {
    header: false,
    dynamicTyping: false,
    skipEmptyLines: true,
    delimitersToGuess: [...GUESS_DELIMITERS],
    preview: 50,
  })

  const undetectable = guessed.errors.some((error) => error.code === 'UndetectableDelimiter')
  const candidate = guessed.meta.delimiter
  const matched = GUESS_DELIMITERS.find((delimiter) => delimiter === candidate)
  if (undetectable || matched === undefined) {
    return { delimiter: FALLBACK_DELIMITER, source: 'fallback' }
  }
  return { delimiter: matched, source: 'detected' }
}

export interface ParsedCsv {
  records: Cell[][]
  errors: ImportError[]
}

/**
 * True when none of the delimiters CleanSheet can detect occurs anywhere in the text, so
 * any of them would split every record into a single field. A fallback then describes the
 * file rather than a failed guess, and there is nothing for the user to correct.
 */
export function isSingleColumnText(text: string): boolean {
  return !GUESS_DELIMITERS.some((delimiter) => text.includes(delimiter))
}

export function parseCsv(text: string, delimiter: Delimiter): ParsedCsv {
  const result = Papa.parse<string[]>(stripFinalLineTerminator(text), {
    header: false,
    dynamicTyping: false,
    skipEmptyLines: false,
    delimiter,
  })

  const errors: ImportError[] = result.errors
    .filter((error) => error.code !== 'UndetectableDelimiter')
    .map((error) => ({
      code: 'parse-error',
      message: `CSV parse error (${error.code}): ${error.message}`,
      recordIndexes: typeof error.row === 'number' ? [error.row + 1] : [],
    }))

  return { records: result.data, errors }
}
