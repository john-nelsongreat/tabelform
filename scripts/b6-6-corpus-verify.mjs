#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../', import.meta.url)))
const manifest = JSON.parse(await readFile(resolve(root, 'testdata/b6-6-corpus/manifest.json'), 'utf8'))
const corpusRoot = resolve(root, '.cache/b6-6-corpus')
const report = []

for (const entry of manifest.files) {
  const path = resolve(corpusRoot, entry.path)
  if (!path.startsWith(corpusRoot + sep)) throw new Error(`Unsafe corpus path: ${entry.path}`)
  const bytes = await readFile(path)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (bytes.byteLength !== entry.bytes || sha256 !== entry.sha256) {
    throw new Error(`Corpus file changed after download: ${entry.id}`)
  }
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error(`Not a ZIP-based workbook: ${entry.id}`)

  // Do not expand archives in this intake script. The metadata corpus test applies
  // Tabelform's bounded ZIP preflight before any OOXML part is decompressed.
  report.push({
    id: entry.id,
    classification: entry.classification,
    packageCheck: entry.classification === 'quarantine' ? 'quarantined-not-expanded' : 'zip-signature-only',
  })
}
console.log(JSON.stringify({
  status: 'pass',
  files: report.length,
  candidates: report.filter((item) => item.classification === 'candidate').length,
  quarantined: report.filter((item) => item.classification === 'quarantine').length,
  report,
}, null, 2))
