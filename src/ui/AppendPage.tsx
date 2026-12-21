import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'

import {
  appendDatasets,
  inferAppendColumnTypes,
  suggestAppendPlan,
  type AppendColumnPlan,
  type AppendColumnType,
  type AppendResult,
} from '../core/append/append-datasets.ts'
import { createExportFile } from '../core/export/result.ts'
import { nextRevision } from '../compute/revisions.ts'
import { MAX_FILE_BYTES } from '../core/import/limits.ts'
import { useComputeEngine } from './compute-engine-context'
import type { Column, Dataset } from '../core/types.ts'
import { BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD } from './styles'

interface LoadedDataset {
  name: string
  dataset: Dataset
  warnings: string[]
}

function columnLabel(column: Column): string {
  if (column.synthetic) return 'Unnamed column ' + column.occurrence
  if (column.name === '') return 'Empty header ' + column.occurrence
  return column.occurrence > 1 ? column.name + ' (' + column.occurrence + ')' : column.name
}

function formatCount(value: number): string {
  return value.toLocaleString('en-US')
}

function formatType(value: AppendColumnType | null): string {
  if (value === null) return '—'
  return value === 'unknown' ? 'Unknown (all blank)' : value
}

function typeConflict(left: AppendColumnType | null, right: AppendColumnType | null): boolean {
  return left !== null && right !== null && left !== 'unknown' && right !== 'unknown' && left !== right
}

