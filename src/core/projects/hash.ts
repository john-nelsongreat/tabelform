const HEX = '0123456789abcdef'

export async function sha256Blob(blob: Blob): Promise<string> {
  if (!(blob instanceof Blob)) {
    throw new TypeError('A Blob is required to calculate a source-file hash.')
  }
  const subtle = globalThis.crypto?.subtle
  if (subtle === undefined) {
    throw new Error('SHA-256 is unavailable in this browser context. The original file was not saved.')
  }
  const digest = await subtle.digest('SHA-256', await blob.arrayBuffer())
  const bytes = new Uint8Array(digest)
  let output = ''
  for (const byte of bytes) output += HEX.charAt(byte >>> 4) + HEX.charAt(byte & 0x0f)
  return `sha256:${output}`
}
