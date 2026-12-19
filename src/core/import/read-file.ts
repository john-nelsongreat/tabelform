import { MAX_FILE_BYTES, evaluateByteLimits } from './limits'

export async function readFileBytes(
  file: Pick<File, 'size' | 'arrayBuffer'>,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(file.size) || file.size < 0) {
    throw new Error('The selected file has an invalid size and could not be read.')
  }

  const byteLimits = evaluateByteLimits(file.size)
  if (byteLimits.errors.length > 0) {
    throw new Error(byteLimits.errors[0]?.message ?? 'The selected file is too large to import.')
  }

  const buffer = await file.arrayBuffer()
  if (buffer.byteLength > MAX_FILE_BYTES) {
    throw new Error('The file is larger than the 50 MiB limit. Split it and try again; nothing was imported.')
  }
  return new Uint8Array(buffer)
}
