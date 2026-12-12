declare global {
  interface Window {
    __xlsxWorkerCount: number
  }
}

const NativeWorker = window.Worker
window.__xlsxWorkerCount = 0
window.Worker = class extends NativeWorker {
  constructor(scriptURL: string | URL, options?: WorkerOptions) {
    super(scriptURL, options)
    window.__xlsxWorkerCount += 1
  }
}

async function main() {
  const { default: readExcelFile } = await import('read-excel-file/browser')
  const response = await fetch(`${import.meta.env.BASE_URL}feature-rich.xlsx`)
  if (!response.ok) throw new Error(`fixture request failed: ${response.status}`)
  const file = await response.blob()
  const sheets = await readExcelFile(file, { trim: false, worker: true })
  const result = {
    workerCount: window.__xlsxWorkerCount,
    sheets: sheets.map(({ sheet, data }) => ({
      name: sheet,
      rowCount: data.length,
      firstId: data[1]?.[0] ?? null,
      cachedFormulaValue: data[1]?.[2] ?? null,
    })),
  }
  document.body.dataset.result = JSON.stringify(result)
  document.body.dataset.ready = 'true'
  document.querySelector('#app')!.textContent = 'XLSX worker probe passed'
}

main().catch((error: unknown) => {
  document.body.dataset.error = error instanceof Error ? error.message : String(error)
  document.querySelector('#app')!.textContent = 'XLSX worker probe failed'
})
