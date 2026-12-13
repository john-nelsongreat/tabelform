// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import type {
  ExcelExtractInput,
  ExcelExtractionOutcome,
  ExcelEngine,
  ExcelInspectInput,
} from '../../src/compute/excel-engine'
import { extractExcelWorksheet } from '../../src/core/excel/extract'
import type { ExcelWorkbookInspectionResult } from '../../src/core/excel/inspect'
import type { ExcelWorkbook, ExcelWorksheet } from '../../src/core/excel/model'
import { ExcelEngineProvider } from '../../src/ui/excel/ExcelEngineProvider'
import { ExcelSessionProvider } from '../../src/ui/excel/excel-session'
import { ExcelImportPage } from '../../src/ui/ExcelImportPage'

const FILE_NAME = 'workbook.xlsx'

function worksheet(overrides: Partial<ExcelWorksheet> = {}): ExcelWorksheet {
  return {
    id: '1',
    workbookId: 'workbook-1',
    name: 'Data',
    index: 0,
    visibility: 'visible',
    partPath: 'xl/worksheets/sheet1.xml',
    dimension: null,
    mergedRanges: [],
    tableNames: [],
    drawingPartPaths: [],
    rowCount: 2,
    columnCount: 2,
    ...overrides,
  }
}

function inspection(worksheets: ExcelWorksheet[]): ExcelWorkbookInspectionResult {
  const workbook: ExcelWorkbook = {
    schemaVersion: 1,
    id: 'workbook-1',
    sourceFileId: 'source-1',
    fileName: FILE_NAME,
    format: 'xlsx',
    dateSystem: '1900',
    calculationMode: 'automatic',
    sheetIds: worksheets.map((sheet) => sheet.id),
    definedNames: [],
    packageParts: worksheets.map((sheet) => ({
      path: sheet.partPath,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
      relationshipType: null,
      preservation: 'preserved',
    })),
    fidelity: [],
  }
  return { ok: true, workbook, worksheets, warnings: [] }
}

function extractionFor(
  sheet: ExcelWorksheet,
  rows: readonly (readonly string[])[],
  headerRowIndex = 1,
): ExcelExtractionOutcome {
  return extractExcelWorksheet({
    datasetId: 'dataset-1',
    workbookId: 'workbook-1',
    fileName: FILE_NAME,
    revision: 2,
    headerRowIndex,
    worksheet: {
      id: sheet.id,
      name: sheet.name,
      index: sheet.index,
      visibility: sheet.visibility,
      rowCount: sheet.rowCount,
      columnCount: sheet.columnCount,
    },
    data: { sheetName: sheet.name, rows },
  })
}

interface FakeEngine extends ExcelEngine {
  inspectInputs: ExcelInspectInput[]
  extractInputs: ExcelExtractInput[]
  inspections: ExcelWorkbookInspectionResult[]
  onInspect: (input: ExcelInspectInput) => Promise<ExcelWorkbookInspectionResult>
  onExtract: (input: ExcelExtractInput) => Promise<ExcelExtractionOutcome>
}

function fakeEngine(): FakeEngine {
  const engine: FakeEngine = {
    inspectInputs: [],
    extractInputs: [],
    inspections: [],
    onInspect: async () => inspection([worksheet()]),
    onExtract: async (input) =>
      extractionFor(worksheet(), [
        ['Code', 'Amount'],
        ['00123', '10'],
      ], input.headerRowIndex),
    async inspect(input) {
      engine.inspectInputs.push(input)
      const result = await engine.onInspect(input)
      engine.inspections.push(result)
      return result
    },
    async extract(input) {
      engine.extractInputs.push(input)
      return engine.onExtract(input)
    },
    cancelPending: vi.fn(),
    dispose: vi.fn(),
  }
  return engine
}

function setup(engine: ExcelEngine) {
  render(
    <MemoryRouter>
      <ExcelEngineProvider engine={engine}>
        <ExcelSessionProvider>
          <ExcelImportPage />
        </ExcelSessionProvider>
      </ExcelEngineProvider>
    </MemoryRouter>,
  )
}

