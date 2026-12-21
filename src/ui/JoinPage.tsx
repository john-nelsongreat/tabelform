import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'

import { createExportFile } from '../core/export/result.ts'
import { MAX_FILE_BYTES } from '../core/import/limits.ts'
import {
  analyzeJoin,
  joinDatasets,
  suggestJoinKeyMappings,
  type JoinAnalysisResult,
  type JoinKeyMapping,
  type JoinKeyNormalization,
  type JoinOptions,
  type JoinResult,
  type JoinType,
} from '../core/join/join-datasets.ts'
import type { Column, Dataset } from '../core/types.ts'
import { nextRevision } from '../compute/revisions.ts'
import { BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD } from './styles'
import { useComputeEngine } from './compute/compute-engine-context'
import { downloadBytes } from './download'

interface LoadedDataset {
  name: string
  dataset: Dataset
  warnings: string[]
}

interface RenameTarget {
  id: string
  label: string
  defaultName: string
}

function columnLabel(column: Column): string {
  if (column.synthetic) return 'Unnamed column ' + column.occurrence
  if (column.name === '') return 'Empty header ' + column.occurrence
  return column.occurrence > 1 ? column.name + ' (' + column.occurrence + ')' : column.name
}

function formatCount(value: number): string {
  return value.toLocaleString('en-US')
}

function cardinalityLabel(value: string): string {
  switch (value) {
    case 'one-to-one': return 'One-to-one'
    case 'one-to-many': return 'One-to-many'
    case 'many-to-one': return 'Many-to-one'
    case 'many-to-many': return 'Many-to-many'
    default: return 'Mixed one-to-many and many-to-one'
  }
}

