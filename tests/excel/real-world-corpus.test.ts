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
  expectedInspection?: 'inspect' | 'refuse'
  features: string[]
}

const manifest = JSON.parse(
  readFileSync(resolve(process.cwd(), 'testdata/b6-6-corpus/manifest.json'), 'utf8'),
) as { files: CorpusEntry[] }

const candidates = manifest.files.filter((entry) => entry.classification === 'candidate')
const quarantine = manifest.files.filter((entry) => entry.classification === 'quarantine')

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

    expect(result.ok).toBe(entry.expectedInspection === 'inspect')
    const refusal = result.ok ? '' : result.errors.map((error) => error.message).join('; ')
    console.info(
      `[B6.6 corpus] ${entry.id}: ${result.ok ? 'inspected' : 'refused'}; features=${entry.features.join(',')}; reason=${refusal}`,
    )
  }, 30_000)

  it('keeps quarantined hostile/active-content workbooks outside ordinary metadata parsing', () => {
    expect(quarantine.map((entry) => entry.id)).toEqual([
      'apache-poi-poc-xmlbomb-xlsx',
      'openxml-sdk-activexcontrols-o12-xl-controls-xlsx',
    ])
  })
})
