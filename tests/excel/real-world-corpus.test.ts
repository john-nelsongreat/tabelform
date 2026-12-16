// @vitest-environment node

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { inspectExcelWorkbook } from '../../src/core/excel/inspect'
import { OoxmlExcelWorkbookMetadataReader } from '../../src/core/excel/ooxml-metadata-reader'

interface CorpusEntry {
  id: string
  path: string
  classification: 'candidate' | 'quarantine'
  features: string[]
}

const manifest = JSON.parse(
  readFileSync(resolve(process.cwd(), 'testdata/b6-6-corpus/manifest.json'), 'utf8'),
) as { files: CorpusEntry[] }

const candidates = manifest.files.filter((entry) => entry.classification === 'candidate')
const quarantine = manifest.files.filter((entry) => entry.classification === 'quarantine')
const mustInspect = new Set([
  'apache-poi-booleans-xlsx',
  'apache-poi-unicodesheetname-xlsx',
  'apache-poi-withtable-xlsx',
  'closedxml-date1904system-xlsx',
  'exceljs-1904-xlsx',
  'exceljs-formulas-xlsx',
  'exceljs-shared-string-with-escape-xlsx',
])

const corpusAvailable = existsSync(resolve(process.cwd(), '.cache/b6-6-corpus', candidates[0]?.path ?? ''))

describe.skipIf(!corpusAvailable)('B6.6 pinned public workbook corpus', () => {
  it.each(candidates)('$id is safely inspected or explicitly refused without source mutation', async (entry) => {
    const path = resolve(process.cwd(), '.cache/b6-6-corpus', entry.path)
    const bytes = new Uint8Array(readFileSync(path))
    const before = createHash('sha256').update(bytes).digest('hex')

    const result = await inspectExcelWorkbook(
      {
        workbookId: `corpus-${entry.id}`,
        sourceFileId: `source-${entry.id}`,
        fileName: entry.path.split('/').at(-1) ?? 'corpus.xlsx',
        bytes,
      },
      new OoxmlExcelWorkbookMetadataReader(),
    )

    const after = createHash('sha256').update(bytes).digest('hex')
    expect(after).toBe(before)
    expect(typeof result.ok).toBe('boolean')

    if (result.ok) {
      expect(result.workbook.packageParts.length).toBeGreaterThan(0)
      expect(result.worksheets.length).toBeGreaterThan(0)
    } else {
      expect(result.errors.length).toBeGreaterThan(0)
    }

    if (mustInspect.has(entry.id)) {
      expect(result.ok, result.ok ? undefined : result.errors.map((error) => error.message).join('; ')).toBe(true)
    }

    console.info(
      `[B6.6 corpus] ${entry.id}: ${result.ok ? 'inspected' : 'refused'}; features=${entry.features.join(',')}`,
    )
  }, 30_000)

  it('keeps quarantined hostile/active-content workbooks outside ordinary metadata parsing', () => {
    expect(quarantine.map((entry) => entry.id)).toEqual([
      'apache-poi-poc-xmlbomb-xlsx',
      'openxml-sdk-activexcontrols-o12-xl-controls-xlsx',
    ])
  })
})
