// @vitest-environment jsdom

import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { IDBFactory } from 'fake-indexeddb'
import { Blob as NodeBlob } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'

import {
  ExcelRequestCancelledError,
  type ExcelExtractInput,
  type ExcelExtractionOutcome,
  type ExcelEngine,
  type ExcelInspectInput,
} from '../../src/compute/excel-engine'
import { extractExcelWorksheet } from '../../src/core/excel/extract'
import type { ExcelWorkbookInspectionResult } from '../../src/core/excel/inspect'
import type { ExcelWorkbook, ExcelWorksheet } from '../../src/core/excel/model'
import { createProjectRepository, type ProjectRepository } from '../../src/core/projects/repository'
import { createProjectExcelPersistence } from '../../src/core/projects/excel-workbook-store'
import { ExcelEngineProvider } from '../../src/ui/excel/ExcelEngineProvider'
import { ExcelSessionProvider } from '../../src/ui/excel/excel-session'
import { ExcelImportPage } from '../../src/ui/ExcelImportPage'
import { ProjectStoreProvider } from '../../src/ui/projects/ProjectStoreProvider'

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

function inspection(worksheets: ExcelWorksheet[], workbookId = 'workbook-1'): ExcelWorkbookInspectionResult {
  const workbook: ExcelWorkbook = {
    schemaVersion: 1,
    id: workbookId,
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
  return {
    ok: true,
    workbook,
    worksheets: worksheets.map((sheet) => ({ ...sheet, workbookId })),
    warnings: [],
  }
}

function extractionFor(
  sheet: ExcelWorksheet,
  rows: readonly (readonly (string | number | boolean | null)[])[],
  input: ExcelExtractInput,
): ExcelExtractionOutcome {
  return extractExcelWorksheet({
    datasetId: input.datasetId,
    workbookId: input.workbookId,
    fileName: FILE_NAME,
    revision: input.revision,
    headerRowIndex: input.headerRowIndex,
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
  onInspect: (input: ExcelInspectInput) => Promise<ExcelWorkbookInspectionResult>
  onExtract: (input: ExcelExtractInput) => Promise<ExcelExtractionOutcome>
}

function fakeEngine(): FakeEngine {
  const engine: FakeEngine = {
    inspectInputs: [],
    extractInputs: [],
    onInspect: async () => inspection([DATA]),
    onExtract: async (input) =>
      extractionFor(
        DATA,
        [
          ['Code', 'Amount'],
          ['00123', '10'],
        ],
        input,
      ),
    async inspect(input) {
      engine.inspectInputs.push(input)
      return engine.onInspect(input)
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

function setup(
  engine: ExcelEngine,
  repository?: ProjectRepository,
  initialEntry = '/excel',
  strictMode = false,
) {
  const app = (
    <MemoryRouter initialEntries={[initialEntry]}>
      <ProjectStoreProvider {...(repository === undefined ? {} : { repository })}>
        <ExcelEngineProvider engine={engine}>
          <ExcelSessionProvider>
            <ExcelImportPage />
          </ExcelSessionProvider>
        </ExcelEngineProvider>
      </ProjectStoreProvider>
    </MemoryRouter>
  )
  return render(strictMode ? <StrictMode>{app}</StrictMode> : app)
}

async function upload(fileName = FILE_NAME): Promise<void> {
  const input = screen.getByLabelText('Choose an XLSX workbook')
  await act(async () => {
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array([0x50, 0x4b, 3, 4])], fileName)] },
    })
  })
}

function worksheetCheckbox(name: string): HTMLElement {
  return screen.getByRole('checkbox', { name: new RegExp(name) })
}

function previewButton(name: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`Preview ${name}`) })
}

function previewTable(): HTMLElement {
  return within(screen.getByRole('region', { name: /Preview rows for worksheet/ })).getByRole('table')
}

function candidateTable(): HTMLElement {
  return within(screen.getByRole('region', { name: /Candidate rows for worksheet/ })).getByRole('table')
}

