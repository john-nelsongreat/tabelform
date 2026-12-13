import { FileSpreadsheet } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ExcelExtractionWarning, ExcelExtractionWarningCode } from '../core/excel/extract'
import type { ExcelWorksheet } from '../core/excel/model'
import { MAX_FILE_BYTES, WARN_FILE_BYTES } from '../core/import/limits'
import { readFileBytes } from '../core/import/read-file'
import type { Column, Dataset, DatasetView } from '../core/types'
import { downloadBytes, releaseDownload } from './download'
import { FileChooser } from './FileChooser'
import { useExcelSession } from './excel/excel-session-context'
import { PagedTable } from './PagedTable'
import {
  ALERT_CARD,
  BTN_DANGER,
  BTN_SECONDARY,
  CARD,
  FIELD,
  PANEL_STACK,
  PROSE,
  PROSE_SMALL,
  SECTION_TITLE,
  WARNING_CARD,
} from './styles'

const MiB = 1024 * 1024

const XLSX_ACCEPT = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const VISIBILITY_LABELS: Record<ExcelWorksheet['visibility'], string> = {
  visible: 'visible',
  hidden: 'hidden',
  'very-hidden': 'very hidden',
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

function worksheetLabel(worksheet: ExcelWorksheet): string {
  return `${worksheet.name} — ${VISIBILITY_LABELS[worksheet.visibility]} (${worksheet.rowCount.toLocaleString('en-US')} rows × ${worksheet.columnCount.toLocaleString('en-US')} columns)`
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
    selectedWorksheetId,
    headerRowIndex,
    extraction,
    error,
    isBusy,
    openFile,
    selectWorksheet,
    setHeaderRowIndex,
    retryInspection,
  } = useExcelSession()

  const fileInput = useRef<HTMLInputElement>(null)
  const fileReadRequest = useRef(0)
  const [fileReadError, setFileReadError] = useState<string | null>(null)
  const [readingFile, setReadingFile] = useState(false)
  const headerRowInput = useRef<HTMLInputElement>(null)

  useEffect(() => releaseDownload, [])

  const selectedWorksheet =
    worksheets.find((worksheet) => worksheet.id === selectedWorksheetId) ?? null
  const preview = extraction !== null && extraction.ok ? extraction : null

  const previewDataset = useMemo(
    () => (preview === null ? null : datasetFromView(preview.projection.view)),
    [preview],
  )

  async function readAndOpen(file: File): Promise<void> {
    const request = ++fileReadRequest.current
    setFileReadError(null)
    setReadingFile(true)
    try {
      const fileBytes = await readFileBytes(file)
      if (request !== fileReadRequest.current) return
      openFile(file.name, fileBytes)
    } catch (cause) {
      if (request !== fileReadRequest.current) return
      setFileReadError(
        cause instanceof Error ? cause.message : 'The selected workbook could not be read.',
      )
    } finally {
      if (request === fileReadRequest.current) setReadingFile(false)
    }
  }

  function applyHeaderRow(): void {
    const next = Number(headerRowInput.current?.value ?? '')
    if (!Number.isInteger(next) || next < 1) {
      if (headerRowInput.current !== null) {
        headerRowInput.current.value = String(headerRowIndex)
      }
      return
    }
    if (next === headerRowIndex) return
    setHeaderRowIndex(next)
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
      : phase === 'extracting'
        ? `Reading ${selectedWorksheet?.name ?? 'the selected worksheet'} cells in the background Worker…`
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
          Tabelform inspects the workbook and reads one selected worksheet in a dedicated
          background Worker, then shows that worksheet as a table.
        </p>
        <p className={PROSE}>
          Only <strong>.xlsx</strong> workbooks are accepted. Legacy .xls files, macro-enabled
          .xlsm workbooks and encrypted workbooks are not supported. Files are processed locally
          in this browser and are never uploaded.
        </p>
      </section>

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
        {fileReadError !== null && (
          <p role="alert" className="text-sm text-danger">
            {fileReadError}
          </p>
        )}
      </section>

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
              : error.kind === 'extraction'
                ? 'The selected worksheet could not be previewed.'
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
                  fileInput.current?.focus()
                }}
                className={BTN_DANGER}
              >
                Inspect this workbook again
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                fileInput.current?.click()
                fileInput.current?.focus()
              }}
              className={BTN_DANGER}
            >
              Choose another workbook
            </button>
          </div>
        </section>
      )}

      {workbook !== null && worksheets.length > 0 && selectedWorksheet !== null && (
        <section aria-labelledby="excel-settings-heading" className="flex flex-col gap-3">
          <h2 id="excel-settings-heading" className={SECTION_TITLE}>
            Worksheet and header
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="excel-worksheet" className="text-sm font-medium text-ink">
                Worksheet
              </label>
              <select
                id="excel-worksheet"
                value={selectedWorksheetId ?? ''}
                onChange={(event) => selectWorksheet(event.target.value)}
                disabled={phase === 'inspecting'}
                className={`${FIELD} w-full`}
              >
                {worksheets.map((worksheet) => (
                  <option key={worksheet.id} value={worksheet.id}>
                    {worksheetLabel(worksheet)}
                  </option>
                ))}
              </select>
            </div>
            <form
              className="flex min-w-0 flex-col gap-1"
              onSubmit={(event) => {
                event.preventDefault()
                applyHeaderRow()
              }}
            >
              <label htmlFor="excel-header-row" className="text-sm font-medium text-ink">
                Header row
              </label>
              <div className="flex gap-2">
                <input
                  key={`${selectedWorksheetId ?? ''}:${headerRowIndex}`}
                  id="excel-header-row"
                  ref={headerRowInput}
                  type="number"
                  min={1}
                  max={Math.max(1, selectedWorksheet.dimension?.endRow ?? selectedWorksheet.rowCount)}
                  defaultValue={String(headerRowIndex)}
                  disabled={phase === 'inspecting'}
                  className={`${FIELD} w-28`}
                />
                <button type="submit" className={BTN_SECONDARY} disabled={isBusy}>
                  Use header row
                </button>
              </div>
            </form>
          </div>

          {selectedWorksheet.visibility !== 'visible' && (
            <div className={CARD}>
              <p className="font-medium text-ink">
                This worksheet is marked {VISIBILITY_LABELS[selectedWorksheet.visibility]} in the
                workbook.
              </p>
              <p className={`mt-1 ${PROSE_SMALL}`}>
                Tabelform can preview it because you selected it explicitly; the workbook itself is
                not changed.
              </p>
            </div>
          )}

          <div className={CARD}>
            <ul className={`flex flex-col gap-1 text-sm ${PROSE}`}>
              <li>File: {fileName}</li>
              <li>
                Size: {sizeBytes.toLocaleString('en-US')} bytes ({(sizeBytes / MiB).toFixed(2)} MiB)
              </li>
              <li>Workbook worksheets: {worksheets.length.toLocaleString('en-US')}</li>
              <li>
                Selected worksheet: {selectedWorksheet.name} (
                {VISIBILITY_LABELS[selectedWorksheet.visibility]})
              </li>
              <li>Header row: {headerRowIndex}</li>
              {preview !== null && (
                <>
                  <li>{preview.projection.view.rowCount.toLocaleString('en-US')} data rows</li>
                  <li>
                    {preview.projection.view.columns.length.toLocaleString('en-US')} previewed
                    columns
                  </li>
                  {preview.ignoredRowCount > 0 && (
                    <li>
                      {preview.ignoredRowCount.toLocaleString('en-US')} row(s) above the header were
                      ignored
                    </li>
                  )}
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

      {preview !== null && previewDataset !== null && (
        <section aria-labelledby="excel-preview-heading" className="flex flex-col gap-3">
          <h2 id="excel-preview-heading" className={SECTION_TITLE}>
            Worksheet preview
          </h2>
          <PagedTable
            dataset={previewDataset}
            caption={`${fileName} — ${preview.projection.worksheetName} — cells are shown as imported text, never as markup.`}
            regionLabel="Worksheet preview rows"
            emptyMessage="The selected header row has no data rows under it."
            showHidden={false}
          />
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
