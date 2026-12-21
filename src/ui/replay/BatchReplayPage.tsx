import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { strToU8, zipSync } from 'fflate'

import { createExportFile } from '../../core/export/result'
import { MAX_FILE_BYTES } from '../../core/import/limits'
import { readFileBytes } from '../../core/import/read-file'
import { cleaningOperationLog } from '../../core/projects/cleaning-version'
import type { ProjectImportSettings } from '../../core/projects/model'
import { preflightRecipeBatch, runRecipeBatch, type BatchFileSource, type BatchPreflightEntry } from '../../core/recipes/batch'
import type { Recipe } from '../../core/schemas/recipe'
import type { CompatibilityResult } from '../../core/recipes/compatibility'
import { nextRevision } from '../../compute/revisions'
import { useComputeEngine } from '../compute/compute-engine-context'
import { useOptionalProjectStore } from '../projects/project-store-context'
import { useRecipeStoreIfAvailable } from '../recipes/recipe-store-context'
import { downloadBytes } from '../download'
import { ALERT_CARD, BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD, LINK, PROSE, PROSE_SMALL, SECTION_TITLE } from '../styles'

const MAX_BATCH_FILES = 20
const MAX_BATCH_INPUT_BYTES = 250 * 1024 * 1024
const MAX_BATCH_OUTPUT_BYTES = 250 * 1024 * 1024
const OUTPUT_IMPORT_SETTINGS: ProjectImportSettings = {
  delimiter: ',',
  encoding: 'utf-8',
  headerRecordIndex: 1,
}

type BatchPhase = 'idle' | 'preflighting' | 'preflight-complete' | 'processing' | 'cancelling' | 'cancelled' | 'complete'
type FileStatus = 'queued' | 'preflighting' | 'compatible' | 'blocked' | 'import-failed' | 'processing' | 'success' | 'failed'

interface BatchFileState {
  id: string
  file: File
  status: FileStatus
  compatibility: CompatibilityResult | null
  warnings: string[]
  errors: string[]
  outputBytes?: Uint8Array
  rowCount?: number
  columnCount?: number
  outputDelimiter?: import('../../core/types').Delimiter
}

interface BatchProgressState {
  completed: number
  total: number
  fileName: string | null
}

