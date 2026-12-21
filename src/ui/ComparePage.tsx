import { useState, type ChangeEvent } from 'react'

import { compareDatasets, type ComparisonKeyMapping, type DatasetComparisonResult, type KeyNormalization } from '../core/compare/compare-datasets.ts'
import { importCsv } from '../core/import/import-csv.ts'
import { MAX_FILE_BYTES } from '../core/import/limits.ts'
import type { Column, Dataset } from '../core/types.ts'
import { BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD, LINK } from './styles'

interface LoadedDataset {
  name: string
  dataset: Dataset
}

function selectableColumns(dataset: Dataset | null): Column[] {
  return dataset?.columns.filter((column) => !column.synthetic && column.name.trim() !== '') ?? []
}

function columnLabel(column: Pick<Column, 'name' | 'occurrence'>): string {
  return column.occurrence > 1 ? column.name + ' (' + column.occurrence + ')' : column.name
}

function count(value: number): string {
  return value.toLocaleString('en-US')
}

function keyLabel(values: readonly string[]): string {
  return values.map((value) => value === '' ? '(blank)' : value).join(' · ')
}

export function ComparePage() {
  const [left, setLeft] = useState<LoadedDataset | null>(null)
  const [right, setRight] = useState<LoadedDataset | null>(null)
  const [keyMappings, setKeyMappings] = useState<ComparisonKeyMapping[]>([])
  const [normalization, setNormalization] = useState<KeyNormalization>('exact')
  const [comparison, setComparison] = useState<DatasetComparisonResult | null>(null)
  const [loadingSide, setLoadingSide] = useState<'left' | 'right' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const leftColumns = selectableColumns(left?.dataset ?? null)
  const rightColumns = selectableColumns(right?.dataset ?? null)

  async function loadFile(side: 'left' | 'right', event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined) return
    setLoadingSide(side)
    setError(null)
    setComparison(null)
    setKeyMappings([])
    if (side === 'left') setLeft(null)
    else setRight(null)
    if (file.size > MAX_FILE_BYTES) {
      setError(file.name + ': The file is larger than the 50 MiB limit. Split it and try again; nothing was imported.')
      setLoadingSide(null)
      return
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const imported = importCsv(bytes)
      if (!imported.ok) {
        setError(file.name + ': ' + imported.errors.map((item) => item.message).join(' '))
        return
      }
      const loaded = { name: file.name, dataset: imported.dataset }
      if (side === 'left') {
        setLeft(loaded)
        if (right !== null) {
          const leftKey = selectableColumns(loaded.dataset)[0]
          const rightKey = selectableColumns(right.dataset)[0]
          if (leftKey !== undefined && rightKey !== undefined) setKeyMappings([{ leftColumnId: leftKey.id, rightColumnId: rightKey.id }])
        }
      } else {
        setRight(loaded)
        if (left !== null) {
          const leftKey = selectableColumns(left.dataset)[0]
          const rightKey = selectableColumns(loaded.dataset)[0]
          if (leftKey !== undefined && rightKey !== undefined) setKeyMappings([{ leftColumnId: leftKey.id, rightColumnId: rightKey.id }])
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The selected CSV file could not be read.')
    } finally {
      setLoadingSide(null)
    }
  }

  function updateMapping(index: number, side: 'leftColumnId' | 'rightColumnId', value: string) {
    setKeyMappings((current) => current.map((mapping, mappingIndex) => (
      mappingIndex === index ? { ...mapping, [side]: value } : mapping
    )))
    setComparison(null)
    setError(null)
  }

  function addKeyPair() {
    const usedLeft = new Set(keyMappings.map((mapping) => mapping.leftColumnId))
    const usedRight = new Set(keyMappings.map((mapping) => mapping.rightColumnId))
    const leftKey = leftColumns.find((column) => !usedLeft.has(column.id))
    const rightKey = rightColumns.find((column) => !usedRight.has(column.id))
    if (leftKey === undefined || rightKey === undefined) return
    setKeyMappings((current) => [...current, { leftColumnId: leftKey.id, rightColumnId: rightKey.id }])
    setComparison(null)
    setError(null)
  }

  function runComparison() {
    if (left === null || right === null) return
    const result = compareDatasets(left.dataset, right.dataset, {
      keyMappings,
      keyNormalization: normalization,
    })
    setComparison(result)
    setError(result.ok ? null : result.errors.map((item) => item.message).join(' '))
  }

  const canAddKeyPair = keyMappings.length < 16 && leftColumns.some((column) => !keyMappings.some((mapping) => mapping.leftColumnId === column.id))
    && rightColumns.some((column) => !keyMappings.some((mapping) => mapping.rightColumnId === column.id))

  return (
    <section className="flex max-w-6xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Compare datasets</h1>
        <p className="max-w-3xl text-sm text-ink-muted">
          Compare two CSV files by an explicit one-column or composite key. Tabelform reports changed,
          added and removed records, schema differences, and rows whose identity is ambiguous.
        </p>
      </header>

      <section className={CARD} aria-labelledby="comparison-files-heading">
        <h2 id="comparison-files-heading" className="mb-3 text-lg font-semibold text-ink">Choose the two datasets</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="flex flex-col gap-2 text-sm font-medium text-ink">
            Left dataset (baseline)
            <input
              type="file"
              accept=".csv,text/csv"
              className={FIELD}
              disabled={loadingSide !== null}
              onChange={(event) => void loadFile('left', event)}
            />
            {left === null ? (
              <span className="text-xs font-normal text-ink-muted">Choose the earlier or baseline CSV.</span>
            ) : (
              <span className="text-xs font-normal text-ink-muted">{left.name} · {count(left.dataset.rows.length)} rows · {count(left.dataset.columns.length)} columns</span>
            )}
          </label>
          <label className="flex flex-col gap-2 text-sm font-medium text-ink">
            Right dataset (new version)
            <input
              type="file"
              accept=".csv,text/csv"
              className={FIELD}
              disabled={loadingSide !== null}
              onChange={(event) => void loadFile('right', event)}
            />
            {right === null ? (
              <span className="text-xs font-normal text-ink-muted">Choose the newer CSV to compare against the baseline.</span>
            ) : (
              <span className="text-xs font-normal text-ink-muted">{right.name} · {count(right.dataset.rows.length)} rows · {count(right.dataset.columns.length)} columns</span>
            )}
          </label>
        </div>
        {loadingSide !== null && <p role="status" className="mt-3 text-sm text-ink-muted">Reading the {loadingSide} dataset…</p>}
      </section>

      {left !== null && right !== null && (
        <section className={CARD} aria-labelledby="comparison-keys-heading">
          <h2 id="comparison-keys-heading" className="text-lg font-semibold text-ink">Choose matching key columns</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Pair columns that identify the same record. The first named columns are preselected as a suggestion; verify that they identify records correctly. Add multiple pairs for a composite key. Columns are matched by their selected mapping, not by position.
          </p>
          {(leftColumns.length === 0 || rightColumns.length === 0) && <p role="alert" className="mt-3 text-sm text-danger">Each dataset needs at least one named, non-synthetic column to use as a comparison key.</p>}
          <div className="mt-3 flex flex-col gap-3">
            {keyMappings.map((mapping, index) => {
              const usedLeft = new Set(keyMappings.filter((_, other) => other !== index).map((item) => item.leftColumnId))
              const usedRight = new Set(keyMappings.filter((_, other) => other !== index).map((item) => item.rightColumnId))
              return (
                <fieldset key={mapping.leftColumnId + ':' + mapping.rightColumnId} className="grid gap-2 rounded-md border border-line p-3 md:grid-cols-[1fr_1fr_auto]">
                  <legend className="px-1 text-xs font-semibold text-ink-muted">Key pair {index + 1}</legend>
                  <label className="flex flex-col gap-1 text-sm">Left key column
                    <select className={FIELD} value={mapping.leftColumnId} onChange={(event) => updateMapping(index, 'leftColumnId', event.target.value)}>
                      {leftColumns.map((column) => <option key={column.id} value={column.id} disabled={usedLeft.has(column.id)}>{columnLabel(column)}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">Right key column
                    <select className={FIELD} value={mapping.rightColumnId} onChange={(event) => updateMapping(index, 'rightColumnId', event.target.value)}>
                      {rightColumns.map((column) => <option key={column.id} value={column.id} disabled={usedRight.has(column.id)}>{columnLabel(column)}</option>)}
                    </select>
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      className={BTN_SECONDARY}
                      disabled={keyMappings.length === 1}
                      onClick={() => { setKeyMappings((current) => current.filter((_, itemIndex) => itemIndex !== index)); setComparison(null); setError(null) }}
                    >Remove pair</button>
                  </div>
                </fieldset>
              )
            })}
            <div className="flex flex-wrap items-end gap-3">
              <button type="button" className={BTN_SECONDARY} disabled={!canAddKeyPair} onClick={addKeyPair}>Add key pair</button>
              {keyMappings.length === 16 && <span className="text-xs text-ink-muted">Maximum 16 key pairs.</span>}
              <label className="flex min-w-56 flex-col gap-1 text-sm">Key normalization
                <select className={FIELD} value={normalization} onChange={(event) => { setNormalization(event.target.value as KeyNormalization); setComparison(null); setError(null) }}>
                  <option value="exact">Exact (case-sensitive)</option>
                  <option value="trim">Trim surrounding whitespace</option>
                  <option value="trim-case-insensitive">Trim + case-insensitive (en-US)</option>
                </select>
              </label>
              <button type="button" className={BTN_PRIMARY} disabled={keyMappings.length === 0 || loadingSide !== null} onClick={runComparison}>Compare datasets</button>
            </div>
          </div>
          <p className="mt-3 text-xs text-ink-muted">
            Empty or whitespace-only key components and duplicate keys are never paired automatically. Those rows are reported as ambiguous.
            Exact matching is the default; whitespace and case are changed only when you select a normalization mode.
          </p>
        </section>
      )}

      {error !== null && <p role="alert" className="rounded-md border border-danger-border bg-danger-bg p-3 text-sm text-danger">{error}</p>}

      {comparison?.ok && (
        <>
          <section role="status" aria-label="Comparison summary" className={CARD}>
            <h2 className="text-lg font-semibold text-ink">Comparison summary</h2>
            <p className="mt-1 text-xs text-ink-muted">Key matching: {comparison.keyNormalization.replaceAll('-', ' ')} · Source rows are 1-based data-record positions.</p>
            <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {Object.entries(comparison.counts).map(([label, value]) => (
                <div key={label} className="rounded-md border border-line bg-surface p-3">
                  <dt className="text-xs capitalize text-ink-muted">{label.replaceAll(/([A-Z])/g, ' $1')}</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums text-ink">{count(value)}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className={CARD} aria-labelledby="comparison-schema-heading">
            <h2 id="comparison-schema-heading" className="text-lg font-semibold text-ink">Structural differences</h2>
            <div className="mt-3 grid gap-4 md:grid-cols-3">
              <div>
                <h3 className="text-sm font-semibold text-ink">Added columns ({count(comparison.counts.addedColumns)})</h3>
                {comparison.addedColumns.length === 0 ? <p className="mt-1 text-sm text-ink-muted">None</p> : (
                  <ul className="mt-1 list-disc pl-5 text-sm text-ink">{comparison.addedColumns.map((column) => <li key={column.name + ':' + column.occurrence}>{columnLabel(column)}</li>)}</ul>
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold text-ink">Removed columns ({count(comparison.counts.removedColumns)})</h3>
                {comparison.removedColumns.length === 0 ? <p className="mt-1 text-sm text-ink-muted">None</p> : (
                  <ul className="mt-1 list-disc pl-5 text-sm text-ink">{comparison.removedColumns.map((column) => <li key={column.name + ':' + column.occurrence}>{columnLabel({ ...column, id: String(index), rawHeader: column.name, synthetic: false })}</li>)}</ul>
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold text-ink">Changed columns ({count(comparison.counts.changedColumns)})</h3>
                {comparison.changedColumns.length === 0 ? <p className="mt-1 text-sm text-ink-muted">None</p> : (
                  <ul className="mt-1 list-disc pl-5 text-sm text-ink">{comparison.changedColumns.map((column) => <li key={column.name + ':' + column.occurrence}>{columnLabel({ ...column, id: String(index), rawHeader: column.name, synthetic: false })} · {count(column.changedCells)} changed cells</li>)}</ul>
                )}
              </div>
            </div>
            {(comparison.truncated.addedColumns || comparison.truncated.removedColumns || comparison.truncated.changedColumns) && (
              <p className="mt-2 text-xs text-ink-muted">Some column samples are omitted; totals above remain exact.</p>
            )}
          </section>

          <section className={CARD} aria-labelledby="comparison-changes-heading">
            <h2 id="comparison-changes-heading" className="text-lg font-semibold text-ink">Changed cell samples ({count(comparison.counts.changedCells)} total)</h2>
            {comparison.changedCells.length === 0 ? <p className="mt-2 text-sm text-ink-muted">No changed cells in uniquely matched records.</p> : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead><tr className="border-b border-line text-xs text-ink-muted"><th className="p-2">Key</th><th className="p-2">Left row</th><th className="p-2">Right row</th><th className="p-2">Column</th><th className="p-2">Baseline</th><th className="p-2">New value</th></tr></thead>
                  <tbody>{comparison.changedCells.map((cell, index) => (
                    <tr key={index} className="border-b border-line last:border-0">
                      <td className="p-2">{keyLabel(cell.keyValues)}</td><td className="p-2 tabular-nums">{count(cell.leftRowSource)}</td><td className="p-2 tabular-nums">{count(cell.rightRowSource)}</td>
                      <td className="p-2">{cell.columnName} ({cell.occurrence})</td><td className="max-w-64 truncate p-2">{cell.leftValue}</td><td className="max-w-64 truncate p-2">{cell.rightValue}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {comparison.truncated.changedCells && <p className="mt-2 text-xs text-ink-muted">Showing the first {count(comparison.changedCells.length)} changed cells; the total count is exact.</p>}
          </section>

          <section className={CARD} aria-labelledby="comparison-records-heading">
            <h2 id="comparison-records-heading" className="text-lg font-semibold text-ink">Record differences</h2>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">Changed records ({count(comparison.counts.changedRecords)})</h3>
                {comparison.changedRecords.length === 0 ? <p className="mt-1 text-sm text-ink-muted">None</p> : (
                  <ul className="mt-1 list-disc pl-5 text-sm text-ink">{comparison.changedRecords.map((record, index) => <li key={index}>{keyLabel(record.keyValues)} · rows {record.leftRowSource}/{record.rightRowSource} · {record.changedColumnCount} changed columns</li>)}</ul>
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold text-ink">Added records ({count(comparison.counts.addedRecords)})</h3>
                {comparison.addedRecords.length === 0 ? <p className="mt-1 text-sm text-ink-muted">None</p> : (
                  <ul className="mt-1 list-disc pl-5 text-sm text-ink">{comparison.addedRecords.map((record, index) => <li key={index}>Right row {record.rowSource} · {keyLabel(record.keyValues)}</li>)}</ul>
                )}
                <h3 className="mt-4 text-sm font-semibold text-ink">Removed records ({count(comparison.counts.removedRecords)})</h3>
                {comparison.removedRecords.length === 0 ? <p className="mt-1 text-sm text-ink-muted">None</p> : (
                  <ul className="mt-1 list-disc pl-5 text-sm text-ink">{comparison.removedRecords.map((record, index) => <li key={index}>Left row {record.rowSource} · {keyLabel(record.keyValues)}</li>)}</ul>
                )}
              </div>
            </div>
            {(comparison.truncated.changedRecords || comparison.truncated.addedRecords || comparison.truncated.removedRecords) && (
              <p className="mt-2 text-xs text-ink-muted">Some record samples are omitted; totals remain exact.</p>
            )}
          </section>

          <section className={CARD} aria-labelledby="comparison-ambiguous-heading">
            <h2 id="comparison-ambiguous-heading" className="text-lg font-semibold text-ink">Ambiguous identity ({count(comparison.counts.ambiguousRecords)} rows)</h2>
            <p className="mt-1 text-sm text-ink-muted">
              These rows were not classified as added, removed or changed because a key component was blank or a key was duplicated.
            </p>
            {comparison.ambiguousRecords.length === 0 ? <p className="mt-2 text-sm text-ink-muted">No ambiguous rows.</p> : (
              <ul className="mt-2 list-disc pl-5 text-sm text-ink">{comparison.ambiguousRecords.map((row, index) => <li key={index}>{row.side === 'left' ? 'Left' : 'Right'} row {row.rowSource} · {row.reason.replace('-', ' ')} · {keyLabel(row.keyValues)}</li>)}</ul>
            )}
            {comparison.duplicateKeyGroups.length > 0 && (
              <>
                <h3 className="mt-4 text-sm font-semibold text-ink">Duplicate key groups ({count(comparison.counts.duplicateKeyGroups)})</h3>
                <ul className="mt-1 list-disc pl-5 text-sm text-ink">{comparison.duplicateKeyGroups.map((group, index) => <li key={index}>{keyLabel(group.keyValues)} · left {group.leftCount} · right {group.rightCount}</li>)}</ul>
              </>
            )}
            {comparison.truncated.ambiguousRecords || comparison.truncated.duplicateKeyGroups ? (
              <p className="mt-2 text-xs text-ink-muted">Showing bounded samples only. All ambiguity totals are exact; ambiguous rows are never auto-paired.</p>
            ) : null}
          </section>
        </>
      )}

      <p className="text-sm text-ink-muted"><a href="https://github.com/john-nelsongreat/tabelform#readme" className={LINK}>Read the Tabelform documentation</a></p>
    </section>
  )
}
