import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'

import { appendDatasets, type AppendSource } from '../core/shared/append.ts'
import { sharedDatasetViewFromCsv } from '../core/shared/dataset-view.ts'
import { columnDisplayNames } from '../core/import/dataset.ts'
import { createExportFile } from '../core/export/result.ts'
import { readFileBytes } from '../core/import/read-file.ts'
import { nextRevision } from '../compute/revisions.ts'
import { useComputeEngine } from './compute/compute-engine-context'
import type { DatasetView } from '../core/types.ts'
import { downloadBytes } from './download'
import { ALERT_CARD, BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD, PROSE, PROSE_SMALL, SECTION_TITLE } from './styles'

const MAX_APPEND_FILES = 20
const MAX_APPEND_TOTAL_BYTES = 100 * 1024 * 1024

interface LoadedSource {
  dataset: AppendSource['dataset']
  mappings: AppendSource['mappings']
  warnings: string[]
}

export function AppendPage() {
  const [sources, setSources] = useState<LoadedSource[]>([])
  const [missingColumnPolicy, setMissingColumnPolicy] = useState<'fill-empty' | 'reject'>('fill-empty')
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<ReturnType<typeof appendDatasets> | null>(null)
  const [reading, setReading] = useState(false)
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null)
  const requestRef = useRef(0)
  const engine = useComputeEngine()

  useEffect(() => () => {
    requestRef.current += 1
  }, [])

  const outputColumns = useMemo(() => {
    const names: string[] = []
    const seen = new Set<string>()
    for (const source of sources) {
      for (const name of source.dataset.view.columns) {
        if (!seen.has(name)) { names.push(name); seen.add(name) }
      }
    }
    return names.map((name, index) => ({ id: 'append-column-' + index, name, kind: 'text' as const }))
  }, [sources])

  async function loadFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    const request = ++requestRef.current
    if (files.length < 2) {
      setSources([])
      setPreview(null)
      setDownloadMessage(null)
      setError('Choose at least two CSV files to append.')
      return
    }
    if (files.length > MAX_APPEND_FILES) {
      setSources([])
      setPreview(null)
      setDownloadMessage(null)
      setError('Choose no more than 20 CSV files per append operation.')
      return
    }
    if (files.reduce((total, file) => total + file.size, 0) > MAX_APPEND_TOTAL_BYTES) {
      setSources([])
      setPreview(null)
      setDownloadMessage(null)
      setError('The selected files exceed the 100 MiB combined append limit. Split them into smaller groups.')
      return
    }
    if (files.some(file => !file.name.toLocaleLowerCase('en-US').endsWith('.csv') && file.type !== 'text/csv')) {
      setSources([])
      setPreview(null)
      setDownloadMessage(null)
      setError('Append currently accepts CSV files only. Choose two or more CSV files.')
      return
    }
    setReading(true)
    setError(null)
    setPreview(null)
    setDownloadMessage(null)
    try {
      const loaded: { dataset: AppendSource['dataset']; displayNames: string[]; warnings: string[] }[] = []
      for (const [index, file] of files.entries()) {
        const bytes = await readFileBytes(file)
        if (request !== requestRef.current) return
        const revision = nextRevision()
        const imported = await engine.import({
          revision,
          bytes,
          settings: { encoding: 'utf-8', headerRecordIndex: 1 },
        })
        if (request !== requestRef.current) return
        if (!imported.ok) {
          throw new Error(file.name + ': ' + imported.errors.map(item => item.message).join(' '))
        }
        const displayNames = columnDisplayNames(imported.dataset.columns)
        const view: DatasetView = {
          id: 'append-source-' + index + '-' + file.name,
          columns: displayNames,
          rows: imported.dataset.rows,
          kinds: imported.dataset.columns.map(column => ({
            columnId: column.id,
            kind: 'text' as const,
            source: 'unspecified' as const,
            unparsedCount: 0,
            sampleUnparsed: [],
          })),
          rowCount: imported.dataset.rows.length,
          provenance: { workspace: 'csv', fileName: file.name, revision },
        }
        loaded.push({
          dataset: sharedDatasetViewFromCsv(view),
          displayNames,
          warnings: imported.warnings.map(warning => warning.message),
        })
      }
      if (request !== requestRef.current) return
      const unionNames: string[] = []
      const seenNames = new Set<string>()
      for (const source of loaded) {
        for (const name of source.displayNames) {
          if (!seenNames.has(name)) { unionNames.push(name); seenNames.add(name) }
        }
      }
      const columns = unionNames.map((name, index) => ({ id: 'append-column-' + index, name }))
      const columnIdByName = new Map(columns.map(column => [column.name, column.id] as const))
      setSources(loaded.map(source => ({
        dataset: source.dataset,
        warnings: source.warnings,
        mappings: source.displayNames.map((name, index) => ({
          sourceColumnId: source.dataset.view.kinds[index]!.columnId,
          targetColumnId: columnIdByName.get(name)!,
        })),
      })))
    } catch (cause) {
      if (request === requestRef.current) {
        setSources([])
        setError(cause instanceof Error ? cause.message : 'The selected files could not be imported.')
      }
    } finally {
      if (request === requestRef.current) setReading(false)
    }
  }
  function updateMapping(sourceIndex: number, sourceColumnId: string, targetColumnId: string | null) {
    setSources(current => current.map((source, index) => index !== sourceIndex ? source : ({
      ...source,
      mappings: source.mappings.map(mapping => mapping.sourceColumnId === sourceColumnId
        ? { ...mapping, targetColumnId }
        : mapping),
    })))
    setPreview(null)
  }

  function buildPreview() {
    const result = appendDatasets({ sources, columns: outputColumns, missingColumnPolicy })
    setPreview(result)
    setError(result.ok ? null : result.errors.map(item => item.message).join(' '))
    setDownloadMessage(null)
  }

  function downloadResult() {
    if (preview === null || !preview.ok) return
    const dataset = {
      columns: preview.dataset.columns.map(column => ({
        id: column.id,
        name: column.name,
        occurrence: 1,
        rawHeader: column.name,
        synthetic: false,
      })),
      rows: preview.dataset.rows.map(row => row as string[]),
    }
    const exported = createExportFile(dataset, undefined, {
      bom: true,
      newline: 'crlf',
      mitigateFormulaLike: true,
      delimiter: ',',
    })
    downloadBytes(exported.bytes, 'appended-dataset.csv', 'text/csv;charset=utf-8')
    setDownloadMessage('Downloaded appended-dataset.csv. Common formula-like values were prefixed where detected; this check cannot guarantee safety in every spreadsheet program.')
  }

  function downloadLineage() {
    if (preview === null || !preview.ok) return
    const bytes = new TextEncoder().encode(JSON.stringify({
      sources: preview.dataset.sources,
      rowOrigins: preview.dataset.rowOrigins,
    }, null, 2))
    downloadBytes(bytes, 'appended-dataset-lineage.json', 'application/json;charset=utf-8')
    setDownloadMessage('Downloaded appended-dataset-lineage.json with source and original-row references.')
  }

  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">Append datasets</h1>
        <p className={PROSE}>Combine rows from multiple CSV files into one derived dataset. Original files are never changed.</p>
      </div>
      <div className={CARD}>
        <h2 className={SECTION_TITLE}>1. Choose source files</h2>
        <label className={FIELD}>
          <span>CSV files (choose two or more)</span>
          <input type="file" accept=".csv,text/csv,text/plain" multiple onChange={loadFiles} disabled={reading} />
        </label>
        <p className={PROSE_SMALL}>Choose up to 20 CSV files (100 MiB combined). Each file is parsed independently with Tabelform's existing CSV import limits and delimiter detection.</p>
        {reading && <p role="status" className={PROSE}>Reading selected files…</p>}
      </div>
      {sources.length > 0 && (
        <>
          <div className={CARD}>
            <h2 className={SECTION_TITLE}>2. Map source columns</h2>
            <p className={PROSE_SMALL}>Matching header names are suggested. Review every mapping; choose Exclude when a source column should not be included.</p>
            <div className="flex flex-col gap-4">
              {sources.map((source, sourceIndex) => (
                <section key={source.dataset.view.id} className="flex flex-col gap-2">
                  <h3 className="font-semibold text-ink">{source.dataset.view.provenance.fileName} · {source.dataset.view.rowCount.toLocaleString('en-US')} {source.dataset.view.rowCount === 1 ? 'row' : 'rows'}</h3>
                  {source.warnings.map((warning, warningIndex) => <p key={warningIndex} role="status" className={PROSE_SMALL}>{warning}</p>)}
                  {source.dataset.view.kinds.map((kind, columnIndex) => (
                    <label key={kind.columnId} className={FIELD}>
                      <span>{source.dataset.view.columns[columnIndex]}</span>
                      <select
                        value={source.mappings.find(mapping => mapping.sourceColumnId === kind.columnId)?.targetColumnId ?? 'exclude'}
                        onChange={event => updateMapping(sourceIndex, kind.columnId, event.currentTarget.value === 'exclude' ? null : event.currentTarget.value)}
                      >
                        <option value="exclude">Exclude this column</option>
                        {outputColumns.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
                      </select>
                    </label>
                  ))}
                </section>
              ))}
            </div>
            <label className={FIELD}>
              <span>Columns missing from a source</span>
              <select value={missingColumnPolicy} onChange={event => { setMissingColumnPolicy(event.currentTarget.value as 'fill-empty' | 'reject'); setPreview(null) }}>
                <option value="fill-empty">Fill with empty cells</option>
                <option value="reject">Reject incomplete mappings</option>
              </select>
            </label>
            <button type="button" className={BTN_PRIMARY} onClick={buildPreview}>Preview appended dataset</button>
          </div>
          {preview?.ok && (
            <div className={CARD}>
              <h2 className={SECTION_TITLE}>3. Append preview</h2>
              <p className={PROSE}> {preview.dataset.sources.length} source files · {preview.dataset.rowCount.toLocaleString('en-US')} resulting rows · {preview.dataset.columns.length} resulting columns</p>
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse text-sm">
                  <thead><tr>{preview.dataset.columns.map(column => <th key={column.id} scope="col" className="border-b border-line px-3 py-2 text-left">{column.name}</th>)}</tr></thead>
                  <tbody>{preview.dataset.rows.slice(0, 10).map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, columnIndex) => <td key={columnIndex} className="border-b border-line px-3 py-2">{cell || '—'}</td>)}</tr>)}</tbody>
                </table>
              </div>
              <p className={PROSE_SMALL}>Showing up to 10 rows. Source-file and original-row lineage is retained for every output row in the companion lineage file. The preview is a derived result; it does not overwrite or persist the inputs.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BTN_PRIMARY} onClick={downloadResult}>Download appended CSV</button>
                <button type="button" className={BTN_SECONDARY} onClick={downloadLineage}>Download row lineage JSON</button>
              </div>
              {downloadMessage !== null && <p role="status" className={PROSE_SMALL}>{downloadMessage}</p>}
            </div>
          )}
        </>
      )}
      {error && <p role="alert" className={ALERT_CARD}>{error}</p>}
    </section>
  )
}