async function upload(fileName = FILE_NAME): Promise<void> {
  const input = screen.getByLabelText('Choose an XLSX workbook')
  await act(async () => {
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array([0x50, 0x4b, 3, 4])], fileName)] },
    })
  })
}

function optionLabels(): string[] {
  return Array.from(screen.getByLabelText('Worksheet').querySelectorAll('option')).map(
    (option) => option.textContent ?? '',
  )
}

const DATA = worksheet({
  id: '1',
  name: 'Data',
  index: 0,
  partPath: 'xl/worksheets/sheet1.xml',
  rowCount: 2,
  columnCount: 2,
})
const SECRET = worksheet({
  id: '2',
  name: 'Secret',
  index: 1,
  visibility: 'very-hidden',
  partPath: 'xl/worksheets/sheet2.xml',
  rowCount: 2,
  columnCount: 1,
})

describe('Excel import screen', () => {
  it('states the XLSX-only limits and accept list before a file is chosen', () => {
    setup(fakeEngine())

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Preview an Excel worksheet',
    )
    expect(screen.getByText(/Legacy \.xls files/)).toBeInTheDocument()
    expect(screen.getByText('.xlsx')).toBeInTheDocument()
    expect(screen.getByLabelText('Choose an XLSX workbook')).toHaveAttribute(
      'accept',
      '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    expect(
      screen.getByRole('button', {
        name: 'Drop an XLSX workbook here, or press Enter to choose a file',
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('lists visible and very-hidden worksheets and previews the explicitly selected one', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => inspection([DATA, SECRET])
    engine.onExtract = async (input) => {
      const sheet = input.worksheetId === '1' ? DATA : SECRET
      return extractionFor(
        sheet,
        sheet.id === '1'
          ? [
              ['Code', 'Amount'],
              ['00123', '10'],
            ]
          : [['Value'], ['very-hidden-value']],
      )
    }
    setup(engine)
    await upload()

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(optionLabels()).toEqual([
      'Data — visible (2 rows × 2 columns)',
      'Secret — very hidden (2 rows × 1 columns)',
    ])
    expect(screen.getByRole('table')).toHaveTextContent('00123')
    expect(engine.extractInputs[0]).toMatchObject({ worksheetId: '1', headerRowIndex: 1 })

    fireEvent.change(screen.getByLabelText('Worksheet'), { target: { value: '2' } })

    await waitFor(() => expect(screen.getByRole('table')).toHaveTextContent('very-hidden-value'))
    expect(engine.extractInputs.at(-1)).toMatchObject({ worksheetId: '2', headerRowIndex: 1 })
    expect(
      screen.getByText(/This worksheet is marked very hidden in the workbook/),
    ).toBeInTheDocument()
  })

  it('rejects a malformed workbook before any worksheet data is read', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => ({
      ok: false,
      errors: [{ code: 'not-xlsx', message: 'The file is not an XLSX workbook.' }],
    })
    setup(engine)
    await upload('broken.xlsx')

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The workbook could not be inspected safely.',
      ),
    )
    expect(screen.getByRole('alert')).toHaveTextContent('The file is not an XLSX workbook.')
    expect(engine.extractInputs).toEqual([])
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('surfaces a background Worker failure and can retry full inspection', async () => {
    const engine = fakeEngine()
    let attempts = 0
    engine.onInspect = async () => {
      attempts += 1
      if (attempts === 1) throw new Error('The Excel background worker stopped unexpectedly.')
      return inspection([DATA])
    }
    setup(engine)
    await upload()

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The Excel background Worker failed.',
      ),
    )
    expect(screen.getByRole('alert')).toHaveTextContent('stopped unexpectedly')

    fireEvent.click(screen.getByRole('button', { name: 'Inspect this workbook again' }))
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(engine.inspectInputs).toHaveLength(2)
    expect(engine.extractInputs.length).toBeGreaterThan(0)
  })

  it('shows an empty-worksheet error without hiding the worksheet controls', async () => {
    const engine = fakeEngine()
    engine.onExtract = async () => ({
      ok: false,
      errors: [
        {
          code: 'empty-worksheet',
          message: 'Worksheet "Data" contains no cells to preview.',
        },
      ],
    })
    setup(engine)
    await upload()

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The selected worksheet could not be previewed.',
      ),
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Worksheet "Data" contains no cells to preview.',
    )
    expect(screen.getByLabelText('Worksheet')).toBeEnabled()
    expect(screen.getByLabelText('Header row')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('applies an explicit header row and keeps a stale response from replacing the current one', async () => {
    const engine = fakeEngine()
    const pending: {
      input: ExcelExtractInput
      resolve: (outcome: ExcelExtractionOutcome) => void
    }[] = []
    engine.onInspect = async () => inspection([DATA, SECRET])
    engine.onExtract = async (input) =>
      new Promise<ExcelExtractionOutcome>((resolve) => {
        pending.push({ input, resolve })
      })
    setup(engine)
    await upload()

    await waitFor(() => expect(pending).toHaveLength(1))
    fireEvent.change(screen.getByLabelText('Worksheet'), { target: { value: '2' } })
    await waitFor(() => expect(pending).toHaveLength(2))

    await act(async () => {
      pending[1]!.resolve(
        extractionFor(SECRET, [['Value'], ['current-secret']]),
      )
    })
    await waitFor(() => expect(screen.getByRole('table')).toHaveTextContent('current-secret'))

    await act(async () => {
      pending[0]!.resolve(
        extractionFor(DATA, [
          ['Code', 'Amount'],
          ['stale-data', '10'],
        ]),
      )
    })
    expect(screen.getByRole('table')).toHaveTextContent('current-secret')
    expect(screen.getByRole('table')).not.toHaveTextContent('stale-data')

    fireEvent.change(screen.getByLabelText('Header row'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use header row' }))
    await waitFor(() => expect(engine.extractInputs.at(-1)).toMatchObject({ headerRowIndex: 2 }))
    expect(engine.extractInputs.at(-1)).toMatchObject({ worksheetId: '2' })

    await act(async () => {
      pending[2]!.resolve(
        extractionFor(
          SECRET,
          [['Title'], ['Value'], ['header-applied']],
          2,
        ),
      )
    })
    await waitFor(() => expect(screen.getByRole('table')).toHaveTextContent('header-applied'))
    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent)
    expect(headers).toEqual(['Value'])
  })

  it('renders worksheet selection, warnings and fidelity notes as accessible text', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => ({
      ...inspection([DATA]),
      warnings: ['The file contents are XLSX, but the filename does not use the .xlsx extension.'],
    })
    engine.onExtract = async () =>
      extractExcelWorksheet({
        datasetId: 'dataset-1',
        workbookId: 'workbook-1',
        fileName: FILE_NAME,
        revision: 2,
        headerRowIndex: 1,
        worksheet: {
          id: DATA.id,
          name: DATA.name,
          index: DATA.index,
          visibility: DATA.visibility,
          rowCount: DATA.rowCount,
          columnCount: DATA.columnCount,
        },
        data: {
          sheetName: 'Data',
          rows: [
            ['Code', 'Note', 'When'],
            ['00123', '  spaced  ', new Date('2024-01-02T00:00:00.000Z')],
          ],
        },
        hasFormulaCells: true,
      })
    setup(engine)
    await upload()

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(
      screen.getByText(
        'The file contents are XLSX, but the filename does not use the .xlsx extension.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Formula cells show cached values')).toBeInTheDocument()
    expect(screen.getByText('Dates shown as ISO timestamps')).toBeInTheDocument()
    expect(screen.getByText('How cell values are shown')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Formula cells show the saved cached result; Tabelform does not recalculate formulas.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('table')).toHaveTextContent('2024-01-02T00:00:00.000Z')
    expect(screen.getByRole('table')).toHaveTextContent('spaced')
  })
})
