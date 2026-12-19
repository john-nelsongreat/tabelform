import { ArrowRight, FileUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

import { MAX_FILE_BYTES, MAX_RECORD_COUNT, WARN_FILE_BYTES, WARN_RECORD_COUNT } from '../core/import/limits'
import { readFileBytes } from '../core/import/read-file'
import type { Delimiter, Encoding, ImportWarning, ImportWarningCode } from '../core/types'
import { downloadBytes, releaseDownload } from './download'
import { FileChooser } from './FileChooser'
import { useImportSession } from './import-session-context'
import { useOptionalProjectStore } from './projects/project-store-context'
import { PreviewTable } from './PreviewTable'
import { SampleDataBlock } from './sample-data'
import {
  ALERT_CARD,
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD,
  FIELD,
  PANEL_STACK,
  PROSE,
  PROSE_SMALL,
  SECTION_TITLE,
  WARNING_CARD,
} from './styles'

/** BEHAVIOR section 10: the header row picker offers the first 20 records. */
const HEADER_ROW_CHOICES = 20
/** How many record indexes a warning panel lists before it says "and N more". */
const RECORD_LIST_LENGTH = 10

const MiB = 1024 * 1024

const DELIMITER_OPTIONS: readonly { value: Delimiter; label: string }[] = [
  { value: ',', label: 'Comma' },
  { value: ';', label: 'Semicolon' },
  { value: '\t', label: 'Tab' },
  { value: '|', label: 'Pipe' },
]

const DELIMITER_WORDS: Record<Delimiter, string> = {
  ',': 'comma',
  ';': 'semicolon',
  '\t': 'tab',
  '|': 'pipe',
}

const DELIMITER_SOURCES: Record<'detected' | 'override' | 'fallback', string> = {
  detected: 'detected by Tabelform',
  override: 'set by you',
  fallback: 'not detected, so the default was used',
}

// WHATWG's iso-8859-1 label decodes as windows-1252 in every browser, so the third option
// says what it does instead of pretending to be a different character set.
const ENCODING_CHOICES: readonly Encoding[] = ['utf-8', 'windows-1252', 'iso-8859-1']

const ENCODING_LABELS: Record<Encoding, string> = {
  'utf-8': 'UTF-8',
  'windows-1252': 'Windows-1252',
  'iso-8859-1': 'ISO-8859-1 (decodes as Windows-1252)',
}

const ENCODING_NAMES: Record<Encoding, string> = {
  'utf-8': 'UTF-8',
  'windows-1252': 'Windows-1252',
  'iso-8859-1': 'ISO-8859-1',
}

const WARNING_TITLES: Record<ImportWarningCode, string> = {
  'short-row-padded': 'Rows shorter than the header',
  'extra-columns-added': 'Columns added for extra cells',
  'duplicate-header': 'Duplicate header names',
  'empty-header': 'Columns without a header',
  'decode-replacement-characters': 'Text that could not be decoded',
  'delimiter-undetectable': 'Delimiter not detected',
  'large-file': 'Large file size',
  'many-rows': 'Many records',
}

interface WarningGroup {
  code: ImportWarningCode
  items: ImportWarning[]
}

/** One panel per warning code, in the order the codes first appear. */
function groupWarnings(warnings: readonly ImportWarning[]): WarningGroup[] {
  const byCode = new Map<ImportWarningCode, ImportWarning[]>()
  for (const warning of warnings) {
    const items = byCode.get(warning.code)
    if (items === undefined) byCode.set(warning.code, [warning])
    else items.push(warning)
  }
  return [...byCode.entries()].map(([code, items]) => ({ code, items }))
}

function plural(count: number, word: string): string {
  return `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`
}

function WarningRecords({ warning }: { warning: ImportWarning }) {
  const indexes = warning.recordIndexes ?? []
  if (indexes.length === 0) return null
  const shown = indexes.slice(0, RECORD_LIST_LENGTH)
  const hidden = (warning.recordCount ?? indexes.length) - shown.length

  return (
    <div className="mt-1">
      <p className={PROSE_SMALL}>Affected records</p>
      <ul className={`flex flex-wrap gap-x-3 text-sm ${PROSE}`}>
        {shown.map((index) => (
          <li key={index}>Record {index}</li>
        ))}
      </ul>
      {hidden > 0 && (
        <p className={PROSE_SMALL}>
          <span>and {hidden} more</span>
        </p>
      )}
    </div>
  )
}

export function ImportPage() {
  const {
    fileName,
    bytes,
    sizeBytes,
    settings,
    result,
    isReading,
    engineError,
    openFile,
    setDelimiter,
    setEncoding,
    setHeaderRecordIndex,
  } = useImportSession()

  const fileInput = useRef<HTMLInputElement>(null)
  const fileReadRequest = useRef(0)
  const routedFileHandled = useRef<File | null>(null)
  const [fileReadError, setFileReadError] = useState<string | null>(null)
  const [readingFile, setReadingFile] = useState(false)
  const delimiterSelect = useRef<HTMLSelectElement>(null)
  const encodingSelect = useRef<HTMLSelectElement>(null)
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const projectId = searchParams.get('projectId')
  const projectStore = useOptionalProjectStore()
  const repository = projectStore?.repository ?? null
  const projects = projectStore?.projects ?? []
  const [ignoredOpen, setIgnoredOpen] = useState(false)
  const [savingToProject, setSavingToProject] = useState(false)
  const [projectSaveError, setProjectSaveError] = useState<string | null>(null)

  useEffect(() => releaseDownload, [])

  const routedFile = typeof location.state === 'object' && location.state !== null &&
    'importFile' in location.state ? location.state.importFile : null

  useEffect(() => {
    if (!(typeof File !== 'undefined' && routedFile instanceof File) || routedFileHandled.current === routedFile) return
    routedFileHandled.current = routedFile
    void readAndOpen(routedFile)
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
  }, [location.pathname, location.search, navigate, routedFile])

  async function readAndOpen(file: File): Promise<void> {
    const request = ++fileReadRequest.current
    setFileReadError(null)
    setReadingFile(true)
    try {
      // Reject oversized files from File.size before allocating an ArrayBuffer.
      // The request token prevents a slower earlier read from replacing a newer selection.
      const fileBytes = await readFileBytes(file)
      if (request !== fileReadRequest.current) return
      openFile(file.name, fileBytes)
    } catch (cause) {
      if (request !== fileReadRequest.current) return
      setFileReadError(cause instanceof Error ? cause.message : 'The selected file could not be read.')
    } finally {
      if (request === fileReadRequest.current) setReadingFile(false)
    }
  }

  async function continueToCleaning(): Promise<void> {
    if (readingFile || isReading || fileReadError !== null) return
    // Read the live URL at click time so a just-completed in-app reopen cannot
    // accidentally use stale search-parameter state from the previous render.
    const currentParams = new URLSearchParams(window.location.search)
    const reopenedDatasetId = currentParams.get('reopenedDataset')
    const reopenedVersionId = currentParams.get('versionId')
    const isReopenedProjectDataset = projectId !== null && reopenedDatasetId !== null
    let cleanTarget: { projectId: string; datasetId: string; versionId: string } | null = null
    if (projectId !== null && isReopenedProjectDataset && reopenedDatasetId !== null) {
      cleanTarget = {
        projectId,
        datasetId: reopenedDatasetId,
        versionId: reopenedVersionId ?? '',
      }
    }
    if (projectId !== null && !isReopenedProjectDataset) {
      if (repository === null || bytes === null || ok === null) {
        setProjectSaveError('Project storage is unavailable or the import is not ready.')
        return
      }
      setSavingToProject(true)
      setProjectSaveError(null)
      try {
        const added = await repository.addImportedDataset({
          projectId,
          fileName,
          mediaType: 'text/csv',
          detectedFormat: 'csv',
          importSettings: ok.settingsUsed,
          rowCount: ok.dataset.rows.length,
          columnCount: ok.dataset.columns.length,
          bytes: new Blob([new Uint8Array(bytes).buffer], { type: 'text/csv' }),
        })
        await projectStore?.refresh()
        // Carry the committed dataset into cleaning so the approved result can be
        // saved as a child of the version this import created.
        cleanTarget = {
          projectId,
          datasetId: added.dataset.id,
          versionId: added.dataset.currentVersionId ?? '',
        }
      } catch (cause) {
        setProjectSaveError(cause instanceof Error ? cause.message : 'The imported file could not be saved to this project.')
        setSavingToProject(false)
        return
      }
      setSavingToProject(false)
    }
    let cleanPath = '/clean'
    if (cleanTarget !== null) {
      const params = new URLSearchParams({
        projectId: cleanTarget.projectId,
        datasetId: cleanTarget.datasetId,
      })
      if (cleanTarget.versionId !== '') params.set('versionId', cleanTarget.versionId)
      cleanPath = `/clean?${params.toString()}`
    }
    navigate(cleanPath)
  }

  function focusControl(control: HTMLElement | null): void {
    control?.focus()
  }

  function downloadOriginal(): void {
    if (bytes === null) return
    downloadBytes(bytes, fileName, 'text/csv')
  }

  const ok = result !== null && result.ok ? result : null
  const errors = result !== null && !result.ok ? result.errors : []

  return (
    <div className={PANEL_STACK}>
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">
        Import a CSV
      </h1>
      {searchParams.get('reopenedDataset') !== null && (
        <section className={CARD} aria-label="Reopened project dataset">
          <p className="font-medium text-ink">Saved project dataset reopened</p>
          <p className={PROSE_SMALL}>
            Review the import preview before continuing to cleaning. The original project source file remains unchanged.
          </p>
          {searchParams.get('legacySettings') === '1' && (
            <p role="status" className={PROSE_SMALL}>
              This dataset predates saved import settings. Tabelform used the default settings; check the preview and adjust them if needed.
            </p>
          )}
        </section>
      )}
      {projectId !== null && (
        <section className={CARD} aria-label="Project import destination">
          <p className="text-sm text-ink">
            {searchParams.get('reopenedDataset') !== null
              ? <>This saved dataset belongs to <strong>{projects.find((project) => project.id === projectId)?.name ?? 'the selected project'}</strong>. Continuing will reopen this version without adding a duplicate dataset.</>
              : <>This import will be saved to <strong>{projects.find((project) => project.id === projectId)?.name ?? 'the selected project'}</strong> when you continue.</>}
          </p>
          {projectSaveError !== null && <p role="alert" className="mt-2 text-sm text-danger">{projectSaveError}</p>}
        </section>
      )}

      <section
        aria-labelledby="about-tabelform-heading"
        className={`flex flex-col gap-2 ${CARD}`}
      >
        <h2 id="about-tabelform-heading" className={SECTION_TITLE}>
          About Tabelform
        </h2>
        <p className={PROSE}>Tabelform cleans CSV files.</p>
        <p className={PROSE}>
          This screen is the import preview: it reads a file and shows the table it contains, and the
          file is processed locally in this browser, never uploaded.
        </p>
      </section>

      <section aria-labelledby="file-heading" className="flex flex-col gap-3">
        <h2 id="file-heading" className={SECTION_TITLE}>
          <FileUp aria-hidden className="h-4 w-4 shrink-0 text-brand" />
          Choose a file
        </h2>
        <p className={PROSE_SMALL}>
          Files are comfortable up to {WARN_FILE_BYTES / MiB} MiB, and a file is refused above{' '}
          {MAX_FILE_BYTES / MiB} MiB before anything is read.
        </p>
        <p className={PROSE_SMALL}>
          Records are counted including the header row: above {WARN_RECORD_COUNT.toLocaleString('en-US')} Tabelform
          warns, and above {MAX_RECORD_COUNT.toLocaleString('en-US')} the file is refused.
        </p>

        <FileChooser
          fileName={bytes !== null ? fileName : null}
          onFile={(file) => void readAndOpen(file)}
          inputRef={fileInput}
          disabled={savingToProject}
        />
        {fileReadError !== null && (
          <p role="alert" className="text-sm text-danger">{fileReadError}</p>
        )}
      </section>

      {bytes === null && <SampleDataBlock />}

      {bytes !== null && (
        <section aria-labelledby="settings-heading" className="flex flex-col gap-3">
          <h2 id="settings-heading" className={SECTION_TITLE}>
            Import settings
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="delimiter" className="text-sm font-medium text-ink">
                Delimiter
              </label>
              <select
                id="delimiter"
                ref={delimiterSelect}
                value={settings.delimiter}
                onChange={(event) => setDelimiter(event.target.value as Delimiter | 'auto')}
                className={FIELD}
              >
                <option value="auto">Auto-detect</option>
                {DELIMITER_OPTIONS.map((option) => (
                  <option key={option.label} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="encoding" className="text-sm font-medium text-ink">
                Encoding
              </label>
              <select
                id="encoding"
                ref={encodingSelect}
                value={settings.encoding}
                onChange={(event) => setEncoding(event.target.value as Encoding)}
                className={FIELD}
              >
                {ENCODING_CHOICES.map((encoding) => (
                  <option key={encoding} value={encoding}>
                    {ENCODING_LABELS[encoding]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="header-row" className="text-sm font-medium text-ink">
                Header row
              </label>
              <select
                id="header-row"
                value={settings.headerRecordIndex}
                onChange={(event) => setHeaderRecordIndex(Number(event.target.value))}
                className={FIELD}
              >
                {Array.from({ length: HEADER_ROW_CHOICES }, (_, index) => (
                  <option key={index + 1} value={index + 1}>
                    Record {index + 1}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>
      )}

      <p
        role="status"
        aria-label="Import progress status"
        className={isReading ? 'text-sm font-medium text-ink' : 'sr-only'}
      >
        {isReading ? `Reading and parsing ${fileName}…` : ''}
      </p>

      {bytes !== null && (
        <section
          role="region"
          aria-labelledby="summary-heading"
          className="rounded-lg border border-line p-4"
        >
          <h2 id="summary-heading" className={SECTION_TITLE}>
            Import summary
          </h2>
          <ul className={`mt-1 flex flex-col gap-1 text-sm ${PROSE}`}>
            <li>File: {fileName}</li>
            <li>
              Size: {sizeBytes.toLocaleString('en-US')} bytes ({(sizeBytes / MiB).toFixed(2)} MiB)
            </li>
            {ok !== null && (
              <>
                <li>{plural(ok.dataset.rows.length, 'record')}</li>
                <li>{plural(ok.dataset.columns.length, 'column')}</li>
              </>
            )}
            {/* The delimiter and encoding stay visible after a failed import: they are the
                controls the recovery actions point at. */}
            <li>
              Delimiter:{' '}
              {ok !== null
                ? `${DELIMITER_WORDS[ok.detected.delimiter]} (${DELIMITER_SOURCES[ok.detected.delimiterSource]})`
                : settings.delimiter === 'auto'
                  ? 'auto-detect'
                  : `${DELIMITER_WORDS[settings.delimiter]} (set by you)`}
            </li>
            <li>Encoding: {ENCODING_NAMES[settings.encoding]}</li>
            <li>Header: record {settings.headerRecordIndex}</li>
          </ul>
        </section>
      )}

      {ok !== null && ok.ignoredRecords.length > 0 && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            aria-expanded={ignoredOpen}
            aria-controls="ignored-records"
            onClick={() => setIgnoredOpen((current) => !current)}
            className={`self-start ${BTN_SECONDARY}`}
          >
            {`${ignoredOpen ? 'Hide' : 'Show'} ignored records (${ok.ignoredRecords.length})`}
          </button>
          {ignoredOpen && (
            <ul
              id="ignored-records"
              className={`flex flex-col gap-1 rounded-md border border-line p-3 text-sm ${PROSE}`}
            >
              {ok.ignoredRecords.map((record, index) => (
                <li key={index}>
                  <span className="text-ink-muted">{`Record ${index + 1}:`}</span>
                  {` ${record.join(', ')}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {errors.length > 0 && (
        <section role="alert" aria-labelledby="error-heading" className={ALERT_CARD}>
          <h2 id="error-heading" className="text-lg font-semibold text-danger">
            The file could not be read as CSV.
          </h2>
          <ul className="mt-1 flex flex-col gap-1 text-sm text-danger">
            {errors.map((error, index) => (
              <li key={index}>
                <p>{error.message}</p>
                {error.recordIndexes !== undefined && error.recordIndexes.length > 0 && (
                  <p>
                    Problem in {error.recordIndexes.length === 1 ? 'record' : 'records'}{' '}
                    {error.recordIndexes.join(', ')}.
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => focusControl(delimiterSelect.current)}
              className={BTN_DANGER}
            >
              Try a different delimiter
            </button>
            <button
              type="button"
              onClick={() => focusControl(encodingSelect.current)}
              className={BTN_DANGER}
            >
              Try another encoding
            </button>
            <button
              type="button"
              onClick={() => {
                fileInput.current?.click()
                focusControl(fileInput.current)
              }}
              className={BTN_DANGER}
            >
              Choose another file
            </button>
          </div>
        </section>
      )}

      {engineError !== null && (
        <section
          role="alert"
          aria-labelledby="engine-error-heading"
          className={ALERT_CARD}
        >
          <h2 id="engine-error-heading" className="text-lg font-semibold text-danger">
            The file could not be processed.
          </h2>
          <p className="mt-1 text-sm text-danger">{engineError}</p>
        </section>
      )}

      {ok !== null && ok.warnings.length > 0 && (
        <section aria-labelledby="warnings-heading" className="flex flex-col gap-3">
          <h2 id="warnings-heading" className={SECTION_TITLE}>
            Warnings
          </h2>
          {groupWarnings(ok.warnings).map((group) => {
            const headingId = `warning-${group.code}`
            return (
              <article key={group.code} aria-labelledby={headingId} className={WARNING_CARD}>
                <h3 id={headingId} className="text-base font-semibold text-warning">
                  {WARNING_TITLES[group.code]}
                </h3>
                {group.items.map((warning, index) => (
                  <div key={index} className="mt-1">
                    <p className="text-sm text-warning">{warning.message}</p>
                    {warning.columnsAdded !== undefined && (
                      <p className="text-sm text-warning">Columns added: {warning.columnsAdded}</p>
                    )}
                    {warning.columnPositions !== undefined && (
                      <p className="text-sm text-warning">Columns: {warning.columnPositions.join(', ')}</p>
                    )}
                    <WarningRecords warning={warning} />
                  </div>
                ))}
              </article>
            )
          })}
        </section>
      )}

      {ok !== null && <PreviewTable dataset={ok.dataset} fileName={fileName} />}

      {ok !== null && (
        <p>
          {/* A button rather than a link: the import page must render no anchors at all,
              so markup-shaped cell text can never become a link. */}
          <button type="button" onClick={() => void continueToCleaning()} className={BTN_PRIMARY} disabled={savingToProject || readingFile || isReading || fileReadError !== null}>
            {savingToProject ? 'Saving to project…' : 'Continue to cleaning'}
            <ArrowRight aria-hidden className="h-4 w-4 shrink-0" />
          </button>
        </p>
      )}

      {bytes !== null && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={downloadOriginal} className={BTN_SECONDARY}>
            Download original file
          </button>
        </div>
      )}
    </div>
  )
}
