import readExcelFile from 'read-excel-file/web-worker'

self.addEventListener('message', async (event: MessageEvent<File>) => {
  try {
    const sheets = await readExcelFile(event.data, { trim: false, worker: false })
    self.postMessage({
      sheets: sheets.map(({ sheet, data }) => ({
        name: sheet,
        rowCount: data.length,
        firstId: data[1]?.[0] ?? null,
        cachedFormulaValue: data[1]?.[2] ?? null,
      })),
    })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
})
