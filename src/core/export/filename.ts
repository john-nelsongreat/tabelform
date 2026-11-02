const INVALID_WINDOWS_CHARACTERS = new Set(['\\', '/', ':', '*', '?', '"', '<', '>', '|'])
const CONTROL_CHARACTER_LIMIT = 0x20
const SUFFIX = '-cleaned.csv'
const FALLBACK = 'cleaned.csv'

/** Control characters and the characters Windows forbids in file names become "-". */
function sanitizeStem(stem: string): string {
  let safe = ''
  for (const character of stem) {
    const codePoint = character.codePointAt(0) ?? 0
    safe +=
      codePoint < CONTROL_CHARACTER_LIMIT || INVALID_WINDOWS_CHARACTERS.has(character)
        ? '-'
        : character
  }
  return safe
}

export function exportFileName(originalName: string): string {
  const lastDot = originalName.lastIndexOf('.')
  const stem = lastDot === -1 ? originalName : originalName.slice(0, lastDot)
  const safeStem = sanitizeStem(stem)

  return safeStem.trim() === '' ? FALLBACK : `${safeStem}${SUFFIX}`
}
