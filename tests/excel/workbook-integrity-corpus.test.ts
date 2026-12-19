// @vitest-environment node

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { inspectExcelWorkbook } from '../../src/core/excel/inspect'
import type { ExcelFidelityRecord } from '../../src/core/excel/model'
import { OoxmlExcelWorkbookMetadataReader } from '../../src/core/excel/ooxml-metadata-reader'

interface CorpusEntry {
  id: string
  repository: string
  commit: string
  license: 'Apache-2.0' | 'MIT'
  upstreamPath: string
  path: string
  bytes: number
  sha256: string
  classification: 'candidate' | 'quarantine'
  expectedInspection?: 'inspect' | 'refuse'
  features: string[]
}

interface CorpusManifest {
  schemaVersion: number
  totalFiles: number
  totalBytes: number
  files: CorpusEntry[]
}

const manifest = JSON.parse(
  readFileSync(resolve(process.cwd(), 'testdata/b6-6-corpus/manifest.json'), 'utf8'),
) as CorpusManifest

const candidates = manifest.files.filter((entry) => entry.classification === 'candidate')
const quarantine = manifest.files.filter((entry) => entry.classification === 'quarantine')
const corpusRoot = resolve(process.cwd(), '.cache/b6-6-corpus')
const corpusAvailable = candidates.length > 0 && existsSync(resolve(corpusRoot, candidates[0]!.path))

const featureRecords: Record<string, ExcelFidelityRecord['feature'][]> = {
  'formula-cells': ['formulas'],
  'formulas-cached-values': ['formulas', 'cached-values'],
  'cached-values': ['cached-values'],
  'shared-formulas': ['formulas'],
  'theme-and-styles': ['styles'],
  'table-custom-theme': ['styles', 'tables'],
  'date-number-formats': ['number-formats'],
  '1904-date-system': [],
  'hidden-worksheet': ['hidden-sheets'],
  'excel-table': ['tables'],
  chart: ['charts'],
  'data-validation-sheet-reference': ['validations'],
  comments: ['comments'],
  hyperlinks: ['hyperlinks'],
  'drawing-image': ['images'],
  'images-drawings': ['images'],
  'excel-produced-image-drawing': ['images'],
  'external-workbook-relationship': ['external-links'],
  'activex-quarantine': ['unknown-package-parts'],
  'boolean-cells': ['boolean-cells'],
  'chart-sheet': ['charts'],
  'comma-sheet-names': [],
  'complex-ooxml': ['unknown-package-parts'],
  'conditional-formatting': ['styles'],
  'custom-xml-mappings': ['unknown-package-parts'],
  'dialog-sheet': ['hidden-sheets'],
  'extension-list': ['extension-lists'],
  'headers-footers': ['headers-footers'],
  'hostile-xml-quarantine': ['unknown-package-parts'],
  'large-workbook': ['unknown-package-parts'],
  'legacy-comment-form-control': ['comments', 'unknown-package-parts'],
  'multi-sheet-business-data': [],
  'pivot-table': ['pivot-tables'],
  'pivot-table-table-source': ['tables', 'pivot-tables'],
  'shared-string-xml-escaping': [],
  'unicode-sheet-name': [],
  'wide-worksheet': [],
}

