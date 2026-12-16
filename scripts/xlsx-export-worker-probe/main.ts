import { readSheet } from 'read-excel-file/universal-single-thread'

import { WorkerEngine } from '../../src/compute/WorkerEngine'

declare global {
  interface Window {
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
      dataset: imported.dataset,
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
