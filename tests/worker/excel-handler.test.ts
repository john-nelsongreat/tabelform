import { describe, expect, test, vi } from 'vitest'

import type { ExcelWorksheetDataReader } from '../../src/core/excel/extract'
import { inspectExcelWorkbook } from '../../src/core/excel/inspect'
import { OoxmlExcelWorkbookMetadataReader } from '../../src/core/excel/ooxml-metadata-reader'
import type {
  ExcelExtractRequest,
  ExcelInspectRequest,
} from '../../src/compute/excel-protocol'
import {
  handleExcelRequest,
  initialExcelWorkerState,
  type ExcelWorkerDependencies,
  type ExcelWorkerState,
} from '../../src/worker/excel-handler'
import {
  buildMultiWorksheetFixture,
  buildWorksheetFixture,
  buildWorksheetFixtureWithSharedStringsXml,
} from '../support/xlsx-fixture'

function dependencies(
  log: string[],
  reader: ExcelWorksheetDataReader,
): ExcelWorkerDependencies {
  return {
    inspect: async (bytes, input) => {
      log.push('inspect')
      return inspectExcelWorkbook(
        { ...input, bytes },
        new OoxmlExcelWorkbookMetadataReader(),
      )
    },
    reader: {
      readWorksheet: async (bytes, sheetName) => {
        log.push(`read:${sheetName}`)
        return reader.readWorksheet(bytes, sheetName)
      },
    },
  }
}

function inspectRequest(
  bytes: Uint8Array,
  overrides: Partial<ExcelInspectRequest> = {},
): ExcelInspectRequest {
  return {
    id: 1,
    type: 'excelInspect',
    revision: 10,
    workbookId: 'workbook-10',
    sourceFileId: 'source-10',
    fileName: 'workbook.xlsx',
    bytes,
    ...overrides,
  }
}

function extractRequest(
  overrides: Partial<ExcelExtractRequest> = {},
): ExcelExtractRequest {
  return {
    id: 2,
    type: 'excelExtract',
    workbookRevision: 10,
    revision: 11,
    workbookId: 'workbook-10',
    datasetId: 'dataset-11',
    worksheetId: '1',
    headerRowIndex: 1,
    ...overrides,
  }
}

