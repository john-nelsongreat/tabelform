import { useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { detectFormat } from '../../core/import/detect-format'
import { readFileBytes } from '../../core/import/read-file'
import type { Delimiter, Encoding, ImportSettings } from '../../core/types'
import { nextRevision } from '../../compute/revisions'
import { useComputeEngine } from '../compute/compute-engine-context'
import { useImportSession, type SessionSettings } from '../import-session-context'
import { BTN_PRIMARY } from '../styles'

type DelimiterChoice = 'auto' | Delimiter

interface PendingCsv {
  fileName: string
  bytes: Uint8Array
  sizeBytes: number
}

const DEFAULT_CSV_SETTINGS: SessionSettings = {
  encoding: 'utf-8',
  delimiter: 'auto',
  headerRecordIndex: 1,
}

function toEngineSettings(settings: SessionSettings): Partial<ImportSettings> {
  return {
    encoding: settings.encoding,
    headerRecordIndex: settings.headerRecordIndex,
    ...(settings.delimiter === 'auto' ? {} : { delimiter: settings.delimiter }),
  }
}

export function UnifiedImportEntry() {
  const inputRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [pendingCsv, setPendingCsv] = useState<PendingCsv | null>(null)
  const [encoding, setEncoding] = useState<Encoding>(DEFAULT_CSV_SETTINGS.encoding)
  const [delimiter, setDelimiter] = useState<DelimiterChoice>(DEFAULT_CSV_SETTINGS.delimiter)
  const [headerRecordIndex, setHeaderRecordIndex] = useState(DEFAULT_CSV_SETTINGS.headerRecordIndex)
  const engine = useComputeEngine()
  const { adoptImport } = useImportSession()
  const navigate = useNavigate()
  const location = useLocation()

  async function validateCsv(
    file: PendingCsv,
    settings: SessionSettings,
    request: number,
  ): Promise<boolean> {
    const revision = nextRevision()
    const result = await engine.import({
      revision,
      bytes: file.bytes,
      settings: toEngineSettings(settings),
    })
    if (request !== requestRef.current) return false
    if (!result.ok) {
      setMessage(result.errors.map((error) => error.message).join(' ') || 'The CSV could not be validated with these settings.')
      return false
    }
    adoptImport({
      fileName: file.fileName,
      bytes: file.bytes,
      sizeBytes: file.sizeBytes,
      settings,
      result,
      revision,
    })
    setPendingCsv(null)
    const params = new URLSearchParams(location.search)
    params.set('unified', '1')
    navigate(`/import?${params.toString()}`)
    return true
  }

  async function selectFile(file: File): Promise<void> {
    const request = ++requestRef.current
    setBusy(true)
    setMessage(null)
    setPendingCsv(null)
    setEncoding(DEFAULT_CSV_SETTINGS.encoding)
    setDelimiter(DEFAULT_CSV_SETTINGS.delimiter)
    setHeaderRecordIndex(DEFAULT_CSV_SETTINGS.headerRecordIndex)
    try {
      const bytes = await readFileBytes(file)
      if (request !== requestRef.current) return
      const extension = file.name.includes('.') ? `.${file.name.split('.').pop()!.toLowerCase()}` : null
      const detected = detectFormat(bytes, extension, file.type || null)
      if (detected.format === 'csv') {
        const pending = { fileName: file.name, bytes, sizeBytes: bytes.byteLength }
        setPendingCsv(pending)
        await validateCsv(pending, DEFAULT_CSV_SETTINGS, request)
        return
      }
      if (detected.format === 'xlsx') {
        const params = new URLSearchParams(location.search)
        params.set('unified', '1')
        navigate(`/excel?${params.toString()}`, {
          // Pass the already-read bytes, not a File object, through router history state.
          // This keeps the handoff independent of File structured-clone/realm identity.
          state: { unifiedImportFile: { fileName: file.name, bytes } },
        })
        return
      }
      setMessage(
        detected.format === 'empty'
          ? 'The selected file is empty.'
          : detected.format === 'encrypted'
            ? 'Encrypted workbooks are not supported.'
            : detected.format === 'unsupported'
              ? 'This workbook uses an unsupported ZIP64 structure.'
              : detected.format === 'corrupt'
                ? 'The selected workbook package is damaged or incomplete.'
                : 'Unsupported file type. Choose a CSV/text file or a supported Excel workbook (.xlsx).',
      )
    } catch (cause) {
      if (request === requestRef.current) setMessage(cause instanceof Error ? cause.message : 'The selected file could not be read.')
    } finally {
      if (request === requestRef.current) setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function retryCsv(): Promise<void> {
    if (pendingCsv === null) return
    const request = ++requestRef.current
    setBusy(true)
    setMessage(null)
    try {
      await validateCsv(pendingCsv, { encoding, delimiter, headerRecordIndex }, request)
    } catch (cause) {
      if (request === requestRef.current) setMessage(cause instanceof Error ? cause.message : 'The CSV could not be validated.')
    } finally {
      if (request === requestRef.current) setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <input
        ref={inputRef}
        type="file"
        accept=".csv,.txt,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        aria-label="Choose a CSV or Excel workbook"
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) void selectFile(file)
        }}
      />
      <button
        type="button"
        className={`${BTN_PRIMARY} ${dragging ? 'outline outline-2 outline-offset-2 outline-focus' : ''}`}
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault()
          if (!busy) setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          const file = event.dataTransfer.files[0]
          if (!busy && file !== undefined) void selectFile(file)
        }}
      >
        {busy ? 'Importing…' : 'Import'}
      </button>
      <p className="max-w-md text-right text-xs text-ink-muted">Drop a CSV, text file or Excel workbook here, or choose Import.</p>
      {message !== null && <p role="alert" className="max-w-md text-right text-sm text-danger">{message}</p>}
      {pendingCsv !== null && (
        <section aria-label="CSV import settings" className="w-full max-w-md rounded-lg border border-line bg-surface p-3 text-left">
          <h2 className="text-sm font-semibold text-ink">Adjust CSV settings and retry</h2>
          <p className="mt-1 text-xs text-ink-muted">
            The active dataset has not been replaced. Choose the correct encoding, delimiter or header record and validate again.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-ink">
              Encoding
              <select className="min-h-9 rounded-md border border-line-strong bg-surface px-2 text-sm" value={encoding} onChange={(event) => setEncoding(event.currentTarget.value as Encoding)}>
                <option value="utf-8">UTF-8</option>
                <option value="windows-1252">Windows-1252</option>
                <option value="iso-8859-1">ISO-8859-1</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink">
              Delimiter
              <select className="min-h-9 rounded-md border border-line-strong bg-surface px-2 text-sm" value={delimiter} onChange={(event) => setDelimiter(event.currentTarget.value as DelimiterChoice)}>
                <option value="auto">Auto detect</option>
                <option value=",">Comma</option>
                <option value=";">Semicolon</option>
                <option value="\t">Tab</option>
                <option value="|">Pipe</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink">
              Header record
              <input className="min-h-9 rounded-md border border-line-strong bg-surface px-2 text-sm" type="number" min={1} max={1000} value={headerRecordIndex} onChange={(event) => setHeaderRecordIndex(Math.max(1, Math.min(1000, Math.floor(Number(event.currentTarget.value) || 1))))} />
            </label>
          </div>
          <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void retryCsv()} >
            {busy ? 'Validating…' : 'Retry CSV validation'}
          </button>
        </section>
      )}
      <p role="status" aria-label="Import validation status" aria-live="polite" className="sr-only">
        {busy ? 'Validating selected file before replacing the active dataset.' : ''}
      </p>
    </div>
  )
}
