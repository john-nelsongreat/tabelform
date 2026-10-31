import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react'
import { useNavigate } from 'react-router-dom'

import { MAX_FILE_BYTES, MAX_RECORD_COUNT, WARN_FILE_BYTES, WARN_RECORD_COUNT } from '../core/import/limits'
import type { Delimiter, Encoding, ImportWarning, ImportWarningCode } from '../core/types'
import { useImportSession } from './import-session-context'
import { PreviewTable } from './PreviewTable'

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
  detected: 'detected by CleanSheet',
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
      <p className="text-sm text-slate-600">Affected records</p>
      <ul className="flex flex-wrap gap-x-3 text-sm text-slate-700">
        {shown.map((index) => (
          <li key={index}>Record {index}</li>
        ))}
      </ul>
      {hidden > 0 && (
        <p className="text-sm text-slate-600">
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
  const delimiterSelect = useRef<HTMLSelectElement>(null)
  const encodingSelect = useRef<HTMLSelectElement>(null)
  const navigate = useNavigate()
  const downloadUrl = useRef<string | null>(null)
  const downloadAnchor = useRef<HTMLAnchorElement | null>(null)
  const removeAnchorTimer = useRef<number | null>(null)
  const revokeUrlTimer = useRef<number | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [ignoredOpen, setIgnoredOpen] = useState(false)

  // The browser may not start the download until after the click handler returns, so neither
  // the anchor nor the object URL may be released synchronously. Cleanup happens on the next
  // download, on unmount, or after the long revoke delay.
  const releaseDownload = useCallback(() => {
    if (removeAnchorTimer.current !== null) {
      window.clearTimeout(removeAnchorTimer.current)
      removeAnchorTimer.current = null
    }
    if (revokeUrlTimer.current !== null) {
      window.clearTimeout(revokeUrlTimer.current)
      revokeUrlTimer.current = null
    }
    downloadAnchor.current?.remove()
    downloadAnchor.current = null
    if (downloadUrl.current !== null) {
      URL.revokeObjectURL(downloadUrl.current)
      downloadUrl.current = null
    }
  }, [])

  useEffect(() => releaseDownload, [releaseDownload])

  async function readAndOpen(file: File | undefined): Promise<void> {
    if (file === undefined) return
    // The bytes are retained as they arrived; every later re-import reads them again.
    const buffer = await file.arrayBuffer()
    openFile(file.name, new Uint8Array(buffer))
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0]
    event.target.value = ''
    void readAndOpen(file)
  }

  function onDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault()
    setIsDragging(false)
    void readAndOpen(event.dataTransfer.files[0])
  }

  function onDropZoneKeys(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      fileInput.current?.click()
    }
  }

  function focusControl(control: HTMLElement | null): void {
    control?.focus()
  }

  function downloadOriginal(): void {
    if (bytes === null) return
    // At most one object URL is alive at a time: the previous one is released first.
    releaseDownload()
    // slice() hands the Blob a copy, so the retained bytes stay untouched and the
    // ArrayBuffer-backed view BlobPart requires.
    const url = URL.createObjectURL(new Blob([bytes.slice()], { type: 'text/csv' }))
    downloadUrl.current = url
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    downloadAnchor.current = anchor
    document.body.append(anchor)
    anchor.click()
    removeAnchorTimer.current = window.setTimeout(() => {
      anchor.remove()
      if (downloadAnchor.current === anchor) downloadAnchor.current = null
      removeAnchorTimer.current = null
    }, 1_000)
    revokeUrlTimer.current = window.setTimeout(() => {
      URL.revokeObjectURL(url)
      if (downloadUrl.current === url) downloadUrl.current = null
      revokeUrlTimer.current = null
    }, 60_000)
  }

  const ok = result !== null && result.ok ? result : null
  const errors = result !== null && !result.ok ? result.errors : []

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Import a CSV</h1>

      <section
        aria-labelledby="about-cleansheet-heading"
        className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4"
      >
        <h2 id="about-cleansheet-heading" className="text-lg font-semibold text-slate-900">
          About CleanSheet
        </h2>
        <p className="text-slate-700">CleanSheet cleans CSV files.</p>
        <p className="text-slate-700">
          This screen is the import preview: it reads a file and shows the table it contains, and the
          file is processed locally in this browser, never uploaded.
        </p>
      </section>

      <section aria-labelledby="file-heading" className="flex flex-col gap-3">
        <h2 id="file-heading" className="text-lg font-semibold text-slate-900">
          Choose a file
        </h2>
        <p className="text-sm text-slate-600">
          Files are comfortable up to {WARN_FILE_BYTES / MiB} MiB, and a file is refused above{' '}
          {MAX_FILE_BYTES / MiB} MiB before anything is read.
        </p>
        <p className="text-sm text-slate-600">
          Records are counted including the header row: above {WARN_RECORD_COUNT.toLocaleString('en-US')} CleanSheet
          warns, and above {MAX_RECORD_COUNT.toLocaleString('en-US')} the file is refused.
        </p>

        <div
          role="button"
          tabIndex={0}
          aria-label="Drop a CSV file here, or press Enter to choose a file"
          onClick={() => fileInput.current?.click()}
          onDragOver={(event) => {
            event.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          onKeyDown={onDropZoneKeys}
          className={`flex flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 ${
            isDragging ? 'border-slate-600 bg-slate-50' : 'border-slate-300'
          }`}
        >
          <p className="text-sm text-slate-700">Drop a CSV file here, or press Enter to choose a file</p>
          {bytes !== null && <p className="text-sm font-medium text-slate-900">{fileName}</p>}
        </div>

        <label htmlFor="csv-file" className="text-sm font-medium text-slate-700">
          Choose a CSV file
        </label>
        <input
          id="csv-file"
          ref={fileInput}
          type="file"
          accept=".csv,.txt,text/csv"
          onChange={onFileChange}
          className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-sm file:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        />
      </section>

      {bytes !== null && (
        <section aria-labelledby="settings-heading" className="flex flex-col gap-3">
          <h2 id="settings-heading" className="text-lg font-semibold text-slate-900">
            Import settings
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="delimiter" className="text-sm font-medium text-slate-700">
                Delimiter
              </label>
              <select
                id="delimiter"
                ref={delimiterSelect}
                value={settings.delimiter}
                onChange={(event) => setDelimiter(event.target.value as Delimiter | 'auto')}
                className="rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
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
              <label htmlFor="encoding" className="text-sm font-medium text-slate-700">
                Encoding
              </label>
              <select
                id="encoding"
                ref={encodingSelect}
                value={settings.encoding}
                onChange={(event) => setEncoding(event.target.value as Encoding)}
                className="rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              >
                {ENCODING_CHOICES.map((encoding) => (
                  <option key={encoding} value={encoding}>
                    {ENCODING_LABELS[encoding]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="header-row" className="text-sm font-medium text-slate-700">
                Header row
              </label>
              <select
                id="header-row"
                value={settings.headerRecordIndex}
                onChange={(event) => setHeaderRecordIndex(Number(event.target.value))}
                className="rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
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

      {bytes !== null && (
        <section
          role="status"
          aria-labelledby="summary-heading"
          className="rounded-lg border border-slate-200 p-4"
        >
          <h2 id="summary-heading" className="text-lg font-semibold text-slate-900">
            Import summary
          </h2>
          <ul className="mt-1 flex flex-col gap-1 text-sm text-slate-700">
            {isReading && <li className="font-medium">{`Reading and parsing ${fileName}…`}</li>}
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
            className="self-start rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            {`${ignoredOpen ? 'Hide' : 'Show'} ignored records (${ok.ignoredRecords.length})`}
          </button>
          {ignoredOpen && (
            <ul
              id="ignored-records"
              className="flex flex-col gap-1 rounded-md border border-slate-200 p-3 text-sm text-slate-700"
            >
              {ok.ignoredRecords.map((record, index) => (
                <li key={index}>
                  <span className="text-slate-500">{`Record ${index + 1}:`}</span>
                  {` ${record.join(', ')}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {errors.length > 0 && (
        <section role="alert" aria-labelledby="error-heading" className="rounded-lg border border-red-300 bg-red-50 p-4">
          <h2 id="error-heading" className="text-lg font-semibold text-red-800">
            The file could not be read as CSV.
          </h2>
          <ul className="mt-1 flex flex-col gap-1 text-sm text-red-900">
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
              className="rounded-md border border-red-400 bg-white px-3 py-1.5 text-sm text-red-800 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
            >
              Try a different delimiter
            </button>
            <button
              type="button"
              onClick={() => focusControl(encodingSelect.current)}
              className="rounded-md border border-red-400 bg-white px-3 py-1.5 text-sm text-red-800 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
            >
              Try another encoding
            </button>
            <button
              type="button"
              onClick={() => {
                fileInput.current?.click()
                focusControl(fileInput.current)
              }}
              className="rounded-md border border-red-400 bg-white px-3 py-1.5 text-sm text-red-800 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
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
          className="rounded-lg border border-red-300 bg-red-50 p-4"
        >
          <h2 id="engine-error-heading" className="text-lg font-semibold text-red-800">
            The file could not be processed.
          </h2>
          <p className="mt-1 text-sm text-red-900">{engineError}</p>
        </section>
      )}

      {ok !== null && ok.warnings.length > 0 && (
        <section aria-labelledby="warnings-heading" className="flex flex-col gap-3">
          <h2 id="warnings-heading" className="text-lg font-semibold text-slate-900">
            Warnings
          </h2>
          {groupWarnings(ok.warnings).map((group) => {
            const headingId = `warning-${group.code}`
            return (
              <article key={group.code} aria-labelledby={headingId} className="rounded-lg border border-amber-300 bg-amber-50 p-4">
                <h3 id={headingId} className="text-base font-semibold text-amber-900">
                  {WARNING_TITLES[group.code]}
                </h3>
                {group.items.map((warning, index) => (
                  <div key={index} className="mt-1">
                    <p className="text-sm text-amber-900">{warning.message}</p>
                    {warning.columnsAdded !== undefined && (
                      <p className="text-sm text-amber-900">Columns added: {warning.columnsAdded}</p>
                    )}
                    {warning.columnPositions !== undefined && (
                      <p className="text-sm text-amber-900">Columns: {warning.columnPositions.join(', ')}</p>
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
          <button
            type="button"
            onClick={() => navigate('/clean')}
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Continue to cleaning
          </button>
        </p>
      )}

      {bytes !== null && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={downloadOriginal}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Download original file
          </button>
        </div>
      )}
    </div>
  )
}
