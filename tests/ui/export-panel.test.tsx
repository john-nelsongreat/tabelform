// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { MainThreadEngine } from '../../src/compute/MainThreadEngine'
import type {
  AnalyzeExportInput,
  ComputeEngine,
  ExportCsvInput,
} from '../../src/compute/compute-engine'
import type { ExportAnalysisResult, ExportFileResult } from '../../src/core/export/result'
import type { Operation } from '../../src/core/schemas/operations'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import { useCleaningSession, type CleaningSessionValue } from '../../src/ui/cleaning-session-context'
import { ComputeEngineContext } from '../../src/ui/compute/compute-engine-context'
import { ExportPanel } from '../../src/ui/export/ExportPanel'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

// Built from codepoints so the arrow never has to appear in this file.
const RIGHT_ARROW = String.fromCharCode(0x2192)

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }
const REMOVE_EMPTY_ROWS: Operation = { type: 'removeEmptyRows' }

const BOM_LABEL = 'Include a UTF-8 byte order mark (BOM)'
const MITIGATION_LABEL =
  'Prefix these values with an apostrophe so spreadsheets read them as text'
const LIMITATION =
  'This check covers common patterns only. Tabelform cannot guarantee that a file is safe to open in every spreadsheet program.'
const NO_FINDINGS = 'No values starting with formula characters were found by this check.'
const BOM_BYTES = [0xef, 0xbb, 0xbf]

// Built from code points so the special characters never have to appear in this file.
const RSQUO = String.fromCodePoint(0x2019)
const BOM_EXPLANATION =
  'Excel on Windows needs a BOM to read any non-ASCII text (accents, Yoruba and other scripts, emoji). Some other tools do not expect a BOM.'
const APOSTROPHE_VISIBILITY =
  'In spreadsheet programs the apostrophe stays visible in the cell, and it becomes part of the value if the file is imported into another system.'
const REFORMAT_NOTE =
  `Spreadsheet programs may reformat values when they open a CSV: leading zeros, long numbers and date-like text can change. The file keeps your values as they are; to keep them as text, use the program${RSQUO}s text import instead of opening the file directly.`
const nonAsciiSentence = (count: number): string =>
  `${count.toLocaleString('en-US')} value${count === 1 ? '' : 's'} ${
    count === 1 ? 'contains' : 'contain'
  } non-ASCII characters. Excel on Windows shows them garbled unless the BOM option is on.`

function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(process.cwd(), 'fixtures', name)))
}

class ManualAnalysisEngine extends MainThreadEngine {
  readonly pending: Array<{
    input: AnalyzeExportInput
    resolve: (result: ExportAnalysisResult) => void
  }> = []

  override analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult> {
    return new Promise<ExportAnalysisResult>((resolve) => {
      this.pending.push({ input, resolve })
    })
  }
}

class FailingAnalysisEngine extends MainThreadEngine {
  override analyzeExport(): Promise<ExportAnalysisResult> {
    return Promise.resolve({
      ok: false,
      errors: [
        {
          stepIndex: 0,
          code: 'invalid-operation',
          message: 'The analysis failed for this data.',
        },
      ],
    })
  }
}

class FailingExportEngine extends MainThreadEngine {
  override exportCsv(): Promise<ExportFileResult> {
    return Promise.resolve({
      ok: false,
      errors: [
        {
          stepIndex: 0,
          code: 'invalid-operation',
          message: 'The export could not be built.',
        },
      ],
    })
  }
}

class GatedExportEngine extends MainThreadEngine {
  private releaseExport: (() => void) | null = null
  private gate = new Promise<void>((resolve) => {
    this.releaseExport = resolve
  })

  override async exportCsv(input: ExportCsvInput): Promise<ExportFileResult> {
    await this.gate
    return super.exportCsv(input)
  }

  release(): void {
    this.releaseExport?.()
  }
}

interface CapturedDownload {
  bytes: Uint8Array
  fileName: string
  mimeType: string
}

interface Harness {
  downloads: CapturedDownload[]
  imported: () => ImportSessionValue
  cleaning: () => CleaningSessionValue
  openCsv: (text: string, fileName?: string) => Promise<void>
  openBytes: (fileName: string, bytes: Uint8Array) => Promise<void>
  addStep: (operation: Operation) => Promise<void>
  download: () => HTMLButtonElement
  waitForDownload: (count: number) => Promise<void>
}

