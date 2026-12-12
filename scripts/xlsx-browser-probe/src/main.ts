async function main() {
  const response = await fetch(`${import.meta.env.BASE_URL}feature-rich.xlsx`)
  if (!response.ok) throw new Error(`fixture request failed: ${response.status}`)
  const blob = await response.blob()
  const file = new File([blob], 'feature-rich.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const worker = new Worker(new URL('./xlsx-reader.worker.ts', import.meta.url), { type: 'module' })
  const result = await new Promise((resolve, reject) => {
    worker.onmessage = (event) => {
      worker.terminate()
      if (event.data.error) reject(new Error(event.data.error))
      else resolve(event.data)
    }
    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(event.message || 'XLSX reader worker failed'))
    }
    worker.postMessage(file)
  })
  document.body.dataset.result = JSON.stringify(result)
  document.body.dataset.ready = 'true'
  document.querySelector('#app')!.textContent = 'XLSX worker probe passed'
}

main().catch((error: unknown) => {
  document.body.dataset.error = error instanceof Error ? error.message : String(error)
  document.querySelector('#app')!.textContent = 'XLSX worker probe failed'
})
