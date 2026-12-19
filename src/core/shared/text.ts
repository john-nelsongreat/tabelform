import type { Cell } from '../types.ts'

/** `for...of` iterates code points, so a supplementary character is one test, not two. */
export function containsNonAscii(value: Cell): boolean {
  for (const character of value) {
    if ((character.codePointAt(0) ?? 0) > 0x7f) return true
  }
  return false
}

/** Cells and headers with a character above U+007F, counted once per cell or header. */
export function countNonAsciiCells(
  headers: readonly string[],
  rows: readonly (readonly Cell[])[],
): number {
  let count = 0
  for (const row of rows) {
    for (const value of row) {
      if (containsNonAscii(value)) count += 1
    }
  }
  for (const header of headers) {
    if (containsNonAscii(header)) count += 1
  }
  return count
}