function worksheetTables(): HTMLElement[] {
  return screen.getAllByRole('region')
    .filter((region) => /(?:Candidate|Preview) rows for worksheet/.test(region.getAttribute('aria-label') ?? ''))
    .map((region) => within(region).getByRole('table'))
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const DATA = worksheet({
  id: '1',
  name: 'Data',
  index: 0,
  partPath: 'xl/worksheets/sheet1.xml',
  rowCount: 2,
  columnCount: 2,
})
const CUSTOMERS = worksheet({
  id: '2',
  name: 'Customers',
  index: 1,
  partPath: 'xl/worksheets/sheet2.xml',
  rowCount: 4,
  columnCount: 3,
})
const SECRET = worksheet({
  id: '3',
  name: 'Secret',
  index: 2,
  visibility: 'very-hidden',
  partPath: 'xl/worksheets/sheet3.xml',
  rowCount: 2,
  columnCount: 1,
})
const EMPTY = worksheet({
  id: '4',
  name: 'Empty',
  index: 3,
  partPath: 'xl/worksheets/sheet4.xml',
  rowCount: 0,
  columnCount: 0,
})

const ROWS: Record<string, readonly (readonly (string | number | boolean | null)[])[]> = {
  Data: [
    ['Code', 'Amount'],
    ['00123', '10'],
  ],
  Customers: [
    ['Customer report'],
    ['Customer ID', 'Name', 'Active'],
    ['C-1', 'Ada', true],
    ['C-2', 'Grace', false],
  ],
  Secret: [['Value'], ['very-hidden-value']],
  Empty: [],
}

function extractFromRows(input: ExcelExtractInput): Promise<ExcelExtractionOutcome> {
  const sheet = [DATA, CUSTOMERS, SECRET, EMPTY].find(
    (candidate) => candidate.id === input.worksheetId,
  )!
  return Promise.resolve(extractionFor(sheet, ROWS[sheet.name] ?? [], input))
}

describe('Excel import screen', () => {
  it('saves selected worksheet datasets and restores them after reopening the saved workbook', async () => {
    const factory = new IDBFactory()
    vi.stubGlobal('indexedDB', factory)
    vi.stubGlobal('Blob', NodeBlob)
    try {
      const repository = createProjectRepository(factory)
      const project = await repository.createProject({ name: 'Saved Excel project' })
      const engine = fakeEngine()
      const firstRender = setup(engine, repository)
      await upload()
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Save selected worksheets' })).toBeEnabled()
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save selected worksheets' }))
      await waitFor(() => {
        expect(screen.getByText(/Saved 1 independent worksheet dataset/)).toBeInTheDocument()
      })

      const saved = await createProjectExcelPersistence(factory).list(project.id)
      expect(saved).toHaveLength(1)
      expect(saved[0]?.selectedWorksheetIds).toEqual([DATA.id])
      expect(saved[0]?.worksheetHeaderRows).toEqual([{ worksheetId: DATA.id, headerRowIndex: 1 }])
      firstRender.unmount()

      const reopenedEngine = fakeEngine()
      setup(
        reopenedEngine,
        repository,
        `/excel?projectId=${encodeURIComponent(project.id)}&workbookId=${encodeURIComponent(saved[0]!.id)}`,
        true,
      )
      await waitFor(() => expect(reopenedEngine.inspectInputs).toHaveLength(1))
      expect(Array.from(reopenedEngine.inspectInputs[0]!.bytes)).toEqual([0x50, 0x4b, 3, 4])
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Preview Data/ })).toHaveAttribute('aria-pressed', 'true')
      })
      expect(reopenedEngine.extractInputs.map((input) => input.worksheetId)).toContain(DATA.id)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows the shared Data Quality Centre for the active Excel worksheet', async () => {
    const engine = fakeEngine()
    engine.onInspect = async (input) => inspection([DATA], input.workbookId)
    engine.onExtract = extractFromRows
    setup(engine)
    await upload()
    const summary = await screen.findByText('Data Quality Centre · Data')
    fireEvent.click(summary)
    expect(screen.getByRole('heading', { name: 'Data Quality Centre' })).toBeInTheDocument()
    expect(screen.getByText(/Data · \d+ rows · \d+ columns/)).toBeInTheDocument()
  })

  it('keeps the project selected in the unified import route as the XLSX save destination', async () => {
    const factory = new IDBFactory()
    vi.stubGlobal('indexedDB', factory)
    vi.stubGlobal('Blob', NodeBlob)
    try {
      const repository = createProjectRepository(factory)
      const project = await repository.createProject({ name: 'Requested destination' })
      const engine = fakeEngine()
      engine.onInspect = async () => inspection([DATA])
      engine.onExtract = extractFromRows
      setup(engine, repository, `/excel?projectId=${encodeURIComponent(project.id)}`)
      await upload()
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save selected worksheets' })).toBeEnabled())
      expect(screen.getByRole('combobox', { name: 'Destination project' })).toHaveValue(project.id)
    } finally {
      vi.unstubAllGlobals()
    }
  })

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
    expect(screen.queryByRole('region', { name: /Preview rows for worksheet/ })).not.toBeInTheDocument()
  })

  it('auto-selects and previews the first visible worksheet as one independent dataset', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => inspection([DATA, SECRET])
    engine.onExtract = extractFromRows
    setup(engine)
    await upload()

    await waitFor(() => expect(previewTable()).toHaveTextContent('00123'))
    expect(worksheetCheckbox('Data')).toBeChecked()
    expect(worksheetCheckbox('Secret')).not.toBeChecked()
    expect(previewButton('Data')).toHaveAttribute('aria-pressed', 'true')
    expect(engine.extractInputs).toHaveLength(1)
    expect(engine.extractInputs[0]).toMatchObject({
      worksheetId: '1',
      headerRowIndex: 1,
      workbookId: engine.inspectInputs[0]!.workbookId,
    })
    expect(engine.extractInputs[0]!.datasetId).toBe(
      `excel-dataset-${engine.inspectInputs[0]!.revision}-0`,
    )
  })

  it('selects multiple worksheets, keeps each header row and switches previews independently', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => inspection([DATA, CUSTOMERS, SECRET])
    engine.onExtract = extractFromRows
    setup(engine)
    await upload()
    await waitFor(() => expect(previewTable()).toHaveTextContent('00123'))

    fireEvent.click(worksheetCheckbox('Customers'))
    await waitFor(() =>
      expect(screen.getByLabelText('Header row for Customers')).toBeInTheDocument(),
    )
    expect(worksheetCheckbox('Data')).toBeChecked()
    expect(worksheetCheckbox('Customers')).toBeChecked()
    expect(previewButton('Customers')).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(previewTable()).toHaveTextContent('Customer ID'))
    expect(engine.extractInputs).toHaveLength(2)
    expect(engine.extractInputs.at(-1)).toMatchObject({
      worksheetId: '2',
      headerRowIndex: 1,
    })

    fireEvent.change(screen.getByLabelText('Header row for Customers'), {
      target: { value: '2' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Use header row' }))
    await waitFor(() => expect(engine.extractInputs).toHaveLength(3))
    expect(engine.extractInputs.at(-1)).toMatchObject({
      worksheetId: '2',
      headerRowIndex: 2,
    })
    await waitFor(() => expect(previewTable()).toHaveTextContent('Ada'))
    expect(
      screen.getByRole('columnheader', { name: 'Name' }),
    ).toBeInTheDocument()

    fireEvent.click(previewButton('Data'))
    expect(previewTable()).toHaveTextContent('00123')
    expect(screen.getByLabelText('Header row for Data')).toHaveValue(1)
    expect(engine.extractInputs).toHaveLength(3)

    fireEvent.click(previewButton('Customers'))
    expect(previewTable()).toHaveTextContent('Ada')
    expect(screen.getByLabelText('Header row for Customers')).toHaveValue(2)

    fireEvent.click(worksheetCheckbox('Secret'))
    await waitFor(() => expect(previewTable()).toHaveTextContent('very-hidden-value'))
    expect(
      screen.getByText(/This worksheet is marked very hidden in the workbook/),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Header row for Secret')).toHaveValue(1)

    const inputs = engine.extractInputs
    expect(inputs.map((input) => input.worksheetId)).toEqual(['1', '2', '2', '3'])
    expect(new Set(inputs.map((input) => input.datasetId)).size).toBe(3)
    expect(new Set(inputs.map((input) => input.workbookId))).toEqual(
      new Set([engine.inspectInputs[0]!.workbookId]),
    )
  })

  it('adds and removes worksheets without discarding other successful selections', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => inspection([DATA, CUSTOMERS, SECRET])
    engine.onExtract = extractFromRows
    setup(engine)
    await upload()
    await waitFor(() => expect(previewTable()).toHaveTextContent('00123'))

    fireEvent.click(worksheetCheckbox('Customers'))
    await waitFor(() => expect(previewTable()).toHaveTextContent('Ada'))
    expect(worksheetCheckbox('Data')).toBeChecked()

    fireEvent.click(worksheetCheckbox('Customers'))
    expect(screen.queryByRole('button', { name: /Preview Customers/ })).not.toBeInTheDocument()
    expect(worksheetCheckbox('Customers')).not.toBeChecked()
    await waitFor(() => expect(previewTable()).toHaveTextContent('00123'))
    expect(worksheetCheckbox('Data')).toBeChecked()

    fireEvent.click(worksheetCheckbox('Data'))
    expect(screen.queryByRole('region', { name: /Preview rows for worksheet/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Select one or more worksheets to read/)).toBeInTheDocument()
    expect(worksheetCheckbox('Data')).not.toBeChecked()

    fireEvent.click(worksheetCheckbox('Secret'))
    await waitFor(() => expect(previewTable()).toHaveTextContent('very-hidden-value'))
    expect(worksheetCheckbox('Secret')).toBeChecked()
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
        'The file is not an XLSX workbook.',
      ),
    )
    expect(screen.getByRole('alert')).toHaveTextContent('The file is not an XLSX workbook.')
    expect(engine.extractInputs).toEqual([])
    expect(screen.queryByRole('region', { name: /Preview rows for worksheet/ })).not.toBeInTheDocument()
  })

  it('keeps the previous workbook session when a newly selected workbook fails preflight', async () => {
    const engine = fakeEngine()
    engine.onInspect = async (input) => inspection([DATA], input.workbookId)
    engine.onExtract = extractFromRows
    setup(engine)
    await upload()
    await waitFor(() => expect(previewTable()).toHaveTextContent('00123'))

    engine.onInspect = async () => ({
      ok: false,
      errors: [{ code: 'workbook-metadata-invalid', message: 'Rejected second workbook during preflight.' }],
    })
    const input = screen.getByLabelText('Choose an XLSX workbook')
    fireEvent.change(input, { target: { files: [new File(['invalid'], 'broken.xlsx')] } })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Rejected second workbook'))
    expect(previewTable()).toHaveTextContent('00123')
    expect(worksheetCheckbox('Data')).toBeChecked()
  })

  it('surfaces a background Worker failure and can retry full inspection', async () => {
    const engine = fakeEngine()
    let attempts = 0
    engine.onInspect = async () => {
      attempts += 1
      if (attempts === 1) throw new Error('The Excel background worker stopped unexpectedly.')
      return inspection([DATA])
    }
    engine.onExtract = extractFromRows
    setup(engine)
    await upload()

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The Excel background worker stopped unexpectedly.',
      ),
    )
    expect(screen.getByRole('alert')).toHaveTextContent('stopped unexpectedly')

    fireEvent.click(screen.getByRole('button', { name: 'Inspect this workbook again' }))
    await waitFor(() => expect(previewTable()).toBeInTheDocument())
    expect(engine.inspectInputs).toHaveLength(2)
    expect(engine.extractInputs.length).toBeGreaterThan(0)
  })

  it('keeps an empty worksheet error local and preserves the other selected preview', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => inspection([DATA, EMPTY])
    engine.onExtract = async (input) => {
      if (input.worksheetId === EMPTY.id) {
        return {
          ok: false,
          errors: [
            {
              code: 'empty-worksheet',
              message: 'Worksheet "Empty" contains no cells to preview.',
            },
          ],
        }
      }
      return extractFromRows(input)
    }
    setup(engine)
    await upload()
    await waitFor(() => expect(previewTable()).toHaveTextContent('00123'))

    fireEvent.click(worksheetCheckbox('Empty'))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Worksheet "Empty" could not be previewed safely.',
      ),
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Worksheet "Empty" contains no cells to preview.',
    )
    expect(screen.queryByRole('region', { name: /Preview rows for worksheet/ })).not.toBeInTheDocument()
    expect(worksheetCheckbox('Data')).toBeChecked()
    expect(previewButton('Empty')).toHaveTextContent('Needs attention')

    fireEvent.click(previewButton('Data'))
    expect(previewTable()).toHaveTextContent('00123')

    fireEvent.click(previewButton('Empty'))
    engine.onExtract = async (input) => {
      if (input.worksheetId !== EMPTY.id) return extractFromRows(input)
      return extractionFor(EMPTY, [['Value'], ['now-present']], input)
    }
    fireEvent.click(screen.getByRole('button', { name: 'Try this worksheet again' }))
    await waitFor(() => expect(previewTable()).toHaveTextContent('now-present'))
    expect(previewButton('Empty')).toHaveTextContent('Ready')
  })

  it('ignores stale and cancelled responses instead of replacing a newer selection result', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => inspection([DATA])
    const pending: ReturnType<typeof deferred<ExcelExtractionOutcome>>[] = []
    engine.onExtract = () => {
      const result = deferred<ExcelExtractionOutcome>()
      pending.push(result)
      return result.promise
    }
    setup(engine)
    await upload()
    await waitFor(() => expect(pending).toHaveLength(1))

    fireEvent.click(worksheetCheckbox('Data'))
    expect(screen.queryByRole('region', { name: /Preview rows for worksheet/ })).not.toBeInTheDocument()
    fireEvent.click(worksheetCheckbox('Data'))
    await waitFor(() => expect(pending).toHaveLength(2))

    await act(async () => {
      pending[0]!.resolve(
        extractionFor(
          DATA,
          [
            ['Code'],
            ['stale-data'],
          ],
          engine.extractInputs[0]!,
        ),
      )
    })
    expect(screen.queryByRole('region', { name: /Preview rows for worksheet/ })).not.toBeInTheDocument()

    await act(async () => {
      pending[1]!.resolve(
        extractionFor(
          DATA,
          [
            ['Code'],
            ['current-data'],
          ],
          engine.extractInputs[1]!,
        ),
      )
    })
    await waitFor(() => expect(previewTable()).toHaveTextContent('current-data'))
    expect(previewTable()).not.toHaveTextContent('stale-data')

    fireEvent.click(worksheetCheckbox('Data'))
    await waitFor(() =>
      expect(screen.getByText(/Select one or more worksheets to read/)).toBeInTheDocument(),
    )
    fireEvent.click(worksheetCheckbox('Data'))
    await waitFor(() => expect(pending).toHaveLength(3))
    await act(async () => {
      pending[2]!.reject(new ExcelRequestCancelledError())
    })
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Reading worksheet "Data" was cancelled before it completed.',
      ),
    )
    expect(screen.queryByRole('region', { name: /Preview rows for worksheet/ })).not.toBeInTheDocument()
  })

  it('renders worksheet selection, warnings and fidelity notes as accessible text', async () => {
    const engine = fakeEngine()
    engine.onInspect = async () => ({
      ...inspection([DATA]),
      warnings: ['The file contents are XLSX, but the filename does not use the .xlsx extension.'],
    })
    engine.onExtract = async (input) =>
      extractExcelWorksheet({
        datasetId: input.datasetId,
        workbookId: input.workbookId,
        fileName: FILE_NAME,
        revision: input.revision,
        headerRowIndex: input.headerRowIndex,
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

    await waitFor(() => expect(previewTable()).toBeInTheDocument())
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
    expect(previewTable()).toHaveTextContent('2024-01-02T00:00:00.000Z')
    expect(previewTable()).toHaveTextContent('spaced')
  })

  it('previews operations separately, invalidates stale previews, and supports undo and redo', async () => {
    const engine = fakeEngine()
    engine.onInspect = async (input) => inspection([DATA], input.workbookId)
    engine.onExtract = async (input) => extractionFor(DATA, ROWS.Data!, input)
    setup(engine)
    await upload()
    await waitFor(() => expect(worksheetTables()).toHaveLength(1))
    expect(previewTable()).toHaveTextContent('00123')

    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'renameColumn' } })
    fireEvent.change(screen.getByLabelText('New column name'), { target: { value: 'Code renamed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview operation' }))

    await waitFor(() => expect(worksheetTables()).toHaveLength(2))
    expect(candidateTable()).toHaveTextContent('Code renamed')
    expect(previewTable()).toHaveTextContent('Code')
    expect(previewTable()).not.toHaveTextContent('Code renamed')

    fireEvent.change(screen.getByLabelText('New column name'), { target: { value: 'Code revised' } })
    await waitFor(() => expect(worksheetTables()).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Preview operation' }))
    await waitFor(() => expect(worksheetTables()).toHaveLength(2))
    expect(candidateTable()).toHaveTextContent('Code revised')
    expect(previewTable()).not.toHaveTextContent('Code revised')

    fireEvent.click(screen.getByRole('button', { name: 'Apply operation' }))
    await waitFor(() => expect(worksheetTables()).toHaveLength(1))
    expect(previewTable()).toHaveTextContent('Code revised')
    expect(screen.getByText(/1 applied \/ 1 recorded/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(previewTable()).toHaveTextContent('Code'))
    expect(previewTable()).not.toHaveTextContent('Code revised')

    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    await waitFor(() => expect(previewTable()).toHaveTextContent('Code revised'))

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(previewTable()).toHaveTextContent('Code'))
    fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'renameColumn' } })
    fireEvent.change(screen.getByLabelText('New column name'), { target: { value: 'Code final' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview operation' }))
    await waitFor(() => expect(worksheetTables()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Apply operation' }))
    await waitFor(() => expect(previewTable()).toHaveTextContent('Code final'))
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled()
  })

})
