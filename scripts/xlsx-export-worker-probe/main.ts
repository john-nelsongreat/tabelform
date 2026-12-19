import { readSheet } from 'read-excel-file/universal-single-thread'

import { WorkerEngine } from '../../src/compute/WorkerEngine'

declare global {
  interface Window {
    __xlsxStressResult?: {
      status: 'pass' | 'fail'
      message?: string
      rowCount?: number
      columnCount?: number
      outputBytes?: number
      sheetCount?: number
    }
    __xlsxExportResult?: {
      status: 'pass' | 'fail'
      message?: string
      outputBytes?: number
      rows?: string[][]
    }
  }
}

const button = document.querySelector<HTMLButtonElement>('#generate')
const status = document.querySelector<HTMLElement>('#status')
const link = document.querySelector<HTMLAnchorElement>('#download-link')

if (button === null || status === null || link === null) {
  throw new Error('The XLSX Worker probe page is incomplete.')
}

button.addEventListener('click', async () => {
  button.disabled = true
  status.textContent = 'Generating workbook in the compute Worker…'
  window.__xlsxExportResult = undefined

  try {
    const engine = new WorkerEngine()
    const bytes = new TextEncoder().encode('ID,Formula-like text\n00123,=1+1\n00007, leading and trailing \n')
    const imported = await engine.import({ revision: 1, bytes, settings: {} })
    if (!imported.ok) throw new Error('The Worker could not import the XLSX fixture data.')

    const exported = await engine.exportXlsx({
      revision: 1,
      operations: [],
    })
    if (!exported.ok) throw new Error(exported.message)

    const outputBytes = new Uint8Array(await exported.blob.arrayBuffer())
    const rows = await readSheet<string>(outputBytes, 'Data', {
      trim: false,
      parseNumber: (value) => value,
    })
    const expected = [
      ['ID', 'Formula-like text'],
      ['00123', '=1+1'],
      ['00007', ' leading and trailing '],
    ]
    if (JSON.stringify(rows) !== JSON.stringify(expected)) {
      throw new Error('The independent reader found changed cell text or identifiers.')
    }

    link.href = URL.createObjectURL(exported.blob)
    link.hidden = false
    window.__xlsxExportResult = { status: 'pass', outputBytes: exported.byteLength, rows }
    status.textContent = 'PASS — Worker generated and independently reopened the XLSX file.'
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    window.__xlsxExportResult = { status: 'fail', message }
    status.textContent = `FAIL — ${message}`
  } finally {
    button.disabled = false
  }
})

const largeButton = document.querySelector<HTMLButtonElement>('#generate-large')
const largeStatus = document.querySelector<HTMLElement>('#large-status')
const largeLink = document.querySelector<HTMLAnchorElement>('#large-download-link')

if (largeButton === null || largeStatus === null || largeLink === null) {
  throw new Error('The large XLSX Worker probe controls are incomplete.')
}

async function importLargeFixture(engine: WorkerEngine): Promise<{ rowCount: number; columnCount: number }> {
  const response = await fetch('/large-500k.csv')
  if (!response.ok) throw new Error('The 500,000-row CSV fixture could not be loaded.')
  const bytes = new Uint8Array(await response.arrayBuffer())
  const imported = await engine.import({ revision: 2, bytes, settings: {} })
  if (!imported.ok) {
    const detail = imported.errors.map((error) => `${error.code}: ${error.message}`).join('; ')
    throw new Error(`The compute Worker refused the 499,999-data-row CSV fixture: ${detail}`)
  }
  return {
    rowCount: imported.dataset.rows.length,
    columnCount: imported.dataset.columns.length,
  }
}

largeButton.addEventListener('click', async () => {
  largeButton.disabled = true
  largeStatus.textContent = 'Importing and generating 3,000,000 cells in the compute Worker…'
  window.__xlsxStressResult = undefined
  try {
    const engine = new WorkerEngine()
    const imported = await importLargeFixture(engine)
    if (imported.rowCount !== 499_999 || imported.columnCount !== 6) {
      throw new Error(`Expected 499,999 data rows × 6 columns; received ${imported.rowCount} × ${imported.columnCount}.`)
    }
    const exported = await engine.exportXlsx({ revision: 2, operations: [] })
    if (!exported.ok) throw new Error(exported.message)
    largeLink.href = URL.createObjectURL(exported.blob)
    largeLink.hidden = false
    window.__xlsxStressResult = {
      status: 'pass',
      rowCount: imported.rowCount,
      columnCount: imported.columnCount,
      outputBytes: exported.byteLength,
      sheetCount: exported.sheetCount,
    }
    largeStatus.textContent = 'PASS — 500,000 rows exported in the compute Worker.'
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    window.__xlsxStressResult = { status: 'fail', message }
    largeStatus.textContent = `FAIL — ${message}`
  } finally {
    largeButton.disabled = false
  }
})
