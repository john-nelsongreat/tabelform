import { FileSpreadsheet } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import type { ExcelExtractionWarning, ExcelExtractionWarningCode } from '../core/excel/extract'
import type { ExcelWorksheet } from '../core/excel/model'
import { createProjectExcelPersistence } from '../core/projects/excel-workbook-store'
import { MAX_FILE_BYTES, WARN_FILE_BYTES } from '../core/import/limits'
import { readFileBytes } from '../core/import/read-file'
import { nextRevision } from '../compute/revisions'
import type { Column, Dataset, DatasetView } from '../core/types'
import { downloadBytes, releaseDownload } from './download'
import { useProjectStore } from './projects/project-store-context'
import { FileChooser } from './FileChooser'
import {
  useExcelSession,
  type ExcelWorksheetExtractionStatus,
} from './excel/excel-session-context'
import { useExcelEngine } from './excel/excel-engine-context'
import { PagedTable } from './PagedTable'
import { ExcelWorksheetOperationsPanel } from './excel/ExcelWorksheetOperationsPanel'
import { DataQualityCentre } from './clean/DataQualityCentre'
import { buildExcelWorksheetQualityBundle } from './excel/quality-bundle'
import {
  ALERT_CARD,
  BTN_DANGER,
  BTN_SECONDARY,
  BTN_TOGGLE,
  CARD,
  FIELD,
  PANEL_STACK,
  PROSE,
  PROSE_SMALL,
  SECTION_TITLE,
  WARNING_CARD,
} from './styles'

type UnifiedImportFile = Pick<File, 'name' | 'size' | 'arrayBuffer'>

function pendingUnifiedImportFileOf(state: unknown): UnifiedImportFile | null {
  if (typeof state !== 'object' || state === null || !('unifiedImportFile' in state)) return null
  const candidate = state.unifiedImportFile
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    !('name' in candidate) ||
    !('size' in candidate) ||
    !('arrayBuffer' in candidate)
  ) {
    return null
  }
  if (
    typeof candidate.name !== 'string' ||
    typeof candidate.size !== 'number' ||
    typeof candidate.arrayBuffer !== 'function'
  ) {
    return null
  }
  return candidate as UnifiedImportFile
}

const MiB = 1024 * 1024

const XLSX_ACCEPT = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const VISIBILITY_LABELS: Record<ExcelWorksheet['visibility'], string> = {
  visible: 'visible',
  hidden: 'hidden',
  'very-hidden': 'very hidden',
}

const EXTRACTION_STATUS_LABELS: Record<ExcelWorksheetExtractionStatus, string> = {
  extracting: 'Reading…',
  ready: 'Ready',
  failed: 'Needs attention',
}

const WARNING_TITLES: Record<ExcelExtractionWarningCode, string> = {
  'short-row-padded': 'Rows shorter than the widest row',
  'duplicate-header': 'Duplicate header names',
  'empty-header': 'Columns without a header',
  'date-values-normalized': 'Dates shown as ISO timestamps',
  'boolean-values-normalized': 'Booleans shown as TRUE or FALSE',
  'cached-formula-values': 'Formula cells show cached values',
}

/** The extraction result is already a unique display-name list; adapt it for the shared table. */
function datasetFromView(view: DatasetView): Dataset {
  const occurrences = new Map<string, number>()
  const columns: Column[] = view.columns.map((displayName, index) => {
    const name = displayName.trim()
    const occurrence = (occurrences.get(name) ?? 0) + 1
    occurrences.set(name, occurrence)
    return {
      id: `col${index + 1}`,
      name,
      occurrence,
      rawHeader: displayName,
      synthetic: false,
    }
  })
  return {
    columns,
    rows: view.rows.map((row) => [...row]),
  }
}

function groupWarnings(
  warnings: readonly ExcelExtractionWarning[],
): { code: ExcelExtractionWarningCode; items: ExcelExtractionWarning[] }[] {
  const byCode = new Map<ExcelExtractionWarningCode, ExcelExtractionWarning[]>()
  for (const warning of warnings) {
    const items = byCode.get(warning.code)
    if (items === undefined) byCode.set(warning.code, [warning])
    else items.push(warning)
  }
  return [...byCode.entries()].map(([code, items]) => ({ code, items }))
}

function worksheetSummary(worksheet: ExcelWorksheet): string {
  return `${VISIBILITY_LABELS[worksheet.visibility]} · ${worksheet.rowCount.toLocaleString(
    'en-US',
  )} rows × ${worksheet.columnCount.toLocaleString('en-US')} columns`
}

