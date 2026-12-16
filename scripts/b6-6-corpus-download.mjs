#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../', import.meta.url)))
const manifestPath = resolve(root, 'testdata/b6-6-corpus/manifest.json')
const outputRoot = resolve(root, '.cache/b6-6-corpus')
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
const maxTotalBytes = 32 * 1024 * 1024
if (manifest.totalBytes > maxTotalBytes) throw new Error('Pinned corpus exceeds the 32 MiB download budget.')

let totalBytes = 0
for (const entry of manifest.files) {
  const destination = resolve(outputRoot, entry.path)
  if (!destination.startsWith(outputRoot + sep)) throw new Error(`Unsafe corpus destination: ${entry.path}`)
  await mkdir(dirname(destination), { recursive: true })

  const responseUrl = `https://raw.githubusercontent.com/${entry.repository}/${entry.commit}/${entry.upstreamPath.split('/').map(encodeURIComponent).join('/')}`
  const response = await fetch(responseUrl)
  if (!response.ok) throw new Error(`Corpus download failed (${response.status}): ${entry.id}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (bytes.byteLength !== entry.bytes || sha256 !== entry.sha256) {
    throw new Error(`Corpus provenance mismatch: ${entry.id} (expected ${entry.bytes} bytes / ${entry.sha256}, received ${bytes.byteLength} bytes / ${sha256})`)
  }
  await writeFile(destination, bytes)
  totalBytes += bytes.byteLength
  console.log(`verified ${entry.id} (${bytes.byteLength} bytes)`)
}
console.log(`Downloaded and verified ${manifest.files.length} pinned workbooks (${totalBytes} bytes).`)
