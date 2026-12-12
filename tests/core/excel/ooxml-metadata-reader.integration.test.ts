import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

import { inspectExcelWorkbook } from '../../../src/core/excel/inspect'
import { OoxmlExcelWorkbookMetadataReader } from '../../../src/core/excel/ooxml-metadata-reader'

const probeDir = process.env.XLSX_PROBE_DIR
const enabled = typeof probeDir === 'string' && existsSync(probeDir)
const fixture = (name: string) => readFileSync(join(probeDir!, name))

async function inspect(name: string) {
  return inspectExcelWorkbook({
    workbookId: 'metadata-probe-workbook',
    sourceFileId: 'metadata-probe-source',
    fileName: name,
    bytes: fixture(name),
  }, new OoxmlExcelWorkbookMetadataReader())
}

describe.skipIf(!enabled)('B5.3 metadata reader diagnostics', () => {
  test('reports the direct parser error for the base workbook', async () => {
    const reader = new OoxmlExcelWorkbookMetadataReader()
    try {
      await reader.inspectWorkbook(new Uint8Array(fixture('feature-rich.xlsx')), {
        workbookId: 'metadata-probe-workbook',
        sourceFileId: 'metadata-probe-source',
        fileName: 'feature-rich.xlsx',
      })
    } catch (error) {
      throw new Error('Direct OOXML metadata reader failure: ' + (error instanceof Error ? error.message : String(error)))
    }
  })
})

describe.skipIf(!enabled)('B5.3 concrete OOXML metadata reader', () => {
  test('reads worksheet order, visibility, dimensions, merges, tables, names and package parts', async () => {
    const result = await inspect('feature-rich.xlsx')
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.workbook.dateSystem).toBe('1900')
    expect(result.workbook.sheetIds).toEqual(['1', '2', '3', '4'])
    expect(result.worksheets.map((sheet) => [sheet.name, sheet.visibility])).toEqual([
      ['Data', 'visible'],
      ['Hidden', 'hidden'],
      ['VeryHidden', 'very-hidden'],
      ['Empty', 'visible'],
    ])

    const data = result.worksheets[0]!
    expect(data).toMatchObject({
      id: '1',
      index: 0,
      rowCount: 5,
      columnCount: 4,
      tableNames: ['SalesTable'],
    })
    expect(data.mergedRanges).toContainEqual({
      sheetId: '1',
      startRow: 5,
      startColumn: 1,
      endRow: 5,
      endColumn: 2,
    })
    expect(result.workbook.definedNames.some((name) => name.name === 'DataRange' && name.scopeSheetId === '1')).toBe(true)
    expect(result.workbook.packageParts.some((part) => part.path === 'xl/styles.xml' && part.preservation === 'preserved')).toBe(true)
    expect(result.workbook.fidelity.find((record) => record.feature === 'hidden-sheets')?.status).toBe('preserved')
    expect(result.workbook.fidelity.find((record) => record.feature === 'tables')?.status).toBe('preserved')
  })

  test('retains comment, chart and image fidelity references without rewriting source parts', async () => {
    const comments = await inspect('feature-rich-comments.xlsx')
    const drawings = await inspect('feature-rich-drawings.xlsx')
    expect(comments.ok).toBe(true)
    expect(drawings.ok).toBe(true)
    if (!comments.ok || !drawings.ok) return

    expect(comments.workbook.fidelity.find((record) => record.feature === 'comments')?.status).toBe('preserved')
    expect(drawings.worksheets[0]?.drawingPartPaths).toContain('xl/drawings/drawing1.xml')
    expect(drawings.workbook.fidelity.find((record) => record.feature === 'charts')?.status).toBe('preserved')
    expect(drawings.workbook.fidelity.find((record) => record.feature === 'images')?.status).toBe('preserved')
    expect(drawings.workbook.packageParts.every((part) => part.preservation === 'preserved')).toBe(true)
  })

  test('inspects the large worksheet fixture without retaining its cell grid', async () => {
    const result = await inspect('feature-rich-worker.xlsx')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.worksheets[0]?.rowCount).toBeGreaterThan(0)
    expect(result.worksheets[0]?.columnCount).toBe(5)
    expect(result.worksheets).not.toHaveProperty('rows')
  })

  test('rejects underdeclared actual expansion even when ZIP metadata preflight passes', async () => {
    const result = await inspect('adversarial-underdeclared.xlsx')
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'workbook-metadata-invalid' }] })
  })

  test.each(['adversarial-dtd.xlsx', 'adversarial-external-entity.xlsx'])(
    'rejects DTD/entity XML without resolving it: %s',
    async (name) => {
      const result = await inspect(name)
      expect(result).toMatchObject({ ok: false, errors: [{ code: 'workbook-metadata-invalid' }] })
    },
  )

  test('records external relationships without fetching their targets', async () => {
    const result = await inspect('adversarial-external.xlsx')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.workbook.fidelity.find((record) => record.feature === 'external-links')?.status).toBe('preserved')
  })
})
