import { useEffect, useMemo, useRef, useState } from 'react'

import { exportFileName } from '../../core/export/filename'
import type { ExportFileSuccess, ExportSummary } from '../../core/export/result'
import type { HeaderNotes } from '../../core/export/serialize'
import { columnDisplayNames } from '../../core/import/dataset'
import { useCleaningSession } from '../cleaning-session-context'
import { useComputeEngine } from '../compute/compute-engine-context'
import { downloadBytes, releaseDownload } from '../download'
import { revealHiddenCharacters } from '../hidden-characters'
import { useImportSession } from '../import-session-context'
import { useExportAnalysis } from './use-export-analysis'

const LIMITATION =
  'This check covers common patterns only. CleanSheet cannot guarantee that a file is safe to open in every spreadsheet program.'

const NO_FINDINGS = 'No values starting with formula characters were found by this check.'

const MITIGATION_LABEL =
  'Prefix these values with an apostrophe so spreadsheets read them as text'

export type DownloadFile = (bytes: Uint8Array, fileName: string, mimeType: string) => void

interface ExportPanelProps {
  /** Injectable for tests; the app uses the shared download lifecycle. */
  downloadFile?: DownloadFile
}

type RunState =
  | { status: 'idle' }
  | { status: 'preparing' }
  | { status: 'success'; message: string; revision: number; key: string }
  | { status: 'error'; message: string; revision: number; key: string }

function plural(count: number, word: string): string {
  return `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`
}

function headerNoteParts(notes: HeaderNotes): string[] {
  const parts: string[] = []
  if (notes.emptyHeaderCount > 0) parts.push(plural(notes.emptyHeaderCount, 'empty header'))
  if (notes.duplicateHeaderCount > 0) {
    parts.push(plural(notes.duplicateHeaderCount, 'duplicate header'))
  }
  if (notes.generatedHeaderCount > 0) {
    parts.push(plural(notes.generatedHeaderCount, 'generated header'))
  }
  return parts
}

function successMessage(fileName: string, result: ExportFileSuccess): string {
  const mitigated =
    result.mitigatedCount > 0
      ? `; ${plural(result.mitigatedCount, 'value')} prefixed with an apostrophe`
      : ''
  return `Downloaded ${fileName} — ${plural(result.rowCount, 'row')}, ${plural(
    result.columnCount,
    'column',
  )}, ${result.byteLength.toLocaleString('en-US')} bytes${mitigated}.`
}

function summaryLine(summary: ExportSummary): string {
  return `The export will contain ${plural(summary.rowCount, 'row')} × ${plural(
    summary.columnCount,
    'column',
  )}.`
}

