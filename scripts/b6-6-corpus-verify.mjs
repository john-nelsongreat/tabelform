#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'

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

  if (entry.classification === 'quarantine') {
    report.push({ id: entry.id, classification: entry.classification, packageCheck: 'quarantined-not-expanded' })
    continue
  }

  const parts = unzipSync(new Uint8Array(bytes))
  const partNames = Object.keys(parts)
  const hasWorkbook = partNames.includes('xl/workbook.xml')
  const hasContentTypes = partNames.includes('[Content_Types].xml')
  const hasSheetLikePart = partNames.some((name) =>
    /^(xl\/(worksheets|chartsheets|dialogSheets)\/).*\.xml$/i.test(name),
  )
  if (!hasWorkbook || !hasContentTypes || !hasSheetLikePart) {
    throw new Error(`Required OPC workbook parts are missing: ${entry.id}`)
  }
  report.push({ id: entry.id, classification: entry.classification, packageCheck: 'pass', partCount: partNames.length })
}
console.log(JSON.stringify({
  status: 'pass',
  files: report.length,
  candidates: report.filter((item) => item.classification === 'candidate').length,
  quarantined: report.filter((item) => item.classification === 'quarantine').length,
  report,
}, null, 2))
