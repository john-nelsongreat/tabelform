/* global self */
// Default-disabled B6.6 Worker adapter. The caller supplies the generated
// wasm-bindgen module URL; this file is not imported by the production UI.
let wasm = null
let initialization = null
let queue = Promise.resolve()

function errorDetails(error) {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String(error.message)
      : String(error)
  const match = /^([a-z0-9-]+):/i.exec(message)
  return { code: match?.[1] ?? 'writer-failed', message }
}

function postFailure(id, error) {
  const details = errorDetails(error)
  self.postMessage({
    type: 'editResult',
    id,
    ok: false,
    code: details.code,
    message: details.message
  })
}

async function initialize(wasmModuleUrl) {
  if (wasm) return
  if (initialization) return initialization
  initialization = (async () => {
    const moduleUrl = new URL(wasmModuleUrl, self.location.origin)
    if (
      moduleUrl.origin !== self.location.origin ||
      !moduleUrl.pathname.endsWith('/pkg/preservation_writer.js')
    ) {
      throw new Error('writer-module-url-invalid: WASM module must be same-origin under /pkg')
    }
    const module = await import(/* @vite-ignore */ moduleUrl.href)
    await module.default()
    if (
      typeof module.preserveEditCells !== 'function' ||
      typeof module.validateWorkbook !== 'function'
    ) {
      throw new Error('writer-module-invalid: required WASM exports are missing')
    }
    wasm = module
  })()
  return initialization
}

async function applyEdits(message) {
  try {
    if (!wasm) throw new Error('writer-not-initialized: WASM writer is not ready')
    const source = new Uint8Array(message.bytes)
    const edits = Array.isArray(message.edits) ? message.edits : []
    if (edits.length === 0) throw new Error('invalid-argument: at least one cell edit is required')

    const output = wasm.preserveEditCells(
      source,
      edits.map((edit) => edit.sheet),
      edits.map((edit) => edit.cell),
      edits.map((edit) => edit.valueType),
      edits.map((edit) => edit.value)
    )
    const reopened = wasm.validateWorkbook(output)
    const summary = JSON.parse(reopened)
    if (
      !summary ||
      typeof summary !== 'object' ||
      Array.isArray(summary) ||
      summary.ok !== true
    ) {
      throw new Error('reopen-validation: writer output did not pass independent reopen validation')
    }

    // Copy to an exact, independently transferable buffer. No partial bytes are
    // posted until the writer has completed and the output has reopened.
    const staged = output.slice()
    self.postMessage(
      {
        type: 'editResult',
        id: message.id,
        ok: true,
        bytes: staged.buffer,
        sourceBytes: source.byteLength,
        outputBytes: staged.byteLength,
        editCount: edits.length,
        reopened: summary
      },
      [staged.buffer]
    )
  } catch (error) {
    postFailure(message.id, error)
  }
}

self.addEventListener('message', (event) => {
  const message = event.data
  if (!message || typeof message !== 'object') return

  if (message.type === 'init') {
    initialize(message.wasmModuleUrl)
      .then(() => self.postMessage({ type: 'ready', ok: true }))
      .catch((error) => {
        const details = errorDetails(error)
        self.postMessage({ type: 'ready', ok: false, message: details.message })
      })
    return
  }

  if (message.type === 'editCells') {
    queue = queue.then(() => applyEdits(message))
  }
})