export function ExportPanel({ downloadFile = downloadBytes }: ExportPanelProps) {
  const engine = useComputeEngine()
  const importSession = useImportSession()
  const cleaningSession = useCleaningSession()
  const analysis = useExportAnalysis(engine, importSession, cleaningSession)

  const [bom, setBom] = useState(false)
  const [newline, setNewline] = useState<'crlf' | 'lf'>('crlf')
  const [mitigate, setMitigate] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [storedRun, setRun] = useState<RunState>({ status: 'idle' })

  const operationsKey = useMemo(
    () => JSON.stringify(cleaningSession.operations),
    [cleaningSession.operations],
  )
  const latest = useRef({ revision: importSession.importRevision, key: operationsKey })
  useEffect(() => {
    latest.current = { revision: importSession.importRevision, key: operationsKey }
  }, [importSession.importRevision, operationsKey])

  useEffect(() => releaseDownload, [])

  // A completed run belongs to the analysis that produced it; a newer revision or step
  // list makes the stored message stale without another state update.
  const run: RunState =
    (storedRun.status === 'success' || storedRun.status === 'error') &&
    (analysis.status !== 'ready' ||
      storedRun.revision !== importSession.importRevision ||
      storedRun.key !== operationsKey)
      ? { status: 'idle' }
      : storedRun

  const working =
    cleaningSession.result !== null && cleaningSession.result.ok
      ? cleaningSession.result.dataset
      : null

  const displayById = useMemo(() => {
    const names = new Map<string, string>()
    if (working !== null) {
      const displayNames = columnDisplayNames(working.columns)
      working.columns.forEach((column, index) => {
        names.set(column.id, displayNames[index] ?? column.name)
      })
    }
    return names
  }, [working])

  let idleReason = 'The working data is not ready.'
  if (importSession.engineError !== null) {
    idleReason = 'The imported file could not be read.'
  } else if (importSession.isReading) {
    idleReason = 'The imported file is still being read.'
  } else if (importSession.result === null) {
    idleReason = 'No imported data is available to export.'
  } else if (!importSession.result.ok) {
    idleReason = 'The last import failed, so there is nothing to export.'
  } else if (cleaningSession.isApplying) {
    idleReason = 'The cleaning steps are still being applied.'
  } else if (cleaningSession.engineError !== null) {
    idleReason = 'The cleaning engine failed, so there is nothing to export.'
  } else if (cleaningSession.result !== null && !cleaningSession.result.ok) {
    idleReason = 'The cleaning steps could not be applied, so there is nothing to export.'
  }

  const disabledReason =
    analysis.status === 'checking'
      ? 'The export is still being checked.'
      : analysis.status === 'error'
        ? 'The export check failed, so the download is unavailable.'
        : analysis.status === 'idle'
          ? idleReason
          : null

  const summary = analysis.status === 'ready' ? analysis.summary : null
  const formula = summary?.formula ?? null
  const flaggedTotal =
    formula === null ? 0 : formula.flaggedCellCount + formula.flaggedHeaderCount
  const effectiveMitigate = mitigate && flaggedTotal > 0
  const exportName = exportFileName(importSession.fileName)

  async function onDownload(): Promise<void> {
    if (analysis.status !== 'ready' || run.status === 'preparing') return
    const captured = latest.current
    setRun({ status: 'preparing' })
    try {
      const result = await analysis.runExport({
        bom,
        newline,
        mitigateFormulaLike: effectiveMitigate,
      })
      // A file built for steps that no longer exist must never reach the user.
      if (latest.current.revision !== captured.revision || latest.current.key !== captured.key) {
        setRun({ status: 'idle' })
        return
      }
      if (result === null) {
        setRun({ status: 'idle' })
        return
      }
      if (!result.ok) {
        setRun({
          status: 'error',
          message: result.errors.map((error) => error.message).join(' '),
          revision: captured.revision,
          key: captured.key,
        })
        return
      }
      downloadFile(result.bytes, exportName, 'text/csv;charset=utf-8')
      setRun({
        status: 'success',
        message: successMessage(exportName, result),
        revision: captured.revision,
        key: captured.key,
      })
    } catch (error) {
      setRun({
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
        revision: captured.revision,
        key: captured.key,
      })
    }
  }

  function onDownloadOriginal(): void {
    const bytes = importSession.bytes
    if (bytes === null) return
    downloadFile(bytes, importSession.fileName, 'text/csv')
  }

  const noteParts = summary === null ? [] : headerNoteParts(summary.headerNotes)
  const affectedColumns =
    formula === null
      ? []
      : formula.flaggedColumnIds.map((id) => displayById.get(id) ?? id)

  return (
    <section
      aria-labelledby="export-heading"
      className="flex min-w-0 flex-col gap-3"
    >
      <h2 id="export-heading" className="text-lg font-semibold text-slate-900">
        Export cleaned CSV
      </h2>
      <p className="text-sm text-slate-600">
        The exported file is rebuilt from the cleaned data. Quoting, encoding, BOM and line
        endings may differ from the original, so it will not be byte-identical to the original.
      </p>
      {cleaningSession.operations.length === 0 && (
        <p className="text-sm text-slate-600">
          No steps are applied, so this re-serializes the imported data.
        </p>
      )}

      {/* Kept in the DOM so the text change is announced; a live region created with its
          message already present is often missed by screen readers. */}
      <p aria-live="polite" className="text-sm font-medium text-slate-700">
        {analysis.status === 'checking' ? 'Checking the export…' : ''}
      </p>
      {analysis.status === 'error' && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4">
          <p className="font-medium text-red-800">The export check failed.</p>
          <p className="text-sm text-red-900">{analysis.error}</p>
        </div>
      )}
      {summary !== null && (
        <div className="flex flex-col gap-1 text-sm text-slate-700">
          <p>{summaryLine(summary)}</p>
          {noteParts.length > 0 && <p>Header notes: {noteParts.join(', ')}.</p>}
          {summary.nonAsciiCellCount > 0 && (
            <p>
              {`${plural(summary.nonAsciiCellCount, 'value')} ${
                summary.nonAsciiCellCount === 1 ? 'contains' : 'contain'
              } non-ASCII characters. Excel on Windows shows them garbled unless the BOM option is on.`}
            </p>
          )}
        </div>
      )}

      {summary !== null && formula !== null && flaggedTotal > 0 && (
        <section
          aria-labelledby="formula-heading"
          className="flex min-w-0 flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4"
        >
          <h3 id="formula-heading" className="font-semibold text-amber-900">
            Formula-like values found
          </h3>
          <p className="text-sm text-amber-900">
            Found {plural(formula.flaggedCellCount, 'value')} and{' '}
            {plural(formula.flaggedHeaderCount, 'header')} that start with a formula character.
          </p>
          <p className="text-sm text-amber-900">
            Columns affected: {affectedColumns.join(', ')}.
          </p>
          <div
            role="region"
            aria-label="Formula-like values table, scrollable"
            tabIndex={0}
            className="max-w-full overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            <table className="min-w-full text-left text-sm text-amber-900">
              <thead>
                <tr>
                  <th scope="col" className="pr-4 font-medium">
                    Imported record
                  </th>
                  <th scope="col" className="pr-4 font-medium">
                    Column
                  </th>
                  <th scope="col" className="font-medium">
                    Value
                  </th>
                </tr>
              </thead>
              <tbody>
                {formula.examples.map((example, index) => (
                  <tr key={index}>
                    <td className="pr-4">{example.rowSource === null ? 'Header' : example.rowSource}</td>
                    <td className="pr-4">{displayById.get(example.columnId) ?? example.columnId}</td>
                    <td className="break-words font-mono">
                      {revealHiddenCharacters(example.value)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-1">
            <label className="flex items-start gap-2 text-sm text-amber-900">
              <input
                type="checkbox"
                checked={mitigate}
                onChange={(event) => setMitigate(event.target.checked)}
                className="mt-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              <span>{MITIGATION_LABEL}</span>
            </label>
            <p className="text-sm text-amber-900">
              Prefixing will change {plural(flaggedTotal, 'value')} in the exported file. The
              data in CleanSheet is not changed.
            </p>
            <p className="text-sm text-amber-900">
              In spreadsheet programs the apostrophe stays visible in the cell, and it becomes
              part of the value if the file is imported into another system.
            </p>
          </div>
        </section>
      )}

      {summary !== null && flaggedTotal === 0 && (
        <p className="text-sm text-slate-700">{NO_FINDINGS}</p>
      )}
      {summary !== null && (
        <p className="text-sm text-slate-600">{LIMITATION}</p>
      )}

      <div>
        <button
          type="button"
          aria-expanded={optionsOpen}
          aria-controls="export-options"
          onClick={() => setOptionsOpen((current) => !current)}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        >
          Export options
        </button>
      </div>
      {optionsOpen && (
        <div id="export-options" className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={bom}
                onChange={(event) => setBom(event.target.checked)}
                className="mt-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              <span>Include a UTF-8 byte order mark (BOM)</span>
            </label>
            <p className="text-sm text-slate-600">
              Excel on Windows needs a BOM to read any non-ASCII text (accents, Yoruba and other
              scripts, emoji). Some other tools do not expect a BOM.
            </p>
          </div>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium text-slate-700">Line endings</legend>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="export-newline"
                value="crlf"
                checked={newline === 'crlf'}
                onChange={() => setNewline('crlf')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              <span>Windows (CRLF)</span>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="export-newline"
                value="lf"
                checked={newline === 'lf'}
                onChange={() => setNewline('lf')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              <span>Unix (LF)</span>
            </label>
          </fieldset>
        </div>
      )}

      <div className="flex flex-col gap-1">
        {summary !== null && (
          <p className="text-sm text-slate-600">
            Spreadsheet programs may reformat values when they open a CSV: leading zeros, long
            numbers and date-like text can change. The file keeps your values as they are; to
            keep them as text, use the program&rsquo;s text import instead of opening the file
            directly.
          </p>
        )}
        <div>
          <button
            type="button"
            onClick={() => void onDownload()}
            disabled={analysis.status !== 'ready' || run.status === 'preparing'}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Download CSV
          </button>
        </div>
        {disabledReason !== null && (
          <p className="text-sm text-slate-600">{disabledReason}</p>
        )}
        {run.status === 'preparing' && (
          <p role="status" className="text-sm font-medium text-slate-700">
            Preparing the file…
          </p>
        )}
        {run.status === 'success' && (
          <p role="status" className="text-sm font-medium text-slate-700">
            {run.message}
          </p>
        )}
        {run.status === 'error' && (
          <p role="alert" className="text-sm font-medium text-red-800">
            {run.message}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <div>
          <button
            type="button"
            onClick={onDownloadOriginal}
            disabled={importSession.bytes === null}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Download original file (unchanged)
          </button>
        </div>
        {importSession.bytes === null && (
          <p className="text-sm text-slate-600">No original file is available.</p>
        )}
      </div>
    </section>
  )
}