describe('Excel worker request handling', () => {
  test('inspection runs before any worksheet cell is read', async () => {
    const log: string[] = []
    const bytes = buildWorksheetFixture()
    const realReader = {
      readWorksheet: async (input: Uint8Array, sheetName: string) => {
        expect(input.byteLength).toBeGreaterThan(0)
        expect(sheetName).toBe('Data')
        return {
          sheetName,
          rows: [
            ['Code', 'Amount'],
            ['00123', '10'],
          ],
        }
      },
    } satisfies ExcelWorksheetDataReader
    const deps = dependencies(log, realReader)

    const inspected = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(bytes),
      deps,
    )
    expect(inspected.response.type).toBe('excelInspectResult')
    expect(inspected.state.workbook).not.toBeNull()
    expect(log).toEqual(['inspect'])

    const extracted = await handleExcelRequest(inspected.state, extractRequest(), deps)
    expect(log).toEqual(['inspect', 'read:Data'])
    expect(extracted.response).toMatchObject({
      type: 'excelExtractResult',
      revision: 11,
      result: {
        ok: true,
        projection: {
          worksheetName: 'Data',
          view: {
            columns: ['Code', 'Amount'],
            rows: [['00123', '10']],
            provenance: {
              workspace: 'excel',
              fileName: 'workbook.xlsx',
              revision: 11,
            },
          },
        },
      },
    })
  })

  test('multiple worksheets use the same inspection gate and retain distinct identities', async () => {
    const log: string[] = []
    const rowsBySheet: Record<string, readonly (readonly string[])[]> = {
      Sales: [
        ['Code', 'Amount'],
        ['00123', '10'],
      ],
      Customers: [
        ['Customer report'],
        ['Customer ID', 'Name'],
        ['C-1', 'Ada'],
      ],
      Hidden: [['Month'], ['Jan']],
    }
    const readWorksheet = vi.fn(async (_bytes: Uint8Array, sheetName: string) => ({
      sheetName,
      rows: rowsBySheet[sheetName] ?? [],
    }))
    const deps = dependencies(log, { readWorksheet })
    const inspected = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(buildMultiWorksheetFixture()),
      deps,
    )
    const worksheets = inspected.state.workbook?.inspection.worksheets ?? []
    const idFor = (name: string) => worksheets.find((sheet) => sheet.name === name)!.id
    expect(log).toEqual(['inspect'])

    const sales = await handleExcelRequest(
      inspected.state,
      extractRequest({
        id: 20,
        revision: 20,
        datasetId: 'dataset-sales',
        worksheetId: idFor('Sales'),
      }),
      deps,
    )
    const customers = await handleExcelRequest(
      sales.state,
      extractRequest({
        id: 21,
        revision: 21,
        datasetId: 'dataset-customers',
        worksheetId: idFor('Customers'),
        headerRowIndex: 2,
      }),
      deps,
    )
    const hidden = await handleExcelRequest(
      customers.state,
      extractRequest({
        id: 22,
        revision: 22,
        datasetId: 'dataset-hidden',
        worksheetId: idFor('Hidden'),
      }),
      deps,
    )

    expect(log).toEqual(['inspect', 'read:Sales', 'read:Customers', 'read:Hidden'])
    const results = [sales, customers, hidden].map((outcome) => {
      expect(outcome.response).toMatchObject({ type: 'excelExtractResult', result: { ok: true } })
      if (outcome.response.type !== 'excelExtractResult' || !outcome.response.result.ok) {
        throw new Error('Expected a successful extraction response.')
      }
      return outcome.response.result
    })
    expect(results.map((result) => result.projection.worksheetName)).toEqual([
      'Sales',
      'Customers',
      'Hidden',
    ])
    expect(results.map((result) => result.projection.view.id)).toEqual([
      'dataset-sales',
      'dataset-customers',
      'dataset-hidden',
    ])
    expect(new Set(results.map((result) => result.projection.worksheetId)).size).toBe(3)
    expect(new Set(results.map((result) => result.projection.workbookId))).toEqual(
      new Set(['workbook-10']),
    )
    for (const result of results) {
      expect(
        new Set(result.projection.rowOrigins.map((origin) => origin.sheetId)),
      ).toEqual(new Set([result.projection.worksheetId]))
    }

    const readCount = readWorksheet.mock.calls.length
    const stale = await handleExcelRequest(
      hidden.state,
      extractRequest({
        id: 23,
        revision: 23,
        workbookRevision: 9,
        worksheetId: idFor('Sales'),
      }),
      deps,
    )
    expect(stale.response).toMatchObject({
      result: { ok: false, errors: [{ code: 'workbook-not-inspected' }] },
    })
    expect(readWorksheet).toHaveBeenCalledTimes(readCount)
  })

  test('extraction is structurally impossible before a successful inspection in this worker', async () => {
    const log: string[] = []
    const readWorksheet = vi.fn(async () => ({ sheetName: 'Data', rows: [] }))
    const deps = dependencies(log, { readWorksheet })
    const result = await handleExcelRequest(
      initialExcelWorkerState,
      extractRequest(),
      deps,
    )

    expect(result.response).toMatchObject({
      type: 'excelExtractResult',
      result: { ok: false, errors: [{ code: 'workbook-not-inspected' }] },
    })
    expect(readWorksheet).not.toHaveBeenCalled()
    expect(log).toEqual([])
  })

  test('a stale workbook revision cannot read the inspected workbook', async () => {
    const log: string[] = []
    const readWorksheet = vi.fn(async () => ({ sheetName: 'Data', rows: [] }))
    const deps = dependencies(log, { readWorksheet })
    const inspected = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(buildWorksheetFixture()),
      deps,
    )

    const result = await handleExcelRequest(
      inspected.state,
      extractRequest({ workbookRevision: 9 }),
      deps,
    )
    expect(result.response).toMatchObject({
      type: 'excelExtractResult',
      result: { ok: false, errors: [{ code: 'workbook-not-inspected' }] },
    })
    expect(readWorksheet).not.toHaveBeenCalled()
  })

  test('a workbook ID mismatch cannot read the inspected workbook', async () => {
    const readWorksheet = vi.fn(async () => ({ sheetName: 'Data', rows: [] }))
    const deps = dependencies([], { readWorksheet })
    const inspected = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(buildWorksheetFixture()),
      deps,
    )

    const result = await handleExcelRequest(
      inspected.state,
      extractRequest({ workbookId: 'another-workbook' }),
      deps,
    )
    expect(result.response).toMatchObject({
      result: { ok: false, errors: [{ code: 'workbook-not-inspected' }] },
    })
    expect(readWorksheet).not.toHaveBeenCalled()
  })

  test('an unknown worksheet is rejected before the reader', async () => {
    const readWorksheet = vi.fn(async () => ({ sheetName: 'Data', rows: [] }))
    const deps = dependencies([], { readWorksheet })
    const inspected = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(buildWorksheetFixture()),
      deps,
    )

    const result = await handleExcelRequest(
      inspected.state,
      extractRequest({ worksheetId: 'missing-sheet' }),
      deps,
    )
    expect(result.response).toMatchObject({
      result: { ok: false, errors: [{ code: 'worksheet-not-found' }] },
    })
    expect(readWorksheet).not.toHaveBeenCalled()
  })

  test('reader failures become explicit extraction errors and keep the inspected workbook', async () => {
    const log: string[] = []
    const readWorksheet = vi.fn(async () => {
      throw new Error('corrupt worksheet payload')
    })
    const deps = dependencies(log, { readWorksheet })
    const inspected = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(buildWorksheetFixture()),
      deps,
    )

    const result = await handleExcelRequest(inspected.state, extractRequest(), deps)
    expect(result.state.workbook).not.toBeNull()
    expect(result.response).toMatchObject({
      type: 'excelExtractResult',
      result: {
        ok: false,
        errors: [
          {
            code: 'reader-failed',
            message: expect.stringContaining('original workbook has not been changed'),
          },
        ],
      },
    })
    expect(result.response).not.toHaveProperty('message')
  })

  test('a rejected adversarial archive never reaches the cell reader', async () => {
    const readWorksheet = vi.fn(async () => ({ sheetName: 'Data', rows: [] }))
    const deps = dependencies([], { readWorksheet })
    const bytes = buildWorksheetFixtureWithSharedStringsXml(
      '<!DOCTYPE sst [<!ENTITY probe "TABELFORM_SHARED_STRING_DTD">]><sst>&probe;</sst>',
    )

    const inspected = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(bytes),
      deps,
    )
    expect(inspected.response).toMatchObject({
      type: 'excelInspectResult',
      result: { ok: false, errors: [{ code: 'workbook-metadata-invalid' }] },
    })
    expect(inspected.state.workbook).toBeNull()
    expect(readWorksheet).not.toHaveBeenCalled()

    const extraction = await handleExcelRequest(inspected.state, extractRequest(), deps)
    expect(extraction.response).toMatchObject({
      result: { ok: false, errors: [{ code: 'workbook-not-inspected' }] },
    })
    expect(readWorksheet).not.toHaveBeenCalled()
  })

  test('a malformed archive is rejected and clears a previously inspected workbook', async () => {
    const readWorksheet = vi.fn(async () => ({ sheetName: 'Data', rows: [] }))
    const deps = dependencies([], { readWorksheet })
    const good = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(buildWorksheetFixture()),
      deps,
    )
    expect(good.state.workbook).not.toBeNull()

    const badBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])
    const bad = await handleExcelRequest(
      good.state,
      inspectRequest(badBytes, { revision: 12, id: 3 }),
      deps,
    )
    expect(bad.response).toMatchObject({
      type: 'excelInspectResult',
      result: { ok: false },
    })
    expect(bad.state.workbook).toBeNull()
    expect(readWorksheet).not.toHaveBeenCalled()
  })

  test('legacy, macro-enabled and empty files are rejected before the reader', async () => {
    const readWorksheet = vi.fn(async () => ({ sheetName: 'Data', rows: [] }))
    const deps = dependencies([], { readWorksheet })

    for (const [fileName, message] of [
      ['legacy.xls', 'Legacy .xls files are not supported.'],
      ['macro.xlsm', 'Macro-enabled workbooks are not accepted'],
    ] as const) {
      const result = await handleExcelRequest(
        initialExcelWorkerState,
        inspectRequest(buildWorksheetFixture(), { fileName }),
        deps,
      )
      expect(result.response).toMatchObject({
        type: 'excelInspectResult',
        result: { ok: false, errors: [{ message: expect.stringContaining(message) }] },
      })
      expect(result.state.workbook).toBeNull()
    }

    const empty = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(new Uint8Array(), { fileName: 'empty.xlsx' }),
      deps,
    )
    expect(empty.response).toMatchObject({
      type: 'excelInspectResult',
      result: { ok: false, errors: [{ code: 'empty-file' }] },
    })
    expect(readWorksheet).not.toHaveBeenCalled()
  })

  test('the worker-owned bytes are a copy and remain inspectable after caller mutation', async () => {
    const bytes = buildWorksheetFixture()
    const original = bytes.slice()
    const deps = dependencies([], {
      readWorksheet: async (_input, sheetName) => {
        return {
          sheetName,
          rows: [
            ['Code'],
            ['00123'],
          ],
        }
      },
    })
    const inspected = await handleExcelRequest(
      initialExcelWorkerState,
      inspectRequest(bytes),
      deps,
    )
    bytes.fill(0)

    const state: ExcelWorkerState = inspected.state
    expect(state.workbook?.bytes).toEqual(original)
    const extracted = await handleExcelRequest(state, extractRequest(), deps)
    expect(extracted.response).toMatchObject({ result: { ok: true } })
  })
})