function setup(engine: ComputeEngine = new MainThreadEngine()): Harness {
  const downloads: CapturedDownload[] = []
  let importedValue: ImportSessionValue | undefined
  let cleaningValue: CleaningSessionValue | undefined

  function Probe() {
    importedValue = useImportSession()
    cleaningValue = useCleaningSession()
    return null
  }

  render(
    <ComputeEngineContext.Provider value={engine}>
      <ImportSessionProvider>
        <CleaningSessionProvider>
          <ExportPanel
            downloadFile={(bytes, fileName, mimeType) => {
              downloads.push({ bytes: new Uint8Array(bytes), fileName, mimeType })
            }}
          />
          <Probe />
        </CleaningSessionProvider>
      </ImportSessionProvider>
    </ComputeEngineContext.Provider>,
  )

  const imported = (): ImportSessionValue => {
    if (importedValue === undefined) throw new Error('probe never rendered')
    return importedValue
  }
  const cleaning = (): CleaningSessionValue => {
    if (cleaningValue === undefined) throw new Error('probe never rendered')
    return cleaningValue
  }

  async function openBytes(fileName: string, bytes: Uint8Array): Promise<void> {
    act(() => {
      imported().openFile(fileName, bytes)
    })
    await waitFor(
      () => {
        if (imported().result === null || imported().isReading) throw new Error('import still running')
      },
    )
  }

  async function openCsv(text: string, fileName = 'sample.csv'): Promise<void> {
    await openBytes(fileName, encode(text))
  }

  async function addStep(operation: Operation): Promise<void> {
    act(() => {
      cleaning().addStep(operation)
    })
    await waitFor(
      () => {
        if (cleaning().result === null || cleaning().isApplying) throw new Error('steps still applying')
      },
    )
  }

  const download = (): HTMLButtonElement => screen.getByRole('button', { name: 'Download CSV' })

  async function waitForDownload(count: number): Promise<void> {
    await waitFor(
      () => {
        if (downloads.length < count) throw new Error(`expected ${count} downloads, got ${downloads.length}`)
      },
    )
  }

  return { downloads, imported, cleaning, openCsv, openBytes, addStep, download, waitForDownload }
}

async function waitForSummary(text: string): Promise<void> {
  await waitFor(
    () => {
      if (screen.queryByText(text) === null) throw new Error(`missing summary: ${text}`)
    },
  )
}

async function waitForReady(harness: Harness, summary: string): Promise<void> {
  await waitForSummary(summary)
  await waitFor(
    () => {
      if (harness.download().disabled) throw new Error('download is still disabled')
    },
  )
}

/** The analysis is scheduled from an effect, so it is not necessarily pending when the import resolves. */
async function waitForPending(engine: ManualAnalysisEngine, count: number): Promise<void> {
  await waitFor(
    () => {
      if (engine.pending.length !== count) {
        throw new Error(`expected ${count} pending analyses, got ${engine.pending.length}`)
      }
    },
  )
}

function openOptions(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Export options' }))
}

afterEach(() => {
  cleanup()
})

