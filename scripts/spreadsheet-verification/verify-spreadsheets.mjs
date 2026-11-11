#!/usr/bin/env node
// P13b: generates the cases, then runs every available spreadsheet analyzer. This is a manual
// verification command; it is not part of "npm run verify" and not part of CI.
// Usage: npm run verify:spreadsheets
// Exit codes: 0 at least one application was analyzed successfully, 1 otherwise.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const CACHE = join(ROOT, '.cache', 'spreadsheet-verification')
const SCRIPTS = join(ROOT, 'scripts', 'spreadsheet-verification')

function run(name, script) {
  console.log(`\n== ${name} ==`)
  const result = spawnSync(process.execPath, [join(SCRIPTS, script)], {
    cwd: ROOT,
    stdio: 'inherit',
  })
  return result.status ?? 1
}

const buildStatus = run('generate cases', 'build-cases.mjs')
if (buildStatus !== 0) {
  console.error('case generation failed; no application was opened')
  process.exit(1)
}

const analyzed = []
let failed = false

const libreOfficeStatus = run('LibreOffice analysis', 'analyze-libreoffice.mjs')
if (libreOfficeStatus === 0) {
  analyzed.push(['LibreOffice', 'libreoffice-results.json'])
} else if (libreOfficeStatus === 3) {
  console.log('LibreOffice is not installed; skipped.')
} else {
  failed = true
}

const excelStatus = run('Excel analysis', 'analyze-excel.mjs')
if (excelStatus === 0) {
  analyzed.push(['Excel', 'excel-results.json'])
} else if (excelStatus === 4) {
  console.log('Excel is not installed, or was already running and was therefore not used; skipped.')
} else {
  failed = true
}

console.log('\n== result ==')
for (const [name, file] of analyzed) {
  const path = join(CACHE, file)
  console.log(`${name}: ${existsSync(path) ? path : `MISSING ${path}`}`)
}
if (analyzed.length === 0) {
  console.error('No spreadsheet application was analyzed. Install LibreOffice or Excel and run again.')
  process.exit(1)
}
if (failed) {
  console.error('At least one analyzer failed; see the output above.')
  process.exit(1)
}
console.log(`Analyzed ${analyzed.length} application(s). Generated cases stay in ${CACHE}.`)
