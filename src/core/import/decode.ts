import type { Encoding, ImportWarning } from '../types.ts'

export interface DecodeResult {
  text: string
  warnings: ImportWarning[]
}

// WHATWG maps the label "iso-8859-1" to windows-1252, so both overrides decode
// byte-for-byte identically, including 0x80–0x9F (e.g. 0x80 is "€", not U+0080).
const LABELS: Record<Encoding, string> = {
  'utf-8': 'utf-8',
  'windows-1252': 'windows-1252',
  'iso-8859-1': 'iso-8859-1',
}

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const

function startsWithUtf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && UTF8_BOM.every((byte, index) => bytes[index] === byte)
}

export function decodeBytes(bytes: Uint8Array, encoding: Encoding): DecodeResult {
  const body = startsWithUtf8Bom(bytes) ? bytes.subarray(3) : bytes
  const decoded = new TextDecoder(LABELS[encoding], { fatal: false, ignoreBOM: false }).decode(body)
  const text = decoded.startsWith('\uFEFF') ? decoded.slice(1) : decoded

  const warnings: ImportWarning[] = []
  if (encoding === 'utf-8' && text.includes('\uFFFD')) {
    warnings.push({
      code: 'decode-replacement-characters',
      message:
        'The file may contain invalid bytes for UTF-8, so some characters were replaced with U+FFFD. ' +
        'If the text looks wrong, try another encoding such as Windows-1252.',
    })
  }

  return { text, warnings }
}