export function JoinPage() {
  const [left, setLeft] = useState<LoadedDataset | null>(null)
  const [right, setRight] = useState<LoadedDataset | null>(null)
  const [keyMappings, setKeyMappings] = useState<JoinKeyMapping[]>([])
  const [joinType, setJoinType] = useState<JoinType>('inner')
  const [normalization, setNormalization] = useState<JoinKeyNormalization>('exact')
  const [leftSuffix, setLeftSuffix] = useState('_left')
  const [rightSuffix, setRightSuffix] = useState('_right')
  const [columnNameOverrides, setColumnNameOverrides] = useState<Record<string, string>>({})
  const [analysis, setAnalysis] = useState<JoinAnalysisResult | null>(null)
  const [result, setResult] = useState<JoinResult | null>(null)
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
  const leftUsed = useMemo(() => new Set(keyMappings.map((mapping) => mapping.leftColumnId)), [keyMappings])
  const rightUsed = useMemo(() => new Set(keyMappings.map((mapping) => mapping.rightColumnId)), [keyMappings])
  const renameTargets = useMemo<RenameTarget[]>(() => {
    if (left === null || right === null) return []
    const leftNames = new Set(rightColumns.filter((column) => !column.synthetic && column.name !== '').map((column) => column.name))
    const rightNames = new Set(leftColumns.filter((column) => !column.synthetic && column.name !== '').map((column) => column.name))
    return [
      ...leftColumns.filter((column) => !column.synthetic && column.name !== '' && leftNames.has(column.name)).map((column) => ({
        id: 'left:' + column.id,
        label: 'Left · ' + columnLabel(column),
        defaultName: column.name + leftSuffix,
      })),
      ...rightColumns.filter((column) => !column.synthetic && column.name !== '' && rightNames.has(column.name)).map((column) => ({
        id: 'right:' + column.id,
        label: 'Right · ' + columnLabel(column),
        defaultName: column.name + rightSuffix,
      })),
    ]
  }, [left, right, leftColumns, rightColumns, leftSuffix, rightSuffix])

  function clearJoinState() {
    setAnalysis(null)
    setResult(null)
    setError(null)
    setDownloadNotice(null)
  }

  async function loadFile(side: 'left' | 'right', event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined) return
    const request = ++requestRef.current
    setLoadingSide(side)
    setError(null)
    setAnalysis(null)
    setResult(null)
    setDownloadNotice(null)
    setKeyMappings([])
    setColumnNameOverrides({})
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
        if (right !== null) setKeyMappings(suggestJoinKeyMappings(loaded.dataset, right.dataset))
      } else {
        setRight(loaded)
        if (left !== null) setKeyMappings(suggestJoinKeyMappings(left.dataset, loaded.dataset))
      }
    } catch (cause) {
      if (request === requestRef.current) {
        setError(cause instanceof Error ? cause.message : 'The selected CSV file could not be read.')
      }
    } finally {
      if (request === requestRef.current) setLoadingSide(null)
    }
  }

  function updateKeyMapping(index: number, side: 'left' | 'right', value: string) {
    setKeyMappings((current) => current.map((mapping, mappingIndex) => (
      mappingIndex === index
        ? side === 'left' ? { ...mapping, leftColumnId: value } : { ...mapping, rightColumnId: value }
        : mapping
    )))
    clearJoinState()
  }

  function addKeyMapping() {
    const leftColumn = leftColumns.find((column) => !column.synthetic && !leftUsed.has(column.id))
    const rightColumn = rightColumns.find((column) => !column.synthetic && !rightUsed.has(column.id))
    if (leftColumn === undefined || rightColumn === undefined) return
    setKeyMappings((current) => [...current, { leftColumnId: leftColumn.id, rightColumnId: rightColumn.id }])
    clearJoinState()
  }

  function removeKeyMapping(index: number) {
    setKeyMappings((current) => current.filter((_, mappingIndex) => mappingIndex !== index))
    clearJoinState()
  }

  function options(): JoinOptions {
    return {
      joinType,
      keyMappings,
      keyNormalization: normalization,
      leftSuffix,
      rightSuffix,
      columnNameOverrides,
    }
  }

  function runAnalysis() {
    if (left === null || right === null) return
    const next = analyzeJoin(left.dataset, right.dataset, options())
    setAnalysis(next)
    setResult(null)
    setError(null)
    setDownloadNotice(null)
  }

  function buildJoinPreview() {
    if (left === null || right === null || analysis === null || !analysis.ok) return
    const next = joinDatasets(left.dataset, right.dataset, options())
    setResult(next)
    setError(next.ok ? null : next.errors.map((item) => item.message).join(' '))
    setDownloadNotice(null)
  }

  function downloadJoinLineage() {
    if (result === null || !result.ok || left === null || right === null) return
    const bytes = new TextEncoder().encode(JSON.stringify({
      joinType: result.preview.joinType,
      leftSource: { fileName: left.name, datasetRows: left.dataset.rows.length },
      rightSource: { fileName: right.name, datasetRows: right.dataset.rows.length },
      rowSources: result.rowSources,
    }, null, 2))
    downloadBytes(bytes, 'joined-dataset-lineage.json', 'application/json;charset=utf-8')
    setDownloadNotice('Downloaded joined-dataset-lineage.json with left/right source-row references.')
  }

  function downloadJoinedCsv() {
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
    anchor.download = 'joined-dataset.csv'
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

  const canConfigure = left !== null && right !== null
  const availableLeft = leftColumns.filter((column) => !column.synthetic && column.name.trim() !== '')
  const availableRight = rightColumns.filter((column) => !column.synthetic && column.name.trim() !== '')
  const previewColumns = result?.ok ? result.dataset.columns.slice(0, 20) : []
  const previewRows = result?.ok ? result.dataset.rows.slice(0, 100) : []

  return (
    <section className="flex max-w-6xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Join datasets</h1>
        <p className="max-w-3xl text-sm text-ink-muted">
          Combine related rows from two CSV files using one or more explicit key columns. Analyze duplicate keys,
          unmatched rows and row multiplication before building a new joined dataset; neither source is modified.
        </p>
      </header>

      <section className={CARD} aria-labelledby="join-files-heading">
        <h2 id="join-files-heading" className="mb-3 text-lg font-semibold text-ink">Choose the two datasets</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="flex flex-col gap-2 text-sm font-medium text-ink">
            Left dataset
            <input type="file" accept=".csv,text/csv" className={FIELD} disabled={loadingSide !== null} onChange={(event) => void loadFile('left', event)} />
            {left === null ? <span className="text-xs font-normal text-ink-muted">Choose the first CSV file.</span> : (
              <span className="text-xs font-normal text-ink-muted">{left.name} · {formatCount(left.dataset.rows.length)} rows · {formatCount(left.dataset.columns.length)} columns</span>
            )}
            {left?.warnings.map((warning, index) => <span key={index} className="text-xs font-normal text-warning">{warning}</span>)}
          </label>
          <label className="flex flex-col gap-2 text-sm font-medium text-ink">
            Right dataset
            <input type="file" accept=".csv,text/csv" className={FIELD} disabled={loadingSide !== null} onChange={(event) => void loadFile('right', event)} />
            {right === null ? <span className="text-xs font-normal text-ink-muted">Choose the second CSV file.</span> : (
              <span className="text-xs font-normal text-ink-muted">{right.name} · {formatCount(right.dataset.rows.length)} rows · {formatCount(right.dataset.columns.length)} columns</span>
            )}
            {right?.warnings.map((warning, index) => <span key={index} className="text-xs font-normal text-warning">{warning}</span>)}
          </label>
        </div>
        {loadingSide !== null && <p role="status" className="mt-3 text-sm text-ink-muted">Reading the {loadingSide} dataset in the compute Worker…</p>}
      </section>

      {canConfigure && (
        <>
          <section className={CARD} aria-labelledby="join-options-heading">
            <h2 id="join-options-heading" className="text-lg font-semibold text-ink">Configure the join</h2>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-medium text-ink">
                Join type
                <select className={FIELD} value={joinType} onChange={(event) => { setJoinType(event.target.value as JoinType); clearJoinState() }}>
                  <option value="inner">Inner — matched rows only</option>
                  <option value="left">Left — keep every left row</option>
                  <option value="right">Right — keep every right row</option>
                  <option value="full">Full outer — keep unmatched rows from both sides</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-ink">
                Key normalization
                <select className={FIELD} value={normalization} onChange={(event) => { setNormalization(event.target.value as JoinKeyNormalization); clearJoinState() }}>
                  <option value="exact">Exact values</option>
                  <option value="trim">Trim surrounding whitespace</option>
                  <option value="trim-case-insensitive">Trim and ignore letter case</option>
                </select>
              </label>
            </div>

            <h3 className="mt-5 text-sm font-semibold text-ink">Key-column mapping</h3>
            <p className="mt-1 text-xs text-ink-muted">Exact header and duplicate occurrence pairs are suggested. Blank key components never match. Use up to eight key pairs.</p>
            <div className="mt-3 flex flex-col gap-3">
              {keyMappings.map((mapping, index) => (
                <fieldset key={index} className="grid gap-2 rounded-md border border-line p-3 md:grid-cols-[1fr_1fr_auto]">
                  <legend className="px-1 text-xs font-semibold text-ink-muted">Key pair {index + 1}</legend>
                  <label className="flex flex-col gap-1 text-sm">Left key
                    <select className={FIELD} value={mapping.leftColumnId} onChange={(event) => updateKeyMapping(index, 'left', event.target.value)}>
                      {availableLeft.map((column) => <option key={column.id} value={column.id} disabled={leftUsed.has(column.id) && mapping.leftColumnId !== column.id}>{columnLabel(column)}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">Right key
                    <select className={FIELD} value={mapping.rightColumnId} onChange={(event) => updateKeyMapping(index, 'right', event.target.value)}>
                      {availableRight.map((column) => <option key={column.id} value={column.id} disabled={rightUsed.has(column.id) && mapping.rightColumnId !== column.id}>{columnLabel(column)}</option>)}
                    </select>
                  </label>
                  <div className="flex items-end"><button type="button" className={BTN_SECONDARY} onClick={() => removeKeyMapping(index)}>Remove</button></div>
                </fieldset>
              ))}
              <button type="button" className={BTN_SECONDARY} disabled={keyMappings.length >= 8 || !availableLeft.some((column) => !leftUsed.has(column.id)) || !availableRight.some((column) => !rightUsed.has(column.id))} onClick={addKeyMapping}>Add key pair</button>
            </div>

            {renameTargets.length > 0 && (
              <div className="mt-5">
                <h3 className="text-sm font-semibold text-ink">Resolve overlapping column names</h3>
                <p className="mt-1 text-xs text-ink-muted">Suffixes provide defaults; edit any output header below to override its name.</p>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <label className="flex flex-col gap-1 text-sm">Left conflict suffix
                    <input className={FIELD} value={leftSuffix} maxLength={32} onChange={(event) => { setLeftSuffix(event.target.value); clearJoinState() }} />
                  </label>
                  <label className="flex flex-col gap-1 text-sm">Right conflict suffix
                    <input className={FIELD} value={rightSuffix} maxLength={32} onChange={(event) => { setRightSuffix(event.target.value); clearJoinState() }} />
                  </label>
                </div>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {renameTargets.map((target) => (
                    <label key={target.id} className="flex flex-col gap-1 text-sm">
                      {target.label} output name
                      <input className={FIELD} value={columnNameOverrides[target.id] ?? target.defaultName} maxLength={256} onChange={(event) => {
                        setColumnNameOverrides((current) => ({ ...current, [target.id]: event.target.value }))
                        clearJoinState()
                      }} />
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className={BTN_PRIMARY} disabled={loadingSide !== null} onClick={runAnalysis}>Analyze join</button>
              <span className="text-xs text-ink-muted">Analysis is read-only and does not allocate joined output rows.</span>
            </div>
          </section>

          {analysis !== null && !analysis.ok && <p role="alert" className="rounded-md border border-danger-border bg-danger-bg p-3 text-sm text-danger">{analysis.errors.map((item) => item.message).join(' ')}</p>}

          {analysis?.ok && (
            <section className={CARD} aria-labelledby="join-analysis-heading">
              <h2 id="join-analysis-heading" className="text-lg font-semibold text-ink">Join analysis</h2>
              <p className="mt-1 text-sm text-ink-muted">{cardinalityLabel(analysis.preview.cardinality)} relationship · {analysis.preview.joinType} join</p>
              <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {([
                  ['Estimated output rows', analysis.preview.estimatedOutputRows],
                  ['Output columns', analysis.preview.outputColumns],
                  ['Estimated output cells', analysis.preview.estimatedOutputCells],
                  ['Matched key groups', analysis.preview.matchedKeyGroups],
                  ['Matched row pairs', analysis.preview.matchedRowPairs],
                  ['Unmatched left rows', analysis.preview.unmatchedLeftRows],
                  ['Unmatched right rows', analysis.preview.unmatchedRightRows],
                  ['Duplicate key groups', analysis.preview.duplicateKeyGroups],
                  ['Rows multiplied by duplicate keys', analysis.preview.rowMultiplicationGroups],
                  ['Many-to-many groups', analysis.preview.manyToManyKeyGroups],
                  ['Blank-key rows (left)', analysis.preview.missingLeftKeyRows],
                  ['Blank-key rows (right)', analysis.preview.missingRightKeyRows],
                ] as const).map(([label, value]) => (
                  <div key={label} className="rounded-md border border-line bg-surface p-3">
                    <dt className="text-xs text-ink-muted">{label}</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums text-ink">{formatCount(value)}</dd>
                  </div>
                ))}
              </dl>
              {analysis.preview.warnings.length > 0 && (
                <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-warning">
                  {analysis.preview.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
                </ul>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button type="button" className={BTN_PRIMARY} disabled={!analysis.preview.withinRowLimit || !analysis.preview.withinColumnLimit || !analysis.preview.withinCellLimit} onClick={buildJoinPreview}>Build join preview</button>
                <span className="text-xs text-ink-muted">The source datasets remain unchanged.</span>
              </div>
            </section>
          )}
        </>
      )}

      {error !== null && <p role="alert" className="rounded-md border border-danger-border bg-danger-bg p-3 text-sm text-danger">{error}</p>}

      {result?.ok && (
        <>
          <section role="status" aria-label="Joined dataset summary" className={CARD}>
            <h2 className="text-lg font-semibold text-ink">Joined dataset preview</h2>
            <p className="mt-1 text-sm text-ink-muted">{formatCount(result.dataset.rows.length)} output rows · {formatCount(result.dataset.columns.length)} output columns</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={BTN_PRIMARY} onClick={downloadJoinedCsv}>Download joined CSV</button>
              <button type="button" className={BTN_SECONDARY} onClick={downloadJoinLineage}>Download row lineage JSON</button>
            </div>
            {downloadNotice !== null && <p role="status" className="mt-2 text-sm text-ink-muted">{downloadNotice}</p>}
          </section>
          <section className={CARD} aria-labelledby="join-sample-heading">
            <h2 id="join-sample-heading" className="text-lg font-semibold text-ink">Joined row sample (first 100 rows and 20 columns)</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full border-collapse text-left text-xs">
                <thead><tr>
                  <th className="border-b border-line p-2">Left source row</th>
                  <th className="border-b border-line p-2">Right source row</th>
                  {previewColumns.map((column) => <th key={column.id} className="border-b border-line p-2">{columnLabel(column)}</th>)}
                </tr></thead>
                <tbody>
                  {previewRows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      <td className="border-b border-line p-2">{result.rowSources[rowIndex]?.leftRowSource ?? '—'}</td>
                      <td className="border-b border-line p-2">{result.rowSources[rowIndex]?.rightRowSource ?? '—'}</td>
                      {previewColumns.map((column, columnIndex) => <td key={column.id} className="border-b border-line p-2">{row[columnIndex] ?? ''}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </section>
  )
}