function safeBaseName(fileName: string): string {
  const leaf = fileName.split(/[\\/]/).pop() ?? fileName
  // eslint-disable-next-line no-control-regex
  return leaf.replace(/\.csv$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'dataset'
}

function uniqueOutputName(fileName: string, used: Set<string>): string {
  const base = safeBaseName(fileName)
  let candidate = base + '-cleaned.csv'
  let suffix = 2
  while (used.has(candidate.toLocaleLowerCase('en-US'))) {
    candidate = base + '-cleaned-' + suffix + '.csv'
    suffix += 1
  }
  const suffixText = candidate.slice(base.length)
  candidate = base.slice(0, Math.max(1, 255 - suffixText.length)) + suffixText
  used.add(candidate.toLocaleLowerCase('en-US'))
  return candidate
}

function statusLabel(status: FileStatus): string {
  switch (status) {
    case 'queued': return 'Queued'
    case 'preflighting': return 'Checking compatibility'
    case 'compatible': return 'Compatible'
    case 'blocked': return 'Blocked'
    case 'import-failed': return 'Import failed'
    case 'processing': return 'Processing'
    case 'success': return 'Complete'
    case 'failed': return 'Failed'
  }
}

export function BatchReplayPage() {
  const { recipeId } = useParams<{ recipeId: string }>()
  const recipeStore = useRecipeStoreIfAvailable()
  const projectStore = useOptionalProjectStore()
  const engine = useComputeEngine()
  const recipe = recipeStore?.recipes.find(item => item.id === recipeId) ?? null
  const [batchFiles, setBatchFiles] = useState<BatchFileState[]>([])
  const [phase, setPhase] = useState<BatchPhase>('idle')
  const [progress, setProgress] = useState<BatchProgressState>({ completed: 0, total: 0, fileName: null })
  const [error, setError] = useState<string | null>(null)
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedFileIds, setSavedFileIds] = useState<string[]>([])
  const filesRef = useRef<BatchFileState[]>([])
  const runIdRef = useRef(0)
  const cancelRef = useRef(false)
  const importRevisions = useRef(new WeakMap<object, number>())

  const activeProjects = useMemo(
    () => projectStore?.projects.filter(project => project.archivedAt === null) ?? [],
    [projectStore?.projects],
  )
  const running = phase === 'preflighting' || phase === 'processing' || phase === 'cancelling'
  const queuedCount = batchFiles.filter(file => file.status === 'queued').length
  const compatibleCount = batchFiles.filter(file => file.status === 'compatible').length
  const blockedCount = batchFiles.filter(file => file.status === 'blocked').length
  const failedCount = batchFiles.filter(file => file.status === 'failed' || file.status === 'import-failed').length
  const successCount = batchFiles.filter(file => file.status === 'success' && file.outputBytes !== undefined).length
  const unsavedSuccesses = batchFiles.filter(file => file.status === 'success' && file.outputBytes !== undefined && !savedFileIds.includes(file.id))
  const preflightComplete = batchFiles.length > 0 && queuedCount === 0 && !batchFiles.some(file => file.status === 'preflighting')
  const outputBytesTotal = batchFiles.reduce((total, file) => total + (file.outputBytes?.byteLength ?? 0), 0)

  useEffect(() => () => {
    runIdRef.current += 1
    cancelRef.current = true
  }, [])

  function replaceFiles(next: BatchFileState[]) {
    filesRef.current = next
    setBatchFiles(next)
  }

  function updateFiles(updater: (current: BatchFileState[]) => BatchFileState[]) {
    const next = updater(filesRef.current)
    filesRef.current = next
    setBatchFiles(next)
  }

  function updateFile(id: string, patch: Partial<BatchFileState>) {
    updateFiles(current => current.map(file => file.id === id ? { ...file, ...patch } : file))
  }

  function selectFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (selected.length === 0) return
    if (selected.length > MAX_BATCH_FILES) {
      setError('Select no more than 20 CSV files in one batch.')
      return
    }
    if (selected.some(file => !file.name.toLocaleLowerCase('en-US').endsWith('.csv') && file.type !== 'text/csv')) {
      setError('Saved recipes currently replay CSV files only. Remove non-CSV files and try again.')
      return
    }
    if (selected.some(file => file.size > MAX_FILE_BYTES)) {
      setError('Each file must be 50 MiB or smaller.')
      return
    }
    const totalBytes = selected.reduce((total, file) => total + file.size, 0)
    if (totalBytes > MAX_BATCH_INPUT_BYTES) {
      setError('The selected files exceed the 250 MiB combined batch limit.')
      return
    }
    const next = selected.map(file => ({
      id: String(nextRevision()),
      file,
      status: 'queued' as const,
      compatibility: null,
      warnings: [],
      errors: [],
    }))
    replaceFiles(next)
    setPhase('idle')
    setProgress({ completed: 0, total: next.length, fileName: null })
    setError(null)
    setDownloadMessage(null)
    setSaveMessage(null)
    setSavedFileIds([])
  }

  async function importFile(file: BatchFileSource<File>, selectedRecipe: Recipe) {
    const revision = nextRevision()
    const bytes = await readFileBytes(file.source)
    const delimiter = selectedRecipe.importSettings.delimiter === 'auto' ? undefined : selectedRecipe.importSettings.delimiter
    const result = await engine.import({
      revision,
      bytes,
      settings: {
        encoding: selectedRecipe.importSettings.encoding,
        headerRecordIndex: selectedRecipe.importSettings.headerRecordIndex,
        ...(delimiter === undefined ? {} : { delimiter }),
      },
    })
    if (result.ok) importRevisions.current.set(result, revision)
    return result
  }

  async function runPreflight(onlyIds?: readonly string[]) {
    if (recipe === null) return null
    const candidates = filesRef.current.filter(file => onlyIds === undefined
      ? file.status === 'queued'
      : onlyIds.includes(file.id))
    if (candidates.length === 0) return null
    const runId = ++runIdRef.current
    cancelRef.current = false
    setPhase('preflighting')
    setError(null)
    setProgress({ completed: 0, total: candidates.length, fileName: null })
    const sources: BatchFileSource<File>[] = candidates.map(file => ({
      id: file.id,
      fileName: file.file.name,
      source: file.file,
    }))
    const result = await preflightRecipeBatch(recipe, sources, async (source, selectedRecipe) => {
      if (runId === runIdRef.current) updateFile(source.id, { status: 'preflighting', compatibility: null, errors: [], warnings: [] })
      return importFile(source, selectedRecipe)
    }, {
      shouldCancel: () => cancelRef.current || runId !== runIdRef.current,
      onProgress: value => {
        if (runId !== runIdRef.current) return
        setProgress({ completed: value.completed, total: value.total, fileName: value.fileName })
      },
    })
    if (runId !== runIdRef.current) return null
    const byId = new Map(result.entries.map(entry => [entry.id, entry]))
    updateFiles(current => current.map(file => {
      const entry = byId.get(file.id)
      if (entry === undefined) return file
      const next: BatchFileState = {
        ...file,
        status: entry.status,
        compatibility: entry.compatibility,
        warnings: entry.warnings,
        errors: entry.errors,
      }
      delete next.outputBytes
      delete next.rowCount
      delete next.columnCount
      delete next.outputDelimiter
      return next
    }))
    setPhase(result.cancelled ? 'cancelled' : 'preflight-complete')
    return result
  }

  async function runCompatible(onlyIds?: readonly string[]) {
    if (recipe === null) return null
    const candidates = filesRef.current.filter(file => file.status === 'compatible'
      && (onlyIds === undefined || onlyIds.includes(file.id)))
    if (candidates.length === 0) return null
    const runId = ++runIdRef.current
    cancelRef.current = false
    setPhase('processing')
    setError(null)
    setProgress({ completed: 0, total: candidates.length, fileName: null })
    const preflightEntries: BatchPreflightEntry<File>[] = candidates.map(file => ({
      id: file.id,
      fileName: file.file.name,
      source: file.file,
      status: 'compatible',
      compatibility: file.compatibility,
      warnings: file.warnings,
      errors: file.errors,
    }))
    let projectedOutputBytes = filesRef.current.reduce((total, file) => total + (file.outputBytes?.byteLength ?? 0), 0)
    const result = await runRecipeBatch(
      recipe,
      preflightEntries,
      async (source, selectedRecipe) => {
        if (runId === runIdRef.current) updateFile(source.id, { status: 'processing', errors: [] })
        return importFile(source, selectedRecipe)
      },
      async (_source, selectedRecipe, imported) => {
        const revision = importRevisions.current.get(imported)
        if (revision === undefined) throw new Error('The Worker import context expired. Retry this file.')
        return engine.apply({ revision, dataset: imported.dataset, operations: selectedRecipe.operations })
      },
      (_source, _selectedRecipe, _imported, applied) => {
        const exported = createExportFile(applied.dataset, applied.rowSources, {
          bom: true,
          newline: 'crlf',
          mitigateFormulaLike: true,
          delimiter: _imported.settingsUsed.delimiter,
          maxBytes: Math.max(0, MAX_BATCH_OUTPUT_BYTES - projectedOutputBytes - 3),
        })
        if (projectedOutputBytes + exported.bytes.byteLength > MAX_BATCH_OUTPUT_BYTES) {
          throw new Error('The successful batch output would exceed the 250 MiB output limit. Earlier successful files are preserved.')
        }
        projectedOutputBytes += exported.bytes.byteLength
        return {
          bytes: exported.bytes,
          rowCount: applied.dataset.rows.length,
          columnCount: applied.dataset.columns.length,
          warnings: [],
        }
      },
      {
        shouldCancel: () => cancelRef.current || runId !== runIdRef.current,
        onProgress: value => {
          if (runId !== runIdRef.current) return
          setProgress({ completed: value.completed, total: value.total, fileName: value.fileName })
        },
      },
    )
    if (runId !== runIdRef.current) return null
    const byId = new Map(result.entries.map(entry => [entry.id, entry]))
    updateFiles(current => current.map(file => {
      const entry = byId.get(file.id)
      if (entry === undefined) return file
      const next: BatchFileState = {
        ...file,
        status: entry.status,
        compatibility: entry.compatibility,
        warnings: entry.warnings,
        errors: entry.errors,
      }
      if (entry.outputBytes === undefined) delete next.outputBytes
      else next.outputBytes = entry.outputBytes
      if (entry.rowCount === undefined) delete next.rowCount
      else next.rowCount = entry.rowCount
      if (entry.columnCount === undefined) delete next.columnCount
      else next.columnCount = entry.columnCount
      if (entry.outputDelimiter === undefined) delete next.outputDelimiter
      else next.outputDelimiter = entry.outputDelimiter
      return next
    }))
    setPhase(result.cancelled ? 'cancelled' : 'complete')
    return result
  }

  async function retryFailed() {
    const ids = filesRef.current
      .filter(file => file.status === 'failed' || file.status === 'import-failed')
      .map(file => file.id)
    if (ids.length === 0) return
    const preflight = await runPreflight(ids)
    if (preflight === null || preflight.cancelled) return
    await runCompatible(ids)
  }

  function cancelBatch() {
    cancelRef.current = true
    setPhase('cancelling')
  }

  function downloadBatchZip() {
    const successful = filesRef.current.filter(file => file.status === 'success' && file.outputBytes !== undefined)
    if (successful.length === 0 || recipe === null) return
    const used = new Set<string>()
    const zipEntries: Record<string, Uint8Array> = {}
    const manifest = {
      recipe: { id: recipe.id, name: recipe.name },
      createdAt: new Date().toISOString(),
      files: filesRef.current.map(file => {
        const outputName = file.status === 'success' && file.outputBytes !== undefined
          ? uniqueOutputName(file.file.name, used)
          : null
        if (outputName !== null && file.outputBytes !== undefined) zipEntries[outputName] = file.outputBytes
        return {
          fileName: file.file.name,
          status: file.status,
          outputName,
          rowCount: file.rowCount ?? null,
          columnCount: file.columnCount ?? null,
          warnings: file.warnings,
          errors: file.errors,
        }
      }),
    }
    zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))
    const archive = zipSync(zipEntries, { level: 6 })
    downloadBytes(archive, safeBaseName(recipe.name) + '-batch-results.zip', 'application/zip')
    setDownloadMessage('Downloaded ' + successful.length + ' successful output file(s) and the per-file manifest.')
  }

  async function saveSuccessfulToProject() {
    if (recipe === null || projectStore === null || projectStore.repository === null || selectedProjectId === '') return
    const unsaved = filesRef.current.filter(file => file.status === 'success'
      && file.outputBytes !== undefined && !savedFileIds.includes(file.id))
    if (unsaved.length === 0) return
    setSaving(true)
    setSaveMessage(null)
    try {
      const operationLog = cleaningOperationLog(recipe.operations)
      const usedNames = new Set<string>()
      const items = unsaved.map(file => ({
        name: uniqueOutputName(file.file.name, usedNames),
        payload: new Blob([file.outputBytes!.buffer.slice(file.outputBytes!.byteOffset, file.outputBytes!.byteOffset + file.outputBytes!.byteLength) as ArrayBuffer], { type: 'text/csv;charset=utf-8' }),
        importSettings: { ...OUTPUT_IMPORT_SETTINGS, delimiter: file.outputDelimiter ?? ',' },
        rowCount: file.rowCount ?? 0,
        columnCount: file.columnCount ?? 0,
        operationLog,
      }))
      await projectStore.repository.addBatchProcessedDatasets({ projectId: selectedProjectId, items })
      setSavedFileIds(current => [...current, ...unsaved.map(file => file.id)])
      setSaveMessage('Saved all ' + unsaved.length + ' successful output snapshot(s) to the selected project in one transaction. Failed files were not included.')
      await projectStore.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The batch outputs could not be saved. No partial project update was committed.')
    } finally {
      setSaving(false)
    }
  }

  if (recipeStore === null) {
    return <section className={CARD}><h1 className={SECTION_TITLE}>Batch recipe processing</h1><p className={PROSE}>Recipe storage is unavailable in this workspace.</p><Link to="/recipes" className={LINK}>Back to recipes</Link></section>
  }
  if (recipe === null) {
    return <section className={CARD}><h1 className={SECTION_TITLE}>Batch recipe processing</h1><p className={PROSE}>The selected saved recipe could not be found in this browser.</p><Link to="/recipes" className={LINK}>Back to recipes</Link></section>
  }

  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">Batch replay: {recipe.name}</h1>
        <p className={PROSE}>Preflight every selected CSV against this saved recipe first. Only compatible files run; each file succeeds or fails independently.</p>
        <p className={PROSE_SMALL}>CSV recipes only. Excel worksheet operations remain separate. Up to 20 files, 50 MiB per file and 250 MiB combined input. Files are processed sequentially through the Worker to bound memory.</p>
        <Link to="/recipes" className={LINK}>Back to saved recipes</Link>
      </div>
      {recipeStore.listError !== null && <p role="alert" className={ALERT_CARD}>{recipeStore.listError}</p>}
      <div className={CARD}>
        <h2 className={SECTION_TITLE}>1. Select files</h2>
        <label className={FIELD}>
          <span>CSV files to process</span>
          <input type="file" accept=".csv,text/csv" multiple disabled={running} onChange={selectFiles} />
        </label>
        <p className={PROSE_SMALL}>The recipe's saved encoding, delimiter and header-row settings are used for every file. No source file or project dataset is modified.</p>
        {batchFiles.length > 0 && <p className={PROSE_SMALL}>{batchFiles.length} file(s) selected · {(batchFiles.reduce((total, file) => total + file.file.size, 0) / (1024 * 1024)).toFixed(1)} MiB total</p>}
      </div>
      {batchFiles.length > 0 && (
        <div className={CARD}>
          <h2 className={SECTION_TITLE}>2. Preflight compatibility</h2>
          <p className={PROSE}>Every file is imported and checked against the recipe's referenced columns and operation requirements before any transformation starts.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN_PRIMARY} onClick={() => void runPreflight()} disabled={running || queuedCount === 0}>
              {phase === 'cancelled' && queuedCount > 0 ? 'Resume preflight' : 'Preflight remaining files'}
            </button>
            {(phase === 'preflighting' || (phase === 'cancelling' && !preflightComplete)) && <button type="button" className={BTN_SECONDARY} onClick={cancelBatch}>Cancel after current file</button>}
          </div>
          {phase === 'preflighting' || phase === 'cancelling' ? (
            <div aria-live="polite" className="flex flex-col gap-2">
              <p role="status" className={PROSE_SMALL}>Preflight {progress.completed} of {progress.total}{progress.fileName === null ? '' : ' · ' + progress.fileName}</p>
              <progress value={progress.completed} max={Math.max(1, progress.total)} className="w-full" />
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-4">
            <p><strong>{batchFiles.length}</strong><span className={PROSE_SMALL}> Selected</span></p>
            <p><strong>{compatibleCount}</strong><span className={PROSE_SMALL}> Compatible</span></p>
            <p><strong>{blockedCount}</strong><span className={PROSE_SMALL}> Blocked</span></p>
            <p><strong>{failedCount}</strong><span className={PROSE_SMALL}> Failed</span></p>
          </div>
        </div>
      )}
      {preflightComplete && compatibleCount > 0 && (
        <div className={CARD}>
          <h2 className={SECTION_TITLE}>3. Run compatible files</h2>
          <p className={PROSE}>Compatibility preflight is complete. Only compatible files will be transformed. A failure in one file does not discard other successful results.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN_PRIMARY} onClick={() => void runCompatible()} disabled={running}>{phase === 'cancelled' ? 'Resume compatible files' : 'Run compatible files'}</button>
            {(phase === 'processing' || (phase === 'cancelling' && preflightComplete)) && <button type="button" className={BTN_SECONDARY} onClick={cancelBatch}>Cancel after current file</button>}
          </div>
          {phase === 'processing' || phase === 'cancelling' ? (
            <div aria-live="polite" className="flex flex-col gap-2">
              <p role="status" className={PROSE_SMALL}>Processing {progress.completed} of {progress.total}{progress.fileName === null ? '' : ' · ' + progress.fileName}</p>
              <progress value={progress.completed} max={Math.max(1, progress.total)} className="w-full" />
            </div>
          ) : null}
        </div>
      )}
      {batchFiles.length > 0 && (
        <div className={CARD}>
          <h2 className={SECTION_TITLE}>4. Per-file results</h2>
          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-sm">
              <thead><tr>
                <th scope="col" className="border-b border-line px-3 py-2 text-left">File</th>
                <th scope="col" className="border-b border-line px-3 py-2 text-left">Status</th>
                <th scope="col" className="border-b border-line px-3 py-2 text-right">Rows</th>
                <th scope="col" className="border-b border-line px-3 py-2 text-right">Columns</th>
                <th scope="col" className="border-b border-line px-3 py-2 text-left">Details</th>
              </tr></thead>
              <tbody>{batchFiles.map(file => (
                <tr key={file.id}>
                  <td className="border-b border-line px-3 py-2">{file.file.name}</td>
                  <td className="border-b border-line px-3 py-2">{statusLabel(file.status)}</td>
                  <td className="border-b border-line px-3 py-2 text-right">{file.rowCount?.toLocaleString('en-US') ?? '—'}</td>
                  <td className="border-b border-line px-3 py-2 text-right">{file.columnCount?.toLocaleString('en-US') ?? '—'}</td>
                  <td className="border-b border-line px-3 py-2">
                    {[...file.errors, ...file.warnings].join(' ') || '—'}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {failedCount > 0 && <button type="button" className={BTN_SECONDARY} onClick={() => void retryFailed()} disabled={running}>Retry failed files</button>}
          {successCount > 0 && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={BTN_PRIMARY} onClick={downloadBatchZip}>Download successful outputs and manifest (ZIP)</button>
              <span className={PROSE_SMALL}>{successCount} successful output(s) · {(outputBytesTotal / (1024 * 1024)).toFixed(1)} MiB</span>
            </div>
          )}
          {downloadMessage !== null && <p role="status" className={PROSE_SMALL}>{downloadMessage}</p>}
        </div>
      )}
      {successCount > 0 && (
        <div className={CARD}>
          <h2 className={SECTION_TITLE}>5. Optional project save</h2>
          <p className={PROSE}>Save successful outputs as new immutable CSV dataset snapshots. All selected successful outputs are committed in one IndexedDB transaction; failed files are excluded and original project datasets are never overwritten.</p>
          {projectStore?.repository === null || projectStore === null ? (
            <p className={PROSE_SMALL}>Project storage is unavailable in this browser session.</p>
          ) : activeProjects.length === 0 ? (
            <p className={PROSE_SMALL}>Create a project first in <Link to="/projects" className={LINK}>Projects</Link> to save batch outputs.</p>
          ) : (
            <div className="flex flex-col gap-3">
              <label className={FIELD}>
                <span>Destination project</span>
                <select value={selectedProjectId} onChange={event => setSelectedProjectId(event.currentTarget.value)}>
                  <option value="">Choose a project</option>
                  {activeProjects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </label>
              <button type="button" className={BTN_PRIMARY} onClick={() => void saveSuccessfulToProject()} disabled={saving || selectedProjectId === '' || unsavedSuccesses.length === 0}>
                {saving ? 'Saving batch snapshots…' : 'Save ' + unsavedSuccesses.length + ' successful output(s) to project'}
              </button>
              {savedFileIds.length > 0 && <p className={PROSE_SMALL}>{savedFileIds.length} output(s) already saved; new retries can be saved separately.</p>}
            </div>
          )}
          {saveMessage !== null && <p role="status" className={PROSE_SMALL}>{saveMessage}</p>}
        </div>
      )}
      {error !== null && <p role="alert" className={ALERT_CARD}>{error}</p>}
    </section>
  )
}