export function AppendPage() {
  const [left, setLeft] = useState<LoadedDataset | null>(null)
  const [right, setRight] = useState<LoadedDataset | null>(null)
  const [plan, setPlan] = useState<AppendColumnPlan[]>([])
  const [result, setResult] = useState<AppendResult | null>(null)
  const [loadingSide, setLoadingSide] = useState<'left' | 'right' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null)
  const requestRef = useRef(0)
  const engine = useComputeEngine()

  useEffect(() => () => {
    requestRef.current += 1
  }, [])

  const leftColumns = left?.dataset.columns ?? []
  const rightColumns = right?.dataset.columns ?? []
  const leftTypes = useMemo(
    () => left === null ? new Map<string, AppendColumnType>() : inferAppendColumnTypes(left.dataset),
    [left],
  )
  const rightTypes = useMemo(
    () => right === null ? new Map<string, AppendColumnType>() : inferAppendColumnTypes(right.dataset),
    [right],
  )

  const leftPlanUsage = useMemo(() => {
    const usage = new Map<string, number>()
    for (const entry of plan) {
      if (entry.leftColumnId !== null) usage.set(entry.leftColumnId, (usage.get(entry.leftColumnId) ?? 0) + 1)
    }
    return usage
  }, [plan])
  const rightPlanUsage = useMemo(() => {
    const usage = new Map<string, number>()
    for (const entry of plan) {
      if (entry.rightColumnId !== null) usage.set(entry.rightColumnId, (usage.get(entry.rightColumnId) ?? 0) + 1)
    }
    return usage
  }, [plan])

  async function loadFile(side: 'left' | 'right', event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined) return
    const request = ++requestRef.current
    setLoadingSide(side)
    setError(null)
    setDownloadNotice(null)
    setResult(null)
    setPlan([])
    if (side === 'left') setLeft(null)
    else setRight(null)
    if (file.size > MAX_FILE_BYTES) {
      setError(file.name + ': The file is larger than the 50 MiB limit. Split it and try again; nothing was imported.')
      setLoadingSide(null)
      return
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (request !== requestRef.current) return
      const imported = await engine.import({
        revision: nextRevision(),
        bytes,
        settings: { encoding: 'utf-8', headerRecordIndex: 1 },
      })
      if (request !== requestRef.current) return
      if (!imported.ok) {
        setError(file.name + ': ' + imported.errors.map((item) => item.message).join(' '))
        return
      }
      const loaded = { name: file.name, dataset: imported.dataset, warnings: imported.warnings.map((warning) => warning.message) }
      if (side === 'left') {
        setLeft(loaded)
        if (right !== null) setPlan(suggestAppendPlan(loaded.dataset, right.dataset))
      } else {
        setRight(loaded)
        if (left !== null) setPlan(suggestAppendPlan(left.dataset, loaded.dataset))
      }
    } catch (cause) {
      if (request === requestRef.current) {
        setError(cause instanceof Error ? cause.message : 'The selected CSV file could not be read.')
      }
    } finally {
      if (request === requestRef.current) setLoadingSide(null)
    }
  }

  function updatePlan<K extends keyof AppendColumnPlan>(index: number, field: K, value: AppendColumnPlan[K]) {
    setPlan((current) => current.map((entry, entryIndex) => (
      entryIndex === index ? { ...entry, [field]: value } : entry
    )))
    setResult(null)
    setError(null)
    setDownloadNotice(null)
  }

  function addPlanRow() {
    setPlan((current) => [...current, { leftColumnId: null, rightColumnId: null, outputName: '' }])
    setResult(null)
    setError(null)
  }

  function removePlanRow(index: number) {
    setPlan((current) => current.filter((_, entryIndex) => entryIndex !== index))
    setResult(null)
    setError(null)
  }

  function runAppend() {
    if (left === null || right === null) return
    const appended = appendDatasets(left.dataset, right.dataset, {
      columnPlan: plan,
      leftSourceName: left.name,
      rightSourceName: right.name,
    })
    setResult(appended)
    setError(appended.ok ? null : appended.errors.map((item) => item.message).join(' '))
    setDownloadNotice(null)
  }

  function downloadCombinedCsv() {
    if (result === null || !result.ok) return
    const exported = createExportFile(result.dataset, undefined, {
      bom: true,
      newline: 'crlf',
      mitigateFormulaLike: true,
      delimiter: ',',
    })
    const blob = new Blob([exported.bytes], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'combined-dataset.csv'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setDownloadNotice(
      exported.mitigatedCount > 0
        ? 'CSV exported. ' + formatCount(exported.mitigatedCount) + ' formula-like values were protected.'
        : 'CSV exported with formula-like value protection enabled.',
    )
  }

  const canEditPlan = left !== null && right !== null
  const previewColumns = result?.ok ? result.dataset.columns.slice(0, 20) : []
  const previewRows = result?.ok ? result.dataset.rows.slice(0, 100) : []

  return (
    <section className="flex max-w-6xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Append datasets</h1>
        <p className="max-w-3xl text-sm text-ink-muted">
          Combine rows from two CSV files into one derived dataset. Review the column mapping and inferred
          types first; unmatched columns remain in the output and receive blank values from the other source.
        </p>
      </header>

      <section className={CARD} aria-labelledby="append-files-heading">
        <h2 id="append-files-heading" className="mb-3 text-lg font-semibold text-ink">Choose the two datasets</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="flex flex-col gap-2 text-sm font-medium text-ink">
            Left dataset (first rows)
            <input type="file" accept=".csv,text/csv" className={FIELD} disabled={loadingSide !== null} onChange={(event) => void loadFile('left', event)} />
            {left === null ? <span className="text-xs font-normal text-ink-muted">Choose the first CSV file.</span> : (
              <span className="text-xs font-normal text-ink-muted">{left.name} · {formatCount(left.dataset.rows.length)} rows · {formatCount(left.dataset.columns.length)} columns</span>
            )}
            {left?.warnings.map((warning, index) => <span key={index} className="text-xs font-normal text-warning">{warning}</span>)}
          </label>
          <label className="flex flex-col gap-2 text-sm font-medium text-ink">
            Right dataset (rows appended after left)
            <input type="file" accept=".csv,text/csv" className={FIELD} disabled={loadingSide !== null} onChange={(event) => void loadFile('right', event)} />
            {right === null ? <span className="text-xs font-normal text-ink-muted">Choose the second CSV file.</span> : (
              <span className="text-xs font-normal text-ink-muted">{right.name} · {formatCount(right.dataset.rows.length)} rows · {formatCount(right.dataset.columns.length)} columns</span>
            )}
            {right?.warnings.map((warning, index) => <span key={index} className="text-xs font-normal text-warning">{warning}</span>)}
          </label>
        </div>
        {loadingSide !== null && <p role="status" className="mt-3 text-sm text-ink-muted">Reading the {loadingSide} dataset…</p>}
      </section>

      {canEditPlan && (
        <section className={CARD} aria-labelledby="append-plan-heading">
          <h2 id="append-plan-heading" className="text-lg font-semibold text-ink">Review the column mapping</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Exact header name and occurrence pairs are suggested automatically. You can map differently named columns,
            keep columns separate, or rename an output column. Every input column must appear exactly once.
          </p>
          <div className="mt-3 flex flex-col gap-3">
            {plan.map((entry, index) => {
              const leftType = entry.leftColumnId === null ? null : leftTypes.get(entry.leftColumnId) ?? 'unknown'
              const rightType = entry.rightColumnId === null ? null : rightTypes.get(entry.rightColumnId) ?? 'unknown'
              const conflict = typeConflict(leftType, rightType)
              return (
                <fieldset key={index} className="grid gap-2 rounded-md border border-line p-3 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
                  <legend className="px-1 text-xs font-semibold text-ink-muted">Output column {index + 1}</legend>
                  <label className="flex flex-col gap-1 text-sm">Left input
                    <select className={FIELD} value={entry.leftColumnId ?? ''} onChange={(event) => updatePlan(index, 'leftColumnId', event.target.value === '' ? null : event.target.value)}>
                      <option value="">Not mapped</option>
                      {leftColumns.map((column) => <option key={column.id} value={column.id} disabled={(leftPlanUsage.get(column.id) ?? 0) > (entry.leftColumnId === column.id ? 1 : 0)}>{columnLabel(column)}</option>)}
                    </select>
                    <span className="text-xs text-ink-muted">Type: {formatType(leftType)}</span>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">Right input
                    <select className={FIELD} value={entry.rightColumnId ?? ''} onChange={(event) => updatePlan(index, 'rightColumnId', event.target.value === '' ? null : event.target.value)}>
                      <option value="">Not mapped</option>
                      {rightColumns.map((column) => <option key={column.id} value={column.id} disabled={(rightPlanUsage.get(column.id) ?? 0) > (entry.rightColumnId === column.id ? 1 : 0)}>{columnLabel(column)}</option>)}
                    </select>
                    <span className="text-xs text-ink-muted">Type: {formatType(rightType)}</span>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">Output name
                    <input className={FIELD} value={entry.outputName} onChange={(event) => updatePlan(index, 'outputName', event.target.value)} />
                    <span className={conflict ? 'text-xs text-danger' : 'text-xs text-ink-muted'}>
                      {conflict ? 'Type conflict — keep separate or choose compatible columns.' : leftType === null || rightType === null ? 'Single-source column' : 'Types compatible'}
                    </span>
                  </label>
                  <div className="flex items-end">
                    <button type="button" className={BTN_SECONDARY} onClick={() => removePlanRow(index)}>Remove</button>
                  </div>
                </fieldset>
              )
            })}
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className={BTN_SECONDARY} onClick={addPlanRow}>Add output column</button>
              <button type="button" className={BTN_PRIMARY} disabled={plan.length === 0 || loadingSide !== null} onClick={runAppend}>Preview append</button>
            </div>
          </div>
          <p className="mt-3 text-xs text-ink-muted">
            Values remain strings; type checks prevent incompatible columns from being merged but do not coerce values.
            Rows are appended in left-then-right order. No input dataset is overwritten.
          </p>
        </section>
      )}

      {error !== null && <p role="alert" className="rounded-md border border-danger-border bg-danger-bg p-3 text-sm text-danger">{error}</p>}

      {result?.ok && (
        <>
          <section role="status" aria-label="Append summary" className={CARD}>
            <h2 className="text-lg font-semibold text-ink">Append preview</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {Object.entries(result.summary).map(([label, value]) => (
                <div key={label} className="rounded-md border border-line bg-surface p-3">
                  <dt className="text-xs capitalize text-ink-muted">{label.replaceAll(/([A-Z])/g, ' $1')}</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums text-ink">{formatCount(value)}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className={BTN_PRIMARY} onClick={downloadCombinedCsv}>Download combined CSV</button>
              <span className="text-xs text-ink-muted">Formula-like values are protected during CSV export.</span>
            </div>
            {downloadNotice !== null && <p role="status" className="mt-2 text-sm text-ink-muted">{downloadNotice}</p>}
          </section>

          <section className={CARD} aria-labelledby="append-schema-heading">
            <h2 id="append-schema-heading" className="text-lg font-semibold text-ink">Output schema</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead><tr className="border-b border-line text-xs text-ink-muted"><th className="p-2">Column</th><th className="p-2">Left type</th><th className="p-2">Right type</th><th className="p-2">Output type</th></tr></thead>
                <tbody>{result.columnTypes.slice(0, 100).map((item) => (
                  <tr key={item.outputColumnId} className="border-b border-line last:border-0">
                    <td className="p-2">{item.outputName || '(empty header)'}</td>
                    <td className="p-2">{formatType(item.leftType)}</td>
                    <td className="p-2">{formatType(item.rightType)}</td>
                    <td className="p-2">{formatType(item.resultType)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            {result.columnTypes.length > 100 && <p className="mt-2 text-xs text-ink-muted">Showing the first 100 output columns.</p>}
          </section>

          <section className={CARD} aria-labelledby="append-rows-heading">
            <h2 id="append-rows-heading" className="text-lg font-semibold text-ink">Combined rows</h2>
            <p className="mt-1 text-xs text-ink-muted">Previewing the first {formatCount(previewRows.length)} of {formatCount(result.dataset.rows.length)} rows and the first {formatCount(previewColumns.length)} of {formatCount(result.dataset.columns.length)} columns. Source lineage is shown beside each row.</p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead><tr className="border-b border-line text-xs text-ink-muted"><th className="p-2">Source file</th><th className="p-2">Source row</th>{previewColumns.map((column) => <th key={column.id} className="p-2">{columnLabel(column)}</th>)}</tr></thead>
                <tbody>{previewRows.map((row, index) => {
                  const source = result.rowSources[index]!
                  return (
                    <tr key={source.sourceSide + ':' + source.sourceRow} className="border-b border-line last:border-0">
                      <td className="p-2">{source.sourceName}</td><td className="p-2 tabular-nums">{formatCount(source.sourceRow)}</td>
                      {previewColumns.map((column, columnIndex) => <td key={column.id} className="max-w-64 truncate p-2">{row[columnIndex] === '' ? '—' : row[columnIndex]}</td>)}
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </section>
  )
}