describe('B6.7 workbook integrity and regression corpus', () => {
  it('has complete, unique, license-pinned and bounded corpus provenance', () => {
    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.totalFiles).toBe(manifest.files.length)
    expect(manifest.files.reduce((sum, entry) => sum + entry.bytes, 0)).toBe(manifest.totalBytes)
    expect(new Set(manifest.files.map((entry) => entry.id)).size).toBe(manifest.files.length)
    expect(candidates).toHaveLength(36)
    expect(quarantine).toHaveLength(2)

    for (const entry of manifest.files) {
      expect(entry.repository).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
      expect(entry.commit).toMatch(/^[a-f0-9]{40}$/)
      expect(['Apache-2.0', 'MIT']).toContain(entry.license)
      expect(entry.bytes).toBeGreaterThan(0)
      expect(entry.sha256).toMatch(/^[a-f0-9]{64}$/)
      expect(entry.path).not.toMatch(/(^|\/)\.\.?($|\/)/)
      expect(entry.upstreamPath).not.toMatch(/(^|\/)\.\.?($|\/)/)
      expect(entry.features.length).toBeGreaterThan(0)
      if (entry.classification === 'candidate') {
        expect(['inspect', 'refuse']).toContain(entry.expectedInspection)
      } else {
        expect(entry.expectedInspection).toBeUndefined()
      }
    }
  })

  it.skipIf(!corpusAvailable)('inspects or explicitly refuses every candidate without mutating source bytes', async () => {
    const reader = new OoxmlExcelWorkbookMetadataReader()

    for (const entry of candidates) {
      const path = resolve(corpusRoot, entry.path)
      const bytes = new Uint8Array(readFileSync(path))
      const before = createHash('sha256').update(bytes).digest('hex')
      expect(bytes.byteLength, entry.id).toBe(entry.bytes)
      expect(before, entry.id).toBe(entry.sha256)

      const result = await inspectExcelWorkbook(
        {
          workbookId: `b67-${entry.id}`,
          sourceFileId: `source-${entry.id}`,
          fileName: entry.path.split('/').at(-1) ?? 'corpus.xlsx',
          bytes,
        },
        reader,
      )

      expect(createHash('sha256').update(bytes).digest('hex'), entry.id).toBe(before)
      expect(result.ok, entry.id).toBe(entry.expectedInspection === 'inspect')

      if (!result.ok) {
        expect(result.errors.length, entry.id).toBeGreaterThan(0)
        continue
      }

      const { workbook, worksheets } = result
      const partPaths = workbook.packageParts.map((part) => part.path)
      const fidelityByFeature = new Map(workbook.fidelity.map((record) => [record.feature, record]))

      expect(workbook.sheetIds, entry.id).toEqual(worksheets.map((sheet) => sheet.id))
      expect(new Set(workbook.sheetIds).size, entry.id).toBe(workbook.sheetIds.length)
      expect(new Set(partPaths).size, entry.id).toBe(partPaths.length)
      expect(partPaths, entry.id).toContain('[Content_Types].xml')
      expect(partPaths, entry.id).toContain('xl/workbook.xml')
      expect(partPaths, entry.id).toContain('xl/_rels/workbook.xml.rels')
      expect(worksheets.length, entry.id).toBeGreaterThan(0)
      expect(worksheets.map((sheet) => sheet.index), entry.id).toEqual(
        worksheets.map((_, index) => index),
      )
      expect(new Set(worksheets.map((sheet) => sheet.name.toLocaleLowerCase('en-US'))).size, entry.id)
        .toBe(worksheets.length)
      expect(workbook.fidelity.length, entry.id).toBe(20)
      expect(workbook.fidelity.every((record) => record.status !== 'lost'), entry.id).toBe(true)

      for (const feature of entry.features) {
        expect(featureRecords[feature], `${entry.id}: feature ${feature} has no fidelity mapping`).toBeDefined()
        for (const recordName of featureRecords[feature] ?? []) {
          const record = fidelityByFeature.get(recordName)
          expect(record, `${entry.id}: missing ${recordName} fidelity record`).toBeDefined()
          expect(record!.affectedPartPaths.length, `${entry.id}: ${feature} has no OOXML evidence`)
            .toBeGreaterThan(0)
        }
      }

      if (entry.features.includes('comma-sheet-names')) {
        expect(worksheets.some((sheet) => sheet.name.includes(',')), entry.id).toBe(true)
      }
      if (entry.features.includes('unicode-sheet-name')) {
        expect(worksheets.some((sheet) => Array.from(sheet.name).some((character) => (character.codePointAt(0) ?? 0) > 0x7f)), entry.id).toBe(true)
      }
      if (entry.features.includes('wide-worksheet')) {
        expect(worksheets.some((sheet) => sheet.columnCount > 15), entry.id).toBe(true)
      }
      if (entry.features.includes('multi-sheet-business-data')) {
        expect(worksheets.length, entry.id).toBeGreaterThan(1)
      }
      if (entry.features.includes('shared-string-xml-escaping')) {
        expect(partPaths, entry.id).toContain('xl/sharedStrings.xml')
      }
      if (entry.features.includes('1904-date-system')) {
        expect(workbook.dateSystem, entry.id).toBe('1904')
      }
      if (entry.features.includes('hidden-worksheet')) {
        expect(worksheets.some((sheet) => sheet.visibility !== 'visible'), entry.id).toBe(true)
      }
      if (entry.features.includes('excel-table')) {
        expect(worksheets.some((sheet) => sheet.tableNames.length > 0), entry.id).toBe(true)
      }
    }
  })

  it('keeps hostile XML and active-content workbooks quarantined from ordinary inspection', () => {
    expect(quarantine.map((entry) => entry.id)).toEqual([
      'apache-poi-poc-xmlbomb-xlsx',
      'openxml-sdk-activexcontrols-o12-xl-controls-xlsx',
    ])
    expect(quarantine.every((entry) => entry.features.some((feature) => feature.includes('quarantine')))).toBe(true)
  })
})
