// Built from codepoints so the characters this reveals never have to appear in the source.
const MIDDLE_DOT = String.fromCharCode(0xb7)
const RIGHT_ARROW = String.fromCharCode(0x2192)
const RETURN_SIGN = String.fromCharCode(0x21b5)

/**
 * A display-only substitution: the dataset cells are never changed, so cleaning and export
 * keep the original characters.
 */
export function revealHiddenCharacters(text: string): string {
  return text
    .replaceAll(' ', MIDDLE_DOT)
    .replaceAll('\t', RIGHT_ARROW)
    .replaceAll('\r', RETURN_SIGN)
    .replaceAll('\n', RETURN_SIGN)
}