export function ExcelImportPage() {
  const {
    phase,
    fileName,
    bytes,
    sizeBytes,
    workbook,
    worksheets,
    inspectionWarnings,
    selectedWorksheets,
    activeWorksheet,
    error,
    isBusy,
    openFile,
    openValidatedFile,
    selectWorksheet,
    previewWorksheet,
    setHeaderRowIndex,
    retryWorksheet,
    retryInspection,
    restoreSelection,
    setOperationPreview,
    confirmOperation,
    cancelOperationPreview,
    undoOperation,
    redoOperation,
    resetOperations,
  } = useExcelSession()
  const excelEngine = useExcelEngine()

  const fileInput = useRef<HTMLInputElement>(null)
  const fileReadRequest = useRef(0)
  const routedUnifiedFile = useRef<UnifiedImportFile | null>(null)
  const routedUnifiedTask = useRef<Promise<void> | null>(null)
  const unifiedImportEffectLifecycle = useRef(0)
  const [fileReadError, setFileReadError] = useState<string | null>(null)
  const [pendingInspectionFile, setPendingInspectionFile] = useState<{ fileName: string; bytes: Uint8Array } | null>(null)
  const [readingFile, setReadingFile] = useState(false)
  const [qualityFocus, setQualityFocus] = useState<{ worksheetId: string | null; version: number; rowIndex: number | null; columnId: string | null }>({ worksheetId: null, version: -1, rowIndex: null, columnId: null })
  const headerRowInput = useRef<HTMLInputElement>(null)
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const queryProjectId = searchParams.get('projectId')
  const queryWorkbookId = searchParams.get('workbookId')
  const { projects, refresh: refreshProjects } = useProjectStore()
  const excelPersistence = useMemo(() => createProjectExcelPersistence(), [])
  const [targetProjectId, setTargetProjectId] = useState(queryProjectId ?? '')
  const [savingWorkbook, setSavingWorkbook] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const restoreRequest = useRef<string | null>(null)
  const pendingRestore = useRef<{
    worksheetHeaderRows: Array<{ worksheetId: string; headerRowIndex: number }>
  } | null>(null)

  const availableProjects = useMemo(
    () => projects.filter((project) => project.archivedAt === null),
    [projects],
  )

  const projectContextId = queryProjectId !== null && availableProjects.some((project) => project.id === queryProjectId)
    ? queryProjectId
    : ''
  const effectiveTargetProjectId = targetProjectId || projectContextId || availableProjects[0]?.id || ''

  useEffect(() => releaseDownload, [])

  useEffect(() => {
    const projectId = queryProjectId
    const workbookId = queryWorkbookId
    if (projectId === null || workbookId === null) return
    const requestKey = `${projectId}:${workbookId}`
    // Do not suppress a second effect setup for the same key. React StrictMode
    // deliberately cleans up and replays effects in development; suppressing the
    // replay would leave the first request inactive and the workbook unopened.
    restoreRequest.current = requestKey
    let active = true
    void excelPersistence.get(projectId, workbookId).then(async (saved) => {
      if (!active || restoreRequest.current !== requestKey) return
      if (saved === null) {
        setSaveError('The saved Excel workbook could not be found in this project.')
        return
      }
      const originalBytes = new Uint8Array(await saved.sourceFile.bytes.arrayBuffer())
      if (!active || restoreRequest.current !== requestKey) return
      pendingRestore.current = { worksheetHeaderRows: saved.workbook.worksheetHeaderRows }
      openFile(saved.sourceFile.fileName, originalBytes)
    }).catch((cause: unknown) => {
      if (active && restoreRequest.current === requestKey) setSaveError(cause instanceof Error ? cause.message : 'The saved workbook could not be reopened.')
    })
    return () => { active = false }
  }, [excelPersistence, openFile, queryProjectId, queryWorkbookId])

  useEffect(() => {
    const pending = pendingRestore.current
    if (pending === null || phase !== 'ready' || worksheets.length === 0) return
    if (pending.worksheetHeaderRows.some((item) => !worksheets.some((sheet) => sheet.id === item.worksheetId))) {
      setSaveError('The saved worksheet selection no longer matches the inspected original workbook.')
      pendingRestore.current = null
      return
    }
    restoreSelection(pending.worksheetHeaderRows)
    pendingRestore.current = null
    setSaveMessage('Saved worksheet selection and header rows restored from the project.')
  }, [phase, restoreSelection, worksheets])

  async function saveWorkbookToProject(): Promise<void> {
    if (bytes === null || workbook === null || effectiveTargetProjectId === '' || selectedWorksheets.length === 0) return
    if (selectedWorksheets.some((selection) => selection.status !== 'ready' || selection.dataset === null)) {
      setSaveError('Wait until every selected worksheet has finished extraction before saving.')
      return
    }
    setSavingWorkbook(true)
    setSaveError(null)
    setSaveMessage(null)
    try {
      const saved = await excelPersistence.save({
        projectId: effectiveTargetProjectId,
        bytes: new Blob([bytes.slice().buffer as ArrayBuffer], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        fileName,
        workbook,
        worksheets: [...worksheets],
        selectedWorksheetIds: selectedWorksheets.map((selection) => selection.worksheet.id),
        worksheetHeaderRows: selectedWorksheets.map((selection) => ({
          worksheetId: selection.worksheet.id,
          headerRowIndex: selection.headerRowIndex,
        })),
      })
      await refreshProjects()
      setSaveMessage(`Saved ${saved.datasets.length} independent worksheet dataset(s) to the selected project.`)
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : 'The workbook could not be saved to the project.')
    } finally {
      setSavingWorkbook(false)
    }
  }

  const selectedWorksheetIds = useMemo(
    () => new Set(selectedWorksheets.map((selection) => selection.worksheet.id)),
    [selectedWorksheets],
  )
  const extractingWorksheets = selectedWorksheets.filter(
    (selection) => selection.status === 'extracting',
  )
  const preview = activeWorksheet?.extraction ?? null
  const qualityBundle = useMemo(() => {
    if (activeWorksheet === null || activeWorksheet.operations.projection === null || activeWorksheet.extraction === null) {
      return null
    }
    return buildExcelWorksheetQualityBundle(
      activeWorksheet.operations.projection,
      activeWorksheet.extraction.valueSemantics,
      Math.max(1, activeWorksheet.operations.version),
    )
  }, [activeWorksheet])
  const previewDataset = useMemo(
    () => (activeWorksheet?.dataset == null ? null : datasetFromView(activeWorksheet.dataset)),
    [activeWorksheet],
  )
  const operationPreview = activeWorksheet?.operations.pendingPreview ?? null
  const operationPreviewDataset = useMemo(
    () => (operationPreview === null ? null : datasetFromView(operationPreview.candidateProjection.view)),
    [operationPreview],
  )

  const readAndOpen = useCallback(async (file: UnifiedImportFile): Promise<void> => {
    const request = ++fileReadRequest.current
    restoreRequest.current = null
    pendingRestore.current = null
    setFileReadError(null)
    setPendingInspectionFile(null)
    setSaveError(null)
    setSaveMessage(null)
    setReadingFile(true)
    try {
      const fileName = file.name
      const fileBytes = await readFileBytes(file)
      if (request !== fileReadRequest.current) return
      setPendingInspectionFile({ fileName, bytes: fileBytes })
      const revision = nextRevision()
      const inspection = await excelEngine.inspect({
        revision,
        workbookId: `excel-workbook-${revision}`,
        sourceFileId: `excel-source-${revision}`,
        fileName,
        bytes: fileBytes,
      })
      if (request !== fileReadRequest.current) return
      if (!inspection.ok) {
        setFileReadError(inspection.errors.map((error) => error.message).join(' ') || 'The selected workbook could not be validated.')
        return
      }
      openValidatedFile(fileName, fileBytes, revision, inspection)
      setPendingInspectionFile(null)
    } catch (cause) {
      if (request !== fileReadRequest.current) return
      setFileReadError(
        cause instanceof Error ? cause.message : 'The selected workbook could not be read.',
      )
    } finally {
      if (request === fileReadRequest.current) setReadingFile(false)
    }
  }, [excelEngine.inspect, openValidatedFile])

  const retryPendingInspection = useCallback(async (): Promise<void> => {
    if (pendingInspectionFile === null) return
    const request = ++fileReadRequest.current
    setFileReadError(null)
    setReadingFile(true)
    try {
      const revision = nextRevision()
      const inspection = await excelEngine.inspect({
        revision,
        workbookId: `excel-workbook-${revision}`,
        sourceFileId: `excel-source-${revision}`,
        fileName: pendingInspectionFile.fileName,
        bytes: pendingInspectionFile.bytes,
      })
      if (request !== fileReadRequest.current) return
      if (!inspection.ok) {
        setFileReadError(inspection.errors.map((error) => error.message).join(' ') || 'The selected workbook could not be validated.')
        return
      }
      openValidatedFile(pendingInspectionFile.fileName, pendingInspectionFile.bytes, revision, inspection)
      setPendingInspectionFile(null)
    } catch (cause) {
      if (request !== fileReadRequest.current) return
      setFileReadError(cause instanceof Error ? cause.message : 'The selected workbook could not be inspected.')
    } finally {
      if (request === fileReadRequest.current) setReadingFile(false)
    }
  }, [excelEngine.inspect, openValidatedFile, pendingInspectionFile])

  // Parse route state once per location. The helper returns a new wrapper object;
  // without memoization every render would look like a new pending file and restart
  // inspection, invalidating the previous request token before it can finish.
  const pendingUnifiedFile = useMemo(
    () => pendingUnifiedImportFileOf(location.state),
    [location.state],
  )

  useEffect(() => {
    const lifecycle = ++unifiedImportEffectLifecycle.current
    if (pendingUnifiedFile !== null && routedUnifiedFile.current !== pendingUnifiedFile) {
      routedUnifiedFile.current = pendingUnifiedFile
      routedUnifiedTask.current = readAndOpen(pendingUnifiedFile)
    }

    let active = true
    const task = pendingUnifiedFile !== null && routedUnifiedFile.current === pendingUnifiedFile
      ? routedUnifiedTask.current
      : null
    if (task !== null) {
      const params = new URLSearchParams(location.search)
      params.set('unified', '1')
      // Keep the File in route state until Worker inspection has consumed it.
      // StrictMode's effect replay attaches to the same task instead of inspecting twice.
      void task.finally(() => {
        if (!active) return
        if (routedUnifiedFile.current === pendingUnifiedFile) {
          routedUnifiedFile.current = null
          routedUnifiedTask.current = null
        }
        navigate(`/excel?${params.toString()}`, { replace: true, state: null })
      })
    }

    return () => {
      active = false
      // A real unmount has no matching setup; StrictMode immediately increments the
      // lifecycle and keeps the in-flight task alive for the replayed effect.
      queueMicrotask(() => {
        if (unifiedImportEffectLifecycle.current !== lifecycle) return
        if (pendingUnifiedFile !== null && routedUnifiedFile.current === pendingUnifiedFile) {
          routedUnifiedFile.current = null
          routedUnifiedTask.current = null
          fileReadRequest.current += 1
        }
      })
    }
  }, [location.key, location.search, navigate, pendingUnifiedFile, readAndOpen])

  function applyHeaderRow(): void {
    if (activeWorksheet === null) return
    const next = Number(headerRowInput.current?.value ?? '')
    if (!Number.isInteger(next) || next < 1) {
      if (headerRowInput.current !== null) {
        headerRowInput.current.value = String(activeWorksheet.headerRowIndex)
      }
      return
    }
    if (next === activeWorksheet.headerRowIndex) {
      if (activeWorksheet.status === 'failed') retryWorksheet(activeWorksheet.worksheet.id)
      return
    }
    setHeaderRowIndex(activeWorksheet.worksheet.id, next)
  }

  function downloadOriginal(): void {
    if (bytes === null) return
    downloadBytes(
      bytes,
      fileName,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
  }

  const status =
    phase === 'inspecting'
      ? `Inspecting ${fileName} in the background Worker…`
      : extractingWorksheets.length === 1
        ? `Reading ${extractingWorksheets[0]!.worksheet.name} cells in the background Worker…`
        : extractingWorksheets.length > 1
          ? `Reading cells from ${extractingWorksheets.length} selected worksheets in the background Worker…`
          : ''

  return (
    <div className={PANEL_STACK}>
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">
        Preview an Excel worksheet
      </h1>

      <section aria-labelledby="excel-about-heading" className={`flex flex-col gap-2 ${CARD}`}>
        <h2 id="excel-about-heading" className={SECTION_TITLE}>
          About Excel preview
        </h2>
        <p className={PROSE}>
          Tabelform inspects the workbook and reads one or more selected worksheets in a
          dedicated background Worker. Each selected worksheet becomes its own table and dataset;
          worksheets are never combined.
        </p>
        <p className={PROSE}>
          Only <strong>.xlsx</strong> workbooks are accepted. Legacy .xls files, macro-enabled
          .xlsm workbooks and encrypted workbooks are not supported. Files are processed locally
          in this browser and are never uploaded.
        </p>
      </section>

      {(searchParams.get('unified') !== '1' ||
        (bytes === null && pendingUnifiedFile === null)) &&
        searchParams.get('workbookId') === null && (
        <section aria-labelledby="excel-file-heading" className="flex flex-col gap-3">
          <h2 id="excel-file-heading" className={SECTION_TITLE}>
            <FileSpreadsheet aria-hidden className="h-4 w-4 shrink-0 text-brand" />
            Choose a workbook
          </h2>
          <p className={PROSE_SMALL}>
            Files are comfortable up to {WARN_FILE_BYTES / MiB} MiB, and a file is refused above{' '}
            {MAX_FILE_BYTES / MiB} MiB before anything is parsed.
          </p>
          <FileChooser
            fileName={bytes !== null ? fileName : null}
            onFile={(file) => void readAndOpen(file)}
            inputRef={fileInput}
            inputId="excel-file"
            label="Choose an XLSX workbook"
            accept={XLSX_ACCEPT}
            dropLabel="Drop an XLSX workbook here, or press Enter to choose a file"
            disabled={isBusy || readingFile}
          />
        </section>
      )}

      {fileReadError !== null && (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-sm text-danger">{fileReadError}</p>
          {pendingInspectionFile !== null && (
            <button
              type="button"
              className={BTN_SECONDARY}
              disabled={readingFile}
              onClick={() => void retryPendingInspection()}
            >
              Inspect this workbook again
            </button>
          )}
        </div>
      )}
      {saveError !== null && <p role="alert" className="text-sm text-danger">{saveError}</p>}

      <p
        role="status"
        aria-label="Excel preview progress status"
        className={isBusy || readingFile ? 'text-sm font-medium text-ink' : 'sr-only'}
      >
        {readingFile ? `Reading ${fileName}…` : status}
      </p>

      {error !== null && (
        <section role="alert" aria-labelledby="excel-error-heading" className={ALERT_CARD}>
          <h2 id="excel-error-heading" className="text-lg font-semibold text-danger">
            {error.kind === 'inspection'
              ? 'The workbook could not be inspected safely.'
              : 'The Excel background Worker failed.'}
          </h2>
          <p className="mt-1 text-sm text-danger">{error.message}</p>
          {error.details.length > 0 && (
            <ul className="mt-1 flex flex-col gap-1 text-sm text-danger">
              {error.details.map((detail, index) => (
                <li key={index}>{detail}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {bytes !== null && (
              <button
                type="button"
                onClick={() => {
                  retryInspection()
                  if (searchParams.get('unified') !== '1') fileInput.current?.focus()
                }}
                className={BTN_DANGER}
              >
                Inspect this workbook again
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (searchParams.get('unified') === '1') navigate('/clean')
                else {
                  fileInput.current?.click()
                  fileInput.current?.focus()
                }
              }}
              className={BTN_DANGER}
            >
              {searchParams.get('unified') === '1' ? 'Return to Cleaning to choose another file' : 'Choose another workbook'}
            </button>
          </div>
        </section>
      )}

      {workbook !== null && worksheets.length > 0 && (
        <section aria-labelledby="excel-settings-heading" className="flex flex-col gap-3">
          <h2 id="excel-settings-heading" className={SECTION_TITLE}>
            Worksheets and headers
          </h2>
          <p className={PROSE_SMALL}>
            Select one or more worksheets. Each selected worksheet keeps its own header row and
            independent dataset. Hidden and very-hidden worksheets can be selected explicitly.
          </p>

          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="text-sm font-medium text-ink">Worksheets for data work</legend>
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              {worksheets.map((worksheet) => {
                const checked = selectedWorksheetIds.has(worksheet.id)
                return (
                  <label
                    key={worksheet.id}
                    htmlFor={`excel-worksheet-${worksheet.index}`}
                    className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-line bg-surface p-3"
                  >
                    <input
                      id={`excel-worksheet-${worksheet.index}`}
                      type="checkbox"
                      checked={checked}
                      onChange={(event) =>
                        selectWorksheet(worksheet.id, event.target.checked)
                      }
                      disabled={phase === 'inspecting'}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    />
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-medium text-ink">
                        {worksheet.name}
                      </span>
                      <span className="block break-words text-xs text-ink-muted">
                        {worksheetSummary(worksheet)}
                      </span>
                      <span className="block text-xs font-medium text-ink-muted">
                        {checked ? 'Selected' : 'Not selected'}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          {selectedWorksheets.length === 0 ? (
            <div className={CARD}>
              <p className="text-sm text-ink">
                Select one or more worksheets to read and preview their data.
              </p>
            </div>
          ) : (
            <div className="flex min-w-0 flex-col gap-3">
              <div
                role="group"
                aria-label="Selected worksheet previews"
                className="flex min-w-0 flex-wrap gap-2"
              >
                {selectedWorksheets.map((selection) => {
                  const active = selection.worksheet.id === activeWorksheet?.worksheet.id
                  return (
                    <button
                      key={selection.worksheet.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => previewWorksheet(selection.worksheet.id)}
                      className={`${BTN_TOGGLE} min-w-0 max-w-full flex-col items-start justify-start px-3 py-2 text-left`}
                    >
                      <span className="block max-w-full break-words font-medium">
                        Preview {selection.worksheet.name}
                      </span>
                      <span className="block text-xs font-normal opacity-90">
                        {EXTRACTION_STATUS_LABELS[selection.status]} · header row{' '}
                        {selection.headerRowIndex}
                      </span>
                    </button>
                  )
                })}
              </div>

              {activeWorksheet !== null && (
                <div className={`${CARD} flex min-w-0 flex-col gap-3`}>
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-words text-base font-semibold text-ink">
                        {activeWorksheet.worksheet.name}
                      </h3>
                      <p className="text-sm text-ink-muted">
                        {WORKSHEET_VISIBILITY_TEXT[activeWorksheet.worksheet.visibility]}
                      </p>
                    </div>
                    <span className="text-sm font-medium text-ink-muted">
                      {EXTRACTION_STATUS_LABELS[activeWorksheet.status]}
                    </span>
                  </div>

                  <form
                    className="flex min-w-0 flex-col gap-1"
                    onSubmit={(event) => {
                      event.preventDefault()
                      applyHeaderRow()
                    }}
                  >
                    <label htmlFor="excel-header-row" className="text-sm font-medium text-ink">
                      Header row for {activeWorksheet.worksheet.name}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <input
                        key={`${activeWorksheet.worksheet.id}:${activeWorksheet.headerRowIndex}`}
                        id="excel-header-row"
                        ref={headerRowInput}
                        type="number"
                        min={1}
                        max={Math.max(
                          1,
                          activeWorksheet.worksheet.dimension?.endRow ??
                            activeWorksheet.worksheet.rowCount,
                        )}
                        defaultValue={String(activeWorksheet.headerRowIndex)}
                        disabled={
                          phase === 'inspecting' ||
                          activeWorksheet.status === 'extracting'
                        }
                        className={`${FIELD} w-28`}
                      />
                      <button
                        type="submit"
                        className={BTN_SECONDARY}
                        disabled={
                          isBusy || activeWorksheet.status === 'extracting'
                        }
                      >
                        Use header row
                      </button>
                    </div>
                  </form>

                  {activeWorksheet.worksheet.visibility !== 'visible' && (
                    <div className="rounded-md border border-line bg-surface p-3">
                      <p className="font-medium text-ink">
                        This worksheet is marked{' '}
                        {VISIBILITY_LABELS[activeWorksheet.worksheet.visibility]} in the
                        workbook.
                      </p>
                      <p className={`mt-1 ${PROSE_SMALL}`}>
                        Tabelform can preview it because you selected it explicitly; the workbook
                        itself is not changed.
                      </p>
                    </div>
                  )}

                  {activeWorksheet.status === 'extracting' && (
                    <p className="text-sm text-ink-muted">
                      Reading this worksheet's cells in the background Worker…
                    </p>
                  )}

                  {activeWorksheet.error !== null && (
                    <section
                      role="alert"
                      aria-labelledby="excel-worksheet-error-heading"
                      className={ALERT_CARD}
                    >
                      <h3
                        id="excel-worksheet-error-heading"
                        className="text-base font-semibold text-danger"
                      >
                        {activeWorksheet.error.message}
                      </h3>
                      {activeWorksheet.error.details.length > 0 && (
                        <ul className="mt-1 flex flex-col gap-1 text-sm text-danger">
                          {activeWorksheet.error.details.map((detail, index) => (
                            <li key={index}>{detail}</li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-3">
                        {activeWorksheet.error.kind === 'engine' ? (
                          <button
                            type="button"
                            onClick={retryInspection}
                            className={BTN_DANGER}
                          >
                            Inspect this workbook again
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => retryWorksheet(activeWorksheet.worksheet.id)}
                            className={BTN_DANGER}
                          >
                            Try this worksheet again
                          </button>
                        )}
                      </div>
                    </section>
                  )}

                  {preview !== null && (
                    <ul className={`flex flex-col gap-1 text-sm ${PROSE}`}>
                      <li>
                        {preview.projection.view.rowCount.toLocaleString('en-US')} data rows
                      </li>
                      <li>
                        {preview.projection.view.columns.length.toLocaleString('en-US')}{' '}
                        previewed columns
                      </li>
                      {preview.ignoredRowCount > 0 && (
                        <li>
                          {preview.ignoredRowCount.toLocaleString('en-US')} row(s) above the
                          header were ignored
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          <div className={CARD}>
            <ul className={`flex flex-col gap-1 text-sm ${PROSE}`}>
              <li>File: {fileName}</li>
              <li>
                Size: {sizeBytes.toLocaleString('en-US')} bytes ({(sizeBytes / MiB).toFixed(2)}{' '}
                MiB)
              </li>
              <li>Workbook worksheets: {worksheets.length.toLocaleString('en-US')}</li>
              <li>
                Selected worksheets: {selectedWorksheets.length.toLocaleString('en-US')}
              </li>
              {activeWorksheet !== null && (
                <>
                  <li>
                    Previewing: {activeWorksheet.worksheet.name} (
                    {VISIBILITY_LABELS[activeWorksheet.worksheet.visibility]})
                  </li>
                  <li>
                    Header row for {activeWorksheet.worksheet.name}:{' '}
                    {activeWorksheet.headerRowIndex}
                  </li>
                </>
              )}
            </ul>
          </div>
        </section>
      )}

      {inspectionWarnings.length > 0 && (
        <section aria-labelledby="excel-inspection-warnings" className={WARNING_CARD}>
          <h2 id="excel-inspection-warnings" className="text-base font-semibold text-warning">
            Workbook warnings
          </h2>
          <ul className={`mt-1 flex flex-col gap-1 text-sm text-warning`}>
            {inspectionWarnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </section>
      )}

      {preview !== null && (
        <section
          role="region"
          aria-labelledby="excel-semantics-heading"
          className="rounded-lg border border-line p-4"
        >
          <h2 id="excel-semantics-heading" className={SECTION_TITLE}>
            How cell values are shown
          </h2>
          <ul className={`mt-1 flex flex-col gap-1 text-sm ${PROSE}`}>
            <li>Numbers keep the source text stored in the workbook; they are not recalculated.</li>
            <li>Date-formatted cells are shown as ISO 8601 timestamps in UTC.</li>
            <li>Boolean cells are shown as TRUE or FALSE.</li>
            <li>Formula cells show the saved cached result; Tabelform does not recalculate formulas.</li>
            <li>Error cells are shown as blank, matching the approved reader.</li>
            <li>Empty cells are preserved.</li>
          </ul>
        </section>
      )}

      {preview !== null && preview.warnings.length > 0 && (
        <section aria-labelledby="excel-warnings-heading" className="flex flex-col gap-3">
          <h2 id="excel-warnings-heading" className={SECTION_TITLE}>
            Worksheet warnings
          </h2>
          {groupWarnings(preview.warnings).map((group) => {
            const headingId = `excel-warning-${group.code}`
            return (
              <article key={group.code} aria-labelledby={headingId} className={WARNING_CARD}>
                <h3 id={headingId} className="text-base font-semibold text-warning">
                  {WARNING_TITLES[group.code]}
                </h3>
                {group.items.map((warning, index) => (
                  <div key={index} className="mt-1">
                    <p className="text-sm text-warning">{warning.message}</p>
                    {warning.columnPositions !== undefined && (
                      <p className="text-sm text-warning">
                        Columns: {warning.columnPositions.join(', ')}
                      </p>
                    )}
                    {warning.rowSourceIndexes !== undefined && (
                      <p className="text-sm text-warning">
                        Worksheet rows: {warning.rowSourceIndexes.join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </article>
            )
          })}
        </section>
      )}

      {activeWorksheet !== null && activeWorksheet.operations.projection !== null && workbook !== null && (
        <ExcelWorksheetOperationsPanel
          key={activeWorksheet.worksheet.id + ':' + activeWorksheet.operations.version}
          projection={activeWorksheet.operations.projection}
          workbook={workbook}
          worksheet={activeWorksheet.worksheet}
          version={activeWorksheet.operations.version}
          history={activeWorksheet.operations.history}
          historyLength={activeWorksheet.operations.history.length}
          historyCursor={activeWorksheet.operations.historyCursor}
          pendingPreview={activeWorksheet.operations.pendingPreview}
          onPreview={(version, nextPreview) => setOperationPreview(activeWorksheet.worksheet.id, version, nextPreview)}
          onConfirm={(version) => confirmOperation(activeWorksheet.worksheet.id, version)}
          onCancelPreview={() => cancelOperationPreview(activeWorksheet.worksheet.id)}
          onUndo={() => undoOperation(activeWorksheet.worksheet.id)}
          onRedo={() => redoOperation(activeWorksheet.worksheet.id)}
          onReset={() => resetOperations(activeWorksheet.worksheet.id)}
        />
      )}

      {activeWorksheet !== null && operationPreview !== null && operationPreviewDataset !== null && (
        <section aria-labelledby="excel-candidate-heading" className="flex flex-col gap-3">
          <h2 id="excel-candidate-heading" className={SECTION_TITLE}>Unapplied candidate result</h2>
          <p className={PROSE}>This is a preview only. The worksheet shown below remains unchanged until you apply the operation.</p>
          <PagedTable
            key={activeWorksheet.worksheet.id + ':candidate:' + activeWorksheet.operations.version}
            dataset={operationPreviewDataset}
            caption={fileName + ' — candidate result for ' + activeWorksheet.worksheet.name}
            regionLabel={'Candidate rows for worksheet ' + activeWorksheet.worksheet.name}
            emptyMessage="The candidate contains no rows."
            showHidden={false}
            idPrefix="excel-candidate"
          />
        </section>
      )}

      {qualityBundle !== null && (
        <details className="rounded-lg border border-line bg-surface p-3">
          <summary className="cursor-pointer text-base font-semibold text-ink">Data Quality Centre · {activeWorksheet?.worksheet.name ?? 'Worksheet'}</summary>
          <div className="mt-3">
            <DataQualityCentre
              quality={qualityBundle.quality}
              profile={qualityBundle.profile}
              issues={qualityBundle.issues}
              recommendations={qualityBundle.recommendations}
              onNavigateToReference={(rowIndex, columnId) => setQualityFocus({ worksheetId: activeWorksheet?.worksheet.id ?? null, version: activeWorksheet?.operations.version ?? -1, rowIndex, columnId })}
            />
          </div>
        </details>
      )}

      {preview !== null && previewDataset !== null && activeWorksheet !== null && (
        <section aria-labelledby="excel-preview-heading" className="flex flex-col gap-3">
          <h2 id="excel-preview-heading" className={SECTION_TITLE}>
            Worksheet preview
          </h2>
          <PagedTable
            key={activeWorksheet.worksheet.id}
            dataset={previewDataset}
            caption={`${fileName} — ${preview.projection.worksheetName} — cells are shown as imported text, never as markup.`}
            regionLabel={`Preview rows for worksheet ${preview.projection.worksheetName}`}
            emptyMessage="The selected header row has no data rows under it."
            showHidden={false}
            focusRowIndex={qualityFocus.worksheetId === activeWorksheet.worksheet.id && qualityFocus.version === activeWorksheet.operations.version ? qualityFocus.rowIndex : null}
            focusColumnId={qualityFocus.worksheetId === activeWorksheet.worksheet.id && qualityFocus.version === activeWorksheet.operations.version ? qualityFocus.columnId : null}
            idPrefix="excel-preview"
          />
        </section>
      )}

      {workbook !== null && selectedWorksheets.length > 0 && (
        <section aria-labelledby="excel-project-save-heading" className={CARD}>
          <h2 id="excel-project-save-heading" className={SECTION_TITLE}>Save workbook to a project</h2>
          <p className={PROSE_SMALL}>
            The original XLSX is stored once. Each selected worksheet is saved as a separate dataset,
            with its own header row and a link back to the original workbook.
          </p>
          {availableProjects.length === 0 ? (
            <p className={PROSE_SMALL}>Create a project before saving this workbook.</p>
          ) : (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-ink">
                Destination project
                <select
                  value={effectiveTargetProjectId}
                  onChange={(event) => setTargetProjectId(event.target.value)}
                  disabled={savingWorkbook}
                  className={FIELD}
                >
                  {availableProjects.map((project) => (
                    <option key={project.id} value={project.id}>{project.name}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={BTN_SECONDARY}
                onClick={() => void saveWorkbookToProject()}
                disabled={savingWorkbook || isBusy || selectedWorksheets.some((selection) => selection.status !== 'ready')}
              >
                {savingWorkbook ? 'Saving workbook…' : 'Save selected worksheets'}
              </button>
            </div>
          )}
          {saveMessage !== null && <p role="status" className="mt-2 text-sm text-success">{saveMessage}</p>}
        </section>
      )}

      {bytes !== null && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={downloadOriginal} className={BTN_SECONDARY}>
            Download original workbook
          </button>
        </div>
      )}
    </div>
  )
}

const WORKSHEET_VISIBILITY_TEXT: Record<ExcelWorksheet['visibility'], string> = {
  visible: 'Visible in the workbook',
  hidden: 'Hidden in the workbook',
  'very-hidden': 'Very hidden in the workbook',
}