describe('export panel readiness', () => {
  it('describes the rebuilt file and shows the rows and columns when ready', async () => {
    const harness = setup()

    expect(harness.download()).toBeDisabled()
    expect(screen.getByText('No imported data is available to export.')).toBeInTheDocument()

    await harness.openCsv('id,name\n1,Ada\n2,Grace\n')
    await waitForReady(harness, 'The export will contain 2 rows × 2 columns.')

    expect(
      screen.getByRole('heading', { level: 2, name: 'Export cleaned CSV' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/rebuilt from the cleaned data/)).toBeInTheDocument()
    expect(screen.getByText(/Quoting, encoding, BOM and line endings may differ/)).toBeInTheDocument()
    expect(screen.getByText(/will not be byte-identical to the original/)).toBeInTheDocument()
    expect(
      screen.getByText('No steps are applied, so this re-serializes the imported data.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Checking the export/)).toBeNull()
  })

  it('shows a checking status and disables the download until the analysis arrives', async () => {
    const engine = new ManualAnalysisEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1,Ada\n')

    await waitFor(() => {
      if (screen.queryByText('Checking the export…') === null) throw new Error('no checking status')
    })
    const checking = screen.getByText('Checking the export…')
    expect(checking).toHaveAttribute('aria-live', 'polite')
    expect(harness.download()).toBeDisabled()
    expect(screen.getByText('The export is still being checked.')).toBeInTheDocument()

    await waitForPending(engine, 1)
    const pending = engine.pending[0]
    if (pending === undefined) throw new Error('no pending analysis')
    const result = await new MainThreadEngine().analyzeExport(pending.input)
    await act(async () => {
      pending.resolve(result)
    })

    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')
    expect(screen.queryByText('Checking the export…')).toBeNull()
  })

  it('drops the zero-steps note once a step exists', async () => {
    const harness = setup()

    await harness.openCsv('id,name\n1, Ada \n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')
    expect(
      screen.getByText('No steps are applied, so this re-serializes the imported data.'),
    ).toBeInTheDocument()

    await harness.addStep(TRIM_ALL)
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')
    expect(
      screen.queryByText('No steps are applied, so this re-serializes the imported data.'),
    ).toBeNull()
  })

  it('states header notes only when headers need them', async () => {
    const duplicate = setup()
    await duplicate.openCsv('id,name,name\n1,Ada,Byron\n')
    await waitForReady(duplicate, 'The export will contain 1 row × 3 columns.')
    expect(screen.getByText('Header notes: 1 duplicate header.')).toBeInTheDocument()
    cleanup()

    const sparse = setup()
    await sparse.openCsv('id,name,\n1,Ada,x,extra\n')
    await waitForReady(sparse, 'The export will contain 1 row × 4 columns.')
    expect(screen.getByText('Header notes: 1 empty header, 1 generated header.')).toBeInTheDocument()
    cleanup()

    const plain = setup()
    await plain.openCsv('id,name\n1,Ada\n')
    await waitForReady(plain, 'The export will contain 1 row × 2 columns.')
    expect(screen.queryByText(/Header notes/)).toBeNull()
  })

  it('ignores a stale analysis after steps change and shows the new count', async () => {
    const engine = new ManualAnalysisEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1,Ada\n , \n2,Grace\n')
    await waitForPending(engine, 1)
    const first = engine.pending[0]
    if (first === undefined) throw new Error('no first analysis')
    const firstResult = await new MainThreadEngine().analyzeExport(first.input)
    await act(async () => {
      first.resolve(firstResult)
    })
    await waitForReady(harness, 'The export will contain 3 rows × 2 columns.')

    await harness.addStep(REMOVE_EMPTY_ROWS)
    await waitForPending(engine, 2)
    await waitFor(() => {
      if (screen.queryByText('Checking the export…') === null) throw new Error('no checking status')
    })
    expect(harness.download()).toBeDisabled()

    const second = engine.pending[1]
    if (second === undefined) throw new Error('no second analysis')
    const secondResult = await new MainThreadEngine().analyzeExport(second.input)
    await act(async () => {
      second.resolve(secondResult)
    })
    await waitForReady(harness, 'The export will contain 2 rows × 2 columns.')

    await act(async () => {
      first.resolve({
        ok: true,
        summary: {
          rowCount: 99,
          columnCount: 99,
          headerNotes: { emptyHeaderCount: 0, duplicateHeaderCount: 0, generatedHeaderCount: 0 },
          nonAsciiCellCount: 0,
          formula: {
            flaggedCellCount: 0,
            flaggedHeaderCount: 0,
            flaggedColumnIds: [],
            examples: [],
          },
        },
      })
    })

    expect(screen.queryByText('The export will contain 99 rows × 99 columns.')).toBeNull()
    expect(screen.getByText('The export will contain 2 rows × 2 columns.')).toBeInTheDocument()
  })

  it('surfaces an analysis failure and keeps the download disabled', async () => {
    const harness = setup(new FailingAnalysisEngine())

    await harness.openCsv('id,name\n1,Ada\n')

    await waitFor(() => {
      const alert = screen.getByRole('alert')
      if (!alert.textContent?.includes('The export check failed.')) throw new Error('no alert')
    })
    expect(screen.getByRole('alert')).toHaveTextContent('The analysis failed for this data.')
    expect(harness.download()).toBeDisabled()
    expect(screen.getByText('The export check failed, so the download is unavailable.')).toBeInTheDocument()
  })
})

describe('export panel options and download', () => {
  const SIMPLE_CSV = 'id,name\n1,Ada\n2,Grace\n'
  const CRLF_TEXT = 'id,name\r\n1,Ada\r\n2,Grace\r\n'

  it('defaults to no BOM and CRLF, and switches bytes with the options', async () => {
    const harness = setup()
    await harness.openCsv(SIMPLE_CSV)
    await waitForReady(harness, 'The export will contain 2 rows × 2 columns.')

    openOptions()
    const bom = screen.getByRole('checkbox', { name: BOM_LABEL })
    expect(bom).not.toBeChecked()
    expect(screen.getByRole('radio', { name: 'Windows (CRLF)' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Unix (LF)' })).not.toBeChecked()

    fireEvent.click(harness.download())
    await harness.waitForDownload(1)

    const plain = harness.downloads[0]
    if (plain === undefined) throw new Error('no download')
    expect(plain.fileName).toBe('sample-cleaned.csv')
    expect(plain.mimeType).toBe('text/csv;charset=utf-8')
    expect(decode(plain.bytes)).toBe(CRLF_TEXT)
    expect(Array.from(plain.bytes.slice(0, 3))).not.toEqual(BOM_BYTES)
    expect(
      screen.getByText(
        `Downloaded sample-cleaned.csv — 2 rows, 2 columns, ${encode(CRLF_TEXT).byteLength} bytes.`,
      ),
    ).toBeInTheDocument()

    fireEvent.click(bom)
    fireEvent.click(harness.download())
    await harness.waitForDownload(2)
    const withBom = harness.downloads[1]
    if (withBom === undefined) throw new Error('no BOM download')
    expect(Array.from(withBom.bytes.slice(0, 3))).toEqual(BOM_BYTES)
    expect(decode(withBom.bytes.slice(3))).toBe(CRLF_TEXT)

    fireEvent.click(bom)
    fireEvent.click(screen.getByRole('radio', { name: 'Unix (LF)' }))
    fireEvent.click(harness.download())
    await harness.waitForDownload(3)
    const lf = harness.downloads[2]
    if (lf === undefined) throw new Error('no LF download')
    expect(decode(lf.bytes)).toBe('id,name\n1,Ada\n2,Grace\n')
    expect(Array.from(lf.bytes.slice(0, 3))).not.toEqual(BOM_BYTES)
  })

  it('derives the file name from the imported file', async () => {
    const harness = setup()
    await harness.openCsv('id,name\n1,Ada\n', 'Staff Data (final).csv')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    fireEvent.click(harness.download())
    await harness.waitForDownload(1)
    expect(harness.downloads[0]?.fileName).toBe('Staff Data (final)-cleaned.csv')
  })

  it('downloads the original file unchanged as a separate control', async () => {
    const harness = setup()
    const bytes = fixtureBytes('formula-like.csv')
    await harness.openBytes('formula-like.csv', bytes)
    await waitForReady(harness, 'The export will contain 4 rows × 2 columns.')

    fireEvent.click(screen.getByRole('button', { name: 'Download original file (unchanged)' }))
    await harness.waitForDownload(1)

    const original = harness.downloads[0]
    if (original === undefined) throw new Error('no original download')
    expect(original.fileName).toBe('formula-like.csv')
    expect(original.mimeType).toBe('text/csv')
    expect(Array.from(original.bytes)).toEqual(Array.from(bytes))
  })

  it('reports an export error in an alert and downloads nothing', async () => {
    const harness = setup(new FailingExportEngine())
    await harness.openCsv(SIMPLE_CSV)
    await waitForReady(harness, 'The export will contain 2 rows × 2 columns.')

    fireEvent.click(harness.download())

    await waitFor(() => {
      if (screen.queryByText('The export could not be built.') === null) throw new Error('no export error')
    })
    expect(screen.getByRole('alert')).toHaveTextContent('The export could not be built.')
    expect(harness.downloads).toHaveLength(0)
  })
})

describe('export panel formula-like warning', () => {
  it('lists counts, affected columns and examples from the fixture', async () => {
    const harness = setup()
    await harness.openBytes('formula-like.csv', fixtureBytes('formula-like.csv'))
    await waitForReady(harness, 'The export will contain 4 rows × 2 columns.')

    expect(screen.getByRole('heading', { name: 'Formula-like values found' })).toBeInTheDocument()
    expect(
      screen.getByText('Found 2 values and 0 headers that start with a formula character.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Columns affected: value.')).toBeInTheDocument()
    expect(screen.getByText(LIMITATION)).toBeInTheDocument()
    expect(screen.queryByText(NO_FINDINGS)).toBeNull()

    const table = screen.getByRole('table')
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3)
    const first = within(rows[1] as HTMLElement).getAllByRole('cell').map((cell) => cell.textContent)
    const second = within(rows[2] as HTMLElement).getAllByRole('cell').map((cell) => cell.textContent)
    expect(first).toEqual(['1', 'value', '=1+2'])
    expect(second).toEqual(['2', 'value', '@SUM(A1)'])

    expect(screen.queryByText(/Tabelform (will|does) protect/i)).toBeNull()
    expect(screen.queryByText(/your files? (is|are) safe/i)).toBeNull()
  })

  it('reveals hidden characters and labels header findings', async () => {
    const harness = setup()
    await harness.openCsv(`=total,value\n1,\t=1+2\n`)
    await waitForSummary('The export will contain 1 row × 2 columns.')

    expect(
      screen.getByText('Found 1 value and 1 header that start with a formula character.'),
    ).toBeInTheDocument()

    const rows = within(screen.getByRole('table')).getAllByRole('row')
    const headerExample = within(rows[2] as HTMLElement).getAllByRole('cell').map((cell) => cell.textContent)
    expect(headerExample).toEqual(['Header', '=total', '=total'])

    const valueExample = within(rows[1] as HTMLElement).getAllByRole('cell').map((cell) => cell.textContent)
    expect(valueExample[2]).toBe(`${RIGHT_ARROW}=1+2`)
  })

  it('says only that nothing was found when no value is flagged', async () => {
    const harness = setup()
    await harness.openCsv('id,name\n1,Ada\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    expect(screen.getByText(NO_FINDINGS)).toBeInTheDocument()
    expect(screen.getByText(LIMITATION)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Formula-like values found' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: MITIGATION_LABEL })).toBeNull()
  })

  it('prefixes only flagged values when mitigation is chosen and never changes the data', async () => {
    const harness = setup()
    await harness.openBytes('export-edge-cases.csv', fixtureBytes('export-edge-cases.csv'))
    await waitForSummary('The export will contain 8 rows × 4 columns.')
    await waitFor(() => {
      if (harness.download().disabled) throw new Error('download is still disabled')
    })

    expect(
      screen.getByText('Found 5 values and 0 headers that start with a formula character.'),
    ).toBeInTheDocument()
    const mitigation = screen.getByRole('checkbox', { name: MITIGATION_LABEL })
    expect(mitigation).not.toBeChecked()
    expect(
      screen.getByText(
        'Prefixing will change 5 values in the exported file. The data in Tabelform is not changed.',
      ),
    ).toBeInTheDocument()

    const before = harness.cleaning().result
    if (before === null || !before.ok) throw new Error('no working data before the export')
    const rowsBefore = before.dataset.rows.map((row) => [...row])

    fireEvent.click(mitigation)
    fireEvent.click(harness.download())
    await harness.waitForDownload(1)

    const download = harness.downloads[0]
    if (download === undefined) throw new Error('no download')
    const text = decode(download.bytes)

    expect(text.split("'").length - 1).toBe(5)
    expect(text).toContain("'=1+2")
    expect(text).toContain("'@SUM(A1)")
    expect(text).toContain("'-2+3")
    expect(text).toContain("'+1-1")
    expect(text).toContain("'-A1")
    expect(text).toContain('-12.5')
    expect(text).not.toContain("'-12.5")
    expect(text).toContain('+234 803 000 0000')
    expect(text).not.toContain("'+234")
    expect(text).toContain(',+5')
    expect(text).not.toContain("'+5")
    expect(text).toContain(',-3')
    expect(text).not.toContain("'-3")

    expect(
      screen.getByText(
        /^Downloaded export-edge-cases-cleaned\.csv — 8 rows, 4 columns, [\d,]+ bytes; 5 values prefixed with an apostrophe\.$/,
      ),
    ).toBeInTheDocument()

    const after = harness.cleaning().result
    if (after === null || !after.ok) throw new Error('no working data after the export')
    expect(after.dataset.rows).toEqual(rowsBefore)
  })
})

describe('export panel accessibility', () => {
  it('keeps the preparation and result regions mounted before and after a download', async () => {
    const engine = new GatedExportEngine()
    const harness = setup(engine)

    await harness.openCsv('id,name\n1,Ada\n2,Grace\n')
    await waitForReady(harness, 'The export will contain 2 rows × 2 columns.')

    const preparation = screen.getByRole('status', { name: 'Export preparation status' })
    const result = screen.getByRole('status', { name: 'Export result status' })
    expect(preparation.textContent).toBe('')
    expect(result.textContent).toBe('')
    expect(preparation.className).toContain('sr-only')
    expect(result.className).toContain('sr-only')

    fireEvent.click(harness.download())
    await waitFor(() => {
      if (preparation.textContent !== 'Preparing the file…') throw new Error('not preparing')
    })
    expect(screen.getByRole('status', { name: 'Export preparation status' })).toBe(preparation)

    await act(async () => {
      engine.release()
    })
    await harness.waitForDownload(1)
    await waitFor(() => {
      if (!result.textContent?.includes('Downloaded sample-cleaned.csv')) {
        throw new Error('no export result')
      }
    })

    expect(screen.getByRole('status', { name: 'Export result status' })).toBe(result)
    expect(preparation.textContent).toBe('')
    expect(preparation.className).toContain('sr-only')
  })

  it('keeps the checking live region in the DOM before its text changes', async () => {
    const engine = new ManualAnalysisEngine()
    const harness = setup(engine)

    const live = document.querySelector('p[aria-live="polite"]')
    expect(live).not.toBeNull()
    expect(live?.textContent).toBe('')

    await harness.openCsv('id,name\n1,Ada\n')
    await waitForPending(engine, 1)

    expect(document.querySelector('p[aria-live="polite"]')).toBe(live)
    expect(live).toHaveTextContent('Checking the export…')

    const pending = engine.pending[0]
    if (pending === undefined) throw new Error('no pending analysis')
    const result = await new MainThreadEngine().analyzeExport(pending.input)
    await act(async () => {
      pending.resolve(result)
    })

    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')
    expect(document.querySelector('p[aria-live="polite"]')).toBe(live)
    expect(live?.textContent).toBe('')
  })

  it('makes the formula-like warning table a named, focusable scroll region', async () => {
    const harness = setup()

    await harness.openCsv('id,value\n1,=1+2\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    const region = screen.getByRole('region', {
      name: 'Formula-like values table, scrollable',
    })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(within(region).getByRole('table')).toBeInTheDocument()
  })

  it('shows the apostrophe-prefix choice before the export options are opened', async () => {
    const harness = setup()

    await harness.openCsv('id,value\n1,=1+2\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    const options = screen.getByRole('button', { name: 'Export options' })
    expect(options).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByLabelText(MITIGATION_LABEL)).toBeVisible()
    expect(screen.getByText(/Prefixing will change/)).toBeVisible()
    expect(screen.queryByLabelText(BOM_LABEL)).toBeNull()
  })
})

describe('export panel evidence-driven copy', () => {
  it('explains the BOM in the options and keeps it off by default', async () => {
    const harness = setup()
    await harness.openCsv('id,name\n1,Ada\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    openOptions()
    expect(screen.getByText(BOM_EXPLANATION)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: BOM_LABEL })).not.toBeChecked()
  })

  it('warns that the apostrophe stays visible and becomes part of the value', async () => {
    const harness = setup()
    await harness.openCsv('id,value\n1,=1+2\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    expect(screen.getByRole('button', { name: 'Export options' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.getByText(APOSTROPHE_VISIBILITY)).toBeInTheDocument()
  })

  it('notes near the download that spreadsheet programs may reformat values', async () => {
    const harness = setup()
    await harness.openCsv('id,name\n1,Ada\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    expect(screen.getByText(REFORMAT_NOTE)).toBeInTheDocument()
  })

  it('says how many values contain non-ASCII characters', async () => {
    const harness = setup()
    await harness.openCsv('id,name\n1,José\n2,Adékúnlé\n3,Grace\n')
    await waitForReady(harness, 'The export will contain 3 rows × 2 columns.')

    expect(screen.getByText(nonAsciiSentence(2))).toBeInTheDocument()
  })

  it('uses the singular form for exactly one non-ASCII value', async () => {
    const harness = setup()
    await harness.openCsv('id,name\n1,José\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    expect(screen.getByText(nonAsciiSentence(1))).toBeInTheDocument()
  })

  it('does not mention non-ASCII characters when every value is ASCII', async () => {
    const harness = setup()
    await harness.openCsv('id,name\n1,Ada\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    expect(screen.queryByText(/non-ASCII characters/)).toBeNull()
  })

  it('shows the non-ASCII hint without opening the export options', async () => {
    const harness = setup()
    await harness.openCsv('id,name\n1,José\n')
    await waitForReady(harness, 'The export will contain 1 row × 2 columns.')

    const options = screen.getByRole('button', { name: 'Export options' })
    expect(options).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText(nonAsciiSentence(1))).toBeInTheDocument()
    expect(screen.queryByLabelText(BOM_LABEL)).toBeNull()
  })
})
