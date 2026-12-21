#!/usr/bin/env node
// B6.6 may have a typed, isolated adapter boundary, but no application page,
// export action, persistence path or default production bundle may activate it.
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const ALLOWED = new Set([
  'src/compute/existing-workbook-writer-engine.ts',
  'src/compute/existing-workbook-writer-protocol.ts',
  'src/core/excel/existing-workbook-writer-gate.ts',
  'src/worker/existing-workbook-writer.worker.mjs',
  'tests/compute/existing-workbook-writer-engine.test.ts',
])
const PATTERN =
  'preservation-writer|preservation_writer|preserveEditCell|existing-workbook-writer|VITE_ENABLE_EXISTING_XLSX_WRITEBACK|EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED'

let matches = ''
try {
  matches = execFileSync(
    'git',
    ['grep', '-n', '-E', PATTERN, '--', 'src', 'tests', 'e2e', 'package.json'],
    { cwd: ROOT, encoding: 'utf8' },
  )
} catch (error) {
  if (error.status !== 1) {
    console.error('B6.6 boundary check could not inspect repository references.')
    process.exit(1)
  }
}

const unexpected = matches
  .split(/\r?\n/)
  .filter(Boolean)
  .filter((line) => !ALLOWED.has(line.split(':', 1)[0]))

if (unexpected.length > 0) {
  console.error('B6.6 boundary check: writer references escaped the isolated adapter allowlist:')
  for (const line of unexpected) console.error(`  ${line.split(':').slice(0, 2).join(':')}`)
  process.exit(1)
}

const gatePath = resolve(ROOT, 'src/core/excel/existing-workbook-writer-gate.ts')
const gate = await readFile(gatePath, 'utf8')
if (!/EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED\s*=\s*false\s+as\s+const/.test(gate)) {
  console.error('B6.6 boundary check: release approval must remain hard-disabled.')
  process.exit(1)
}

console.log(
  `B6.6 boundary check: OK — ${matches.split(/\r?\n/).filter(Boolean).length} reference(s), ` +
    'all confined to the adapter/protocol/gate/test allowlist; release approval remains false.',
)
