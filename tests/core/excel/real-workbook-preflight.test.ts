import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

import { inspectExcelWorkbook, type ExcelWorkbookMetadataReader } from '../../../src/core/excel/inspect'
import { validateXlsxArchiveContent, validateXlsxFile } from '../../../src/core/excel/validate'

const probeDir = process.env.XLSX_PROBE_DIR
const enabled = typeof probeDir === 'string' && existsSync(probeDir)
const fixture = (name: string) => readFileSync(`${probeDir}/${name}`)

describe.skipIf(!enabled)('B1.4 real OOXML fixtures through the application preflight', () => {
  test('accepts an independently generated feature-rich XLSX package', () => {
    const result = validateXlsxFile({ fileName: 'feature-rich.xlsx', bytes: fixture('feature-rich.xlsx') })
    expect(result.ok).toBe(true)
  })

  test('rejects a valid workbook package with an excessive compression ratio', () => {
    const result = validateXlsxFile({
      fileName: 'adversarial-ratio.xlsx',
      bytes: fixture('adversarial-ratio.xlsx'),
    })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'compression-ratio-limit' }] })
  })

  test('rejects a valid workbook package containing a traversal-like OOXML part path', () => {
    const result = validateXlsxFile({
      fileName: 'adversarial-traversal.xlsx',
      bytes: fixture('adversarial-traversal.xlsx'),
    })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'unsafe-package-path' }] })
  })

  test('rejects an oversized valid workbook before any parser can be invoked', () => {
    const result = validateXlsxFile({
      fileName: 'adversarial-oversized.xlsx',
      bytes: fixture('adversarial-oversized.xlsx'),
    })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'file-too-large' }] })
  })

  test('shows that matching but underdeclared local and central sizes require parser-level enforcement', () => {
    const result = validateXlsxFile({
      fileName: 'adversarial-underdeclared.xlsx',
      bytes: fixture('adversarial-underdeclared.xlsx'),
    })
    // The metadata-only preflight sees matching 1 KiB declarations. The parser probe
    // must reject the actual 51 MiB worksheet expansion before this can be production-safe.
    expect(result.ok).toBe(true)
  })

  test('rejects an underdeclared 51 MiB entry using actual streamed expansion before reader invocation', async () => {
    let readerInvoked = false
    const reader: ExcelWorkbookMetadataReader = {
      inspectWorkbook: async () => {
        readerInvoked = true
        throw new Error('reader must not be called')
      },
    }
    const result = await inspectExcelWorkbook({
      workbookId: 'probe-workbook',
      sourceFileId: 'probe-source',
      fileName: 'adversarial-underdeclared.xlsx',
      bytes: fixture('adversarial-underdeclared.xlsx'),
    }, reader)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'entry-size-limit' }] })
    expect(readerInvoked).toBe(false)
  })

  test('rejects underdeclared aggregate expansion above 200 MiB before reader invocation', async () => {
    let readerInvoked = false
    const reader: ExcelWorkbookMetadataReader = {
      inspectWorkbook: async () => {
        readerInvoked = true
        throw new Error('reader must not be called')
      },
    }
    const result = await inspectExcelWorkbook({
      workbookId: 'probe-workbook',
      sourceFileId: 'probe-source',
      fileName: 'adversarial-aggregate-underdeclared.xlsx',
      bytes: fixture('adversarial-aggregate-underdeclared.xlsx'),
    }, reader)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'expanded-size-limit' }] })
    expect(readerInvoked).toBe(false)
  })

  test('rejects DTD declarations in non-metadata XML parts before any reader invocation', async () => {
    let readerInvoked = false
    const reader: ExcelWorkbookMetadataReader = {
      inspectWorkbook: async () => {
        readerInvoked = true
        throw new Error('reader must not be called')
      },
    }
    const result = await inspectExcelWorkbook({
      workbookId: 'probe-workbook',
      sourceFileId: 'probe-source',
      fileName: 'adversarial-shared-strings-dtd.xlsx',
      bytes: fixture('adversarial-shared-strings-dtd.xlsx'),
    }, reader)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'workbook-metadata-invalid' }] })
    expect(readerInvoked).toBe(false)
  })

  test('full content preflight accepts the real feature-rich fixture after checking actual sizes and CRCs', () => {
    const result = validateXlsxArchiveContent({ fileName: 'feature-rich.xlsx', bytes: fixture('feature-rich.xlsx') })
    expect(result.ok).toBe(true)
  })

  test('rejects a valid workbook package exceeding the entry-count ceiling', () => {
    const result = validateXlsxFile({
      fileName: 'adversarial-entries.xlsx',
      bytes: fixture('adversarial-entries.xlsx'),
    })
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'too-many-entries' }] })
  })

  test('blocks parser invocation when valid-workbook archive preflight rejects', async () => {
    const reader: ExcelWorkbookMetadataReader = {
      inspectWorkbook: async () => {
        throw new Error('reader must not be called')
      },
    }
    const result = await inspectExcelWorkbook({
      workbookId: 'probe-workbook',
      sourceFileId: 'probe-source',
      fileName: 'adversarial-traversal.xlsx',
      bytes: fixture('adversarial-traversal.xlsx'),
    }, reader)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'unsafe-package-path' }] })
  })

  test('documents that external relationships and XML DTD policy belong to the parser security gate', () => {
    const external = validateXlsxFile({
      fileName: 'adversarial-external.xlsx',
      bytes: fixture('adversarial-external.xlsx'),
    })
    const dtd = validateXlsxFile({
      fileName: 'adversarial-dtd.xlsx',
      bytes: fixture('adversarial-dtd.xlsx'),
    })
    const externalEntity = validateXlsxFile({
      fileName: 'adversarial-external-entity.xlsx',
      bytes: fixture('adversarial-external-entity.xlsx'),
    })
    // ZIP metadata preflight is not an XML or relationship parser. These fixtures must
    // reach the candidate-parser security probe, not be misrepresented as rejected here.
    expect(external.ok).toBe(true)
    expect(dtd.ok).toBe(true)
    expect(externalEntity.ok).toBe(true)
  })
})
