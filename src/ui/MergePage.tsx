import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'

import { columnDisplayNames } from '../core/import/dataset.ts'
import { readFileBytes } from '../core/import/read-file.ts'
import { nextRevision } from '../compute/revisions.ts'
import { createExportFile } from '../core/export/result.ts'
import { analyzeMerge, executeMerge, type MergeConflictPolicy, type MergeExecutionResult, type MergeOptions, type MergePreviewResult, type MergeUnmatchedPolicy } from '../core/shared/merge-preview.ts'
import type { JoinColumnRename, JoinKeyMapping, JoinKeyNormalization } from '../core/shared/relational-join.ts'
import { sharedDatasetViewFromCsv, type DatasetViewColumnIdentity, type SharedDatasetView } from '../core/shared/dataset-view.ts'
import type { DatasetView, Encoding } from '../core/types.ts'
import { useComputeEngine } from './compute/compute-engine-context'
import { downloadBytes } from './download'
import { ALERT_CARD, BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD, PROSE, PROSE_SMALL, SECTION_TITLE } from './styles'

const MAX_MERGE_INPUT_BYTES = 100 * 1024 * 1024
const KEY_OPTION_LIMIT = 500
const PREVIEW_COLUMN_LIMIT = 50

interface MergeSourceView extends SharedDatasetView {
  displayColumns: readonly string[]
}

function sourceView(fileName: string, datasetId: string, revision: number, rows: readonly (readonly string[])[], displayColumns: readonly string[], columnIds: readonly string[], columnIdentities: readonly DatasetViewColumnIdentity[]): MergeSourceView {
  const view: DatasetView = {
    id: datasetId,
    columns: displayColumns,
    rows,
    kinds: columnIds.map(columnId => ({
      columnId,
      kind: 'text' as const,
      source: 'unspecified' as const,
      unparsedCount: 0,
      sampleUnparsed: [],
    })),
    rowCount: rows.length,
    provenance: { workspace: 'csv', fileName, revision },
  }
  return { ...sharedDatasetViewFromCsv(view, columnIdentities), displayColumns }
}

export function MergePage() {
  const [left, setLeft] = useState<MergeSourceView | null>(null)
  const [right, setRight] = useState<MergeSourceView | null>(null)
  const [leftSize, setLeftSize] = useState(0)
  const [rightSize, setRightSize] = useState(0)
  const [leftEncoding, setLeftEncoding] = useState<Encoding>('utf-8')
  const [rightEncoding, setRightEncoding] = useState<Encoding>('utf-8')
  const [leftWarnings, setLeftWarnings] = useState<string[]>([])
  const [rightWarnings, setRightWarnings] = useState<string[]>([])
  const [keyMappings, setKeyMappings] = useState<JoinKeyMapping[]>([])
  const [keyColumnNames, setKeyColumnNames] = useState<string[]>([])
  const [normalization, setNormalization] = useState<JoinKeyNormalization>('exact')
  const [conflictPolicy, setConflictPolicy] = useState<MergeConflictPolicy>('reject')
  const [unmatchedPolicy, setUnmatchedPolicy] = useState<MergeUnmatchedPolicy>('include-both')
  const [leftSuffix, setLeftSuffix] = useState('_left')
  const [rightSuffix, setRightSuffix] = useState('_right')
  const [renames, setRenames] = useState<Record<string, string>>({})
  const [renameTarget, setRenameTarget] = useState('')
  const [renameName, setRenameName] = useState('')
  const [renameSearch, setRenameSearch] = useState('')
  const [leftKeySearch, setLeftKeySearch] = useState('')
  const [rightKeySearch, setRightKeySearch] = useState('')
  const [analysis, setAnalysis] = useState<MergePreviewResult | null>(null)
  const [merged, setMerged] = useState<MergeExecutionResult | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const requestRef = useRef(0)
  const engine = useComputeEngine()

  useEffect(() => () => { requestRef.current += 1 }, [])

  function resetMergeOptionsForSources(nextLeft: MergeSourceView | null, nextRight: MergeSourceView | null) {
    const identityKey = (source: MergeSourceView, index: number) => {
      const identity = source.columnIdentities?.[index]
      return JSON.stringify([identity?.name ?? source.view.columns[index] ?? '', identity?.occurrence ?? 1])
    }
    const isUnnamed = (source: MergeSourceView, index: number) =>
      (source.columnIdentities?.[index]?.name ?? source.view.columns[index] ?? '') === ''
    const rightIndexByIdentity = new Map<string, number>()
    nextRight?.view.kinds.forEach((_kind, index) => {
      if (!isUnnamed(nextRight, index) && !rightIndexByIdentity.has(identityKey(nextRight, index))) rightIndexByIdentity.set(identityKey(nextRight, index), index)
    })
    const matches = nextLeft === null || nextRight === null ? [] : nextLeft.view.kinds.flatMap((kind, leftIndex) => {
      if (isUnnamed(nextLeft, leftIndex)) return []
      const rightIndex = rightIndexByIdentity.get(identityKey(nextLeft, leftIndex))
      if (rightIndex === undefined) return []
      return [{
        leftColumnId: kind.columnId,
        rightColumnId: nextRight.view.kinds[rightIndex]!.columnId,
      }]
    }).slice(0, 1)
    setKeyMappings(matches)
    setKeyColumnNames(matches.map(mapping => {
      const index = nextLeft!.view.kinds.findIndex(kind => kind.columnId === mapping.leftColumnId)
      return nextLeft!.displayColumns[index] ?? nextLeft!.view.columns[index]!
    }))
    setRenames({})
    setRenameTarget('')
    setRenameName('')
    setRenameSearch('')
    setLeftKeySearch('')
    setRightKeySearch('')
    setAnalysis(null)
    setMerged(null)
    setConfirming(false)
  }

  const options = useMemo<MergeOptions>(() => ({
    keyMappings,
    keyColumnNames,
    keyNormalization: normalization,
    leftSuffix,
    rightSuffix,
    columnRenames: Object.entries(renames)
      .filter(([, name]) => name.trim() !== '')
      .map(([key, name]) => {
        const separator = key.indexOf(':')
        return { side: key.slice(0, separator) as 'left' | 'right', columnId: key.slice(separator + 1), name } satisfies JoinColumnRename
      }),
    conflictPolicy,
    unmatchedPolicy,
  }), [keyMappings, keyColumnNames, normalization, leftSuffix, rightSuffix, renames, conflictPolicy, unmatchedPolicy])

  const leftKeyIds = useMemo(() => new Set(keyMappings.map(mapping => mapping.leftColumnId)), [keyMappings])
  const rightKeyIds = useMemo(() => new Set(keyMappings.map(mapping => mapping.rightColumnId)), [keyMappings])
  const leftNonKeyColumns = left?.view.kinds.filter(kind => !leftKeyIds.has(kind.columnId)) ?? []
  const rightNonKeyColumns = right?.view.kinds.filter(kind => !rightKeyIds.has(kind.columnId)) ?? []
  const leftKeyOptions = left === null ? [] : (() => {
    const all = left.view.kinds.map((kind, index) => ({ id: kind.columnId, name: left.displayColumns[index] ?? left.view.columns[index]! }))
    const selected = all.filter(item => keyMappings.some(mapping => mapping.leftColumnId === item.id))
    const filtered = all.filter(item => item.name.toLocaleLowerCase('en-US').includes(leftKeySearch.toLocaleLowerCase('en-US')) && !selected.some(chosen => chosen.id === item.id))
    return [...selected, ...filtered].slice(0, KEY_OPTION_LIMIT)
  })()
  const rightKeyOptions = right === null ? [] : (() => {
    const all = right.view.kinds.map((kind, index) => ({ id: kind.columnId, name: right.displayColumns[index] ?? right.view.columns[index]! }))
    const selected = all.filter(item => keyMappings.some(mapping => mapping.rightColumnId === item.id))
    const filtered = all.filter(item => item.name.toLocaleLowerCase('en-US').includes(rightKeySearch.toLocaleLowerCase('en-US')) && !selected.some(chosen => chosen.id === item.id))
    return [...selected, ...filtered].slice(0, KEY_OPTION_LIMIT)
  })()
  const leftNamesById = new Map<string, string>()
  left?.view.kinds.forEach((kind, index) => leftNamesById.set(kind.columnId, left.displayColumns[index] ?? left.view.columns[index] ?? ''))
  const rightNamesById = new Map<string, string>()
  right?.view.kinds.forEach((kind, index) => rightNamesById.set(kind.columnId, right.displayColumns[index] ?? right.view.columns[index] ?? ''))
  const renameOptions = [
    ...(left === null ? [] : leftNonKeyColumns.map(kind => ({ value: 'left:' + kind.columnId, label: 'Left — ' + (leftNamesById.get(kind.columnId) ?? '') }))),
    ...(right === null ? [] : rightNonKeyColumns.map(kind => ({ value: 'right:' + kind.columnId, label: 'Right — ' + (rightNamesById.get(kind.columnId) ?? '') }))),
  ]
  const selectedRenameOption = renameOptions.filter(option => option.value === renameTarget)
  const visibleRenameOptions = [
    ...selectedRenameOption,
    ...renameOptions.filter(option => option.value !== renameTarget && option.label.toLocaleLowerCase('en-US').includes(renameSearch.toLocaleLowerCase('en-US'))),
  ].slice(0, KEY_OPTION_LIMIT)

  async function loadFile(event: ChangeEvent<HTMLInputElement>, side: 'left' | 'right') {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined) return
    const request = ++requestRef.current
    setError(null)
    setAnalysis(null)
    setMerged(null)
    setConfirming(false)
    setDownloadMessage(null)
    const otherSize = side === 'left' ? rightSize : leftSize
    if (!file.name.toLocaleLowerCase('en-US').endsWith('.csv') && file.type !== 'text/csv') {
      setReading(false)
      setError('Choose a CSV file for the ' + side + ' source.')
      return
    }
    if (file.size + otherSize > MAX_MERGE_INPUT_BYTES) {
      setReading(false)
      setError('The two selected files exceed the 100 MiB combined merge limit.')
      return
    }
    setReading(true)
    try {
      const bytes = await readFileBytes(file)
      if (request !== requestRef.current) return
      const revision = nextRevision()
      const imported = await engine.import({
        revision,
        bytes,
        settings: { encoding: side === 'left' ? leftEncoding : rightEncoding, headerRecordIndex: 1 },
      })
      if (request !== requestRef.current) return
      if (!imported.ok) {
        setError(file.name + ': ' + imported.errors.map(item => item.message).join(' '))
        return
      }
      const displayColumns = columnDisplayNames(imported.dataset.columns)
      const columnIds = imported.dataset.columns.map(column => column.id)
      const columnIdentities = imported.dataset.columns.map(column => ({ name: column.name, occurrence: column.occurrence }))
      const dataset = sourceView(file.name, 'merge-' + side + '-' + file.name, revision, imported.dataset.rows, displayColumns, columnIds, columnIdentities)
      const warningMessages = imported.warnings.map(warning => warning.message)
      if (side === 'left') {
        setLeft(dataset)
        setLeftSize(file.size)
        setLeftWarnings(warningMessages)
        resetMergeOptionsForSources(dataset, right)
      } else {
        setRight(dataset)
        setRightSize(file.size)
        setRightWarnings(warningMessages)
        resetMergeOptionsForSources(left, dataset)
      }
    } catch (cause) {
      if (request === requestRef.current) setError(cause instanceof Error ? cause.message : 'The selected CSV file could not be read.')
    } finally {
      if (request === requestRef.current) setReading(false)
    }
  }

  function changeEncoding(side: 'left' | 'right', encoding: Encoding) {
    const hadSource = side === 'left' ? left !== null : right !== null
    if (side === 'left') {
      setLeftEncoding(encoding)
      setLeft(null)
      setLeftSize(0)
      setLeftWarnings([])
    } else {
      setRightEncoding(encoding)
      setRight(null)
      setRightSize(0)
      setRightWarnings([])
    }
    setKeyMappings([])
    setKeyColumnNames([])
    setRenames({})
    setRenameTarget('')
    setRenameName('')
    setAnalysis(null)
    setMerged(null)
    setConfirming(false)
    setDownloadMessage(null)
    setError(hadSource ? 'The ' + side + ' source was cleared because its encoding changed. Select the file again to decode it with the new encoding.' : null)
  }

  function updateKeyMapping(index: number, side: 'left' | 'right', columnId: string) {
    setKeyMappings(current => current.map((mapping, mappingIndex) => mappingIndex !== index
      ? mapping
      : { ...mapping, [side === 'left' ? 'leftColumnId' : 'rightColumnId']: columnId }))
    if (side === 'left' && left !== null) {
      const leftIndex = left.view.kinds.findIndex(kind => kind.columnId === columnId)
      setKeyColumnNames(current => current.map((name, nameIndex) => nameIndex === index ? left.view.columns[leftIndex] ?? name : name))
    }
    setRenames(current => { const next = { ...current }; delete next[side + ':' + columnId]; return next })
    setRenameTarget('')
    setAnalysis(null)
    setMerged(null)
    setConfirming(false)
  }

  function addKeyMapping() {
    if (left === null || right === null || keyMappings.length >= 16) return
    const leftId = left.view.kinds.find(kind => !leftKeyIds.has(kind.columnId))?.columnId
    const rightId = right.view.kinds.find(kind => !rightKeyIds.has(kind.columnId))?.columnId
    if (leftId === undefined || rightId === undefined) return
    const leftIndex = left.view.kinds.findIndex(kind => kind.columnId === leftId)
    setKeyMappings(current => [...current, { leftColumnId: leftId, rightColumnId: rightId }])
    setKeyColumnNames(current => [...current, left.view.columns[leftIndex]!])
    setRenames(current => { const next = { ...current }; delete next['left:' + leftId]; delete next['right:' + rightId]; return next })
    setRenameTarget('')
    setAnalysis(null)
    setMerged(null)
    setConfirming(false)
  }

  function removeKeyMapping(index: number) {
    setKeyMappings(current => current.filter((_, mappingIndex) => mappingIndex !== index))
    setKeyColumnNames(current => current.filter((_, nameIndex) => nameIndex !== index))
    setAnalysis(null)
    setMerged(null)
    setConfirming(false)
  }

  function applyRename() {
    if (renameTarget === '' || renameName.trim() === '') return
    setRenames(current => ({ ...current, [renameTarget]: renameName.trim() }))
    setRenameName('')
    setAnalysis(null)
    setMerged(null)
    setConfirming(false)
  }

  function removeRename(target: string) {
    setRenames(current => { const next = { ...current }; delete next[target]; return next })
    setAnalysis(null)
    setMerged(null)
    setConfirming(false)
  }

  function runAnalysis() {
    if (left === null || right === null) return
    const result = analyzeMerge(left, right, options)
    setAnalysis(result)
    setMerged(null)
    setConfirming(false)
    setDownloadMessage(null)
    setError(null)
  }

  function reviewMerge() {
    if (analysis === null || !analysis.ok || !analysis.canApply) return
    setConfirming(true)
  }

  function createMerge() {
    if (left === null || right === null || analysis === null || !analysis.ok || !analysis.canApply || !confirming) return
    const result = executeMerge(left, right, options)
    setMerged(result)
    setConfirming(false)
    setDownloadMessage(null)
    setError(result.ok ? null : result.errors.map(item => item.message).join(' '))
  }

  function downloadMergedCsv() {
    if (merged === null || !merged.ok) return
    const dataset = {
      columns: merged.dataset.columns.map(column => ({
        id: column.id,
        name: column.name,
        occurrence: column.occurrence,
        rawHeader: column.name,
        synthetic: false,
      })),
      rows: merged.dataset.rows.map(row => row as string[]),
    }
    const exported = createExportFile(dataset, undefined, {
      bom: true,
      newline: 'crlf',
      mitigateFormulaLike: true,
      delimiter: ',',
    })
    downloadBytes(exported.bytes, 'merged-dataset.csv', 'text/csv;charset=utf-8')
    setDownloadMessage('Downloaded merged-dataset.csv. Common formula-like values were prefixed where detected.')
  }

  function downloadMergeLineage() {
    if (merged === null || !merged.ok) return
    const bytes = new TextEncoder().encode(JSON.stringify({
      sources: merged.dataset.sources,
      rowOrigins: merged.dataset.rowOrigins,
      summary: merged.summary,
    }, null, 2))
    downloadBytes(bytes, 'merged-dataset-lineage.json', 'application/json;charset=utf-8')
    setDownloadMessage('Downloaded merged-dataset-lineage.json with both source row references.')
  }

  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">Merge datasets</h1>
        <p className={PROSE}>Preview a one-to-one reconciliation, inspect conflicting values and unmatched rows, then explicitly confirm creation of a new merged dataset. Original sources are never overwritten.</p>
      </div>
      <div className={CARD}>
        <h2 className={SECTION_TITLE}>1. Choose source datasets</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <label className={FIELD}>
              <span>Left CSV encoding</span>
              <select value={leftEncoding} onChange={event => changeEncoding('left', event.currentTarget.value as Encoding)} disabled={reading}>
                <option value="utf-8">UTF-8</option>
                <option value="windows-1252">Windows-1252</option>
                <option value="iso-8859-1">ISO-8859-1</option>
              </select>
            </label>
            <label className={FIELD}>
              <span>Left CSV dataset</span>
              <input type="file" accept=".csv,text/csv,text/plain" onChange={event => loadFile(event, 'left')} disabled={reading} />
              {left !== null && <small>{left.view.provenance.fileName} · {left.view.rowCount.toLocaleString('en-US')} {left.view.rowCount === 1 ? 'row' : 'rows'}</small>}
              {leftWarnings.map((warning, index) => <small key={index} role="status">{warning}</small>)}
            </label>
          </div>
          <div className="flex flex-col gap-2">
            <label className={FIELD}>
              <span>Right CSV encoding</span>
              <select value={rightEncoding} onChange={event => changeEncoding('right', event.currentTarget.value as Encoding)} disabled={reading}>
                <option value="utf-8">UTF-8</option>
                <option value="windows-1252">Windows-1252</option>
                <option value="iso-8859-1">ISO-8859-1</option>
              </select>
            </label>
            <label className={FIELD}>
              <span>Right CSV dataset</span>
              <input type="file" accept=".csv,text/csv,text/plain" onChange={event => loadFile(event, 'right')} disabled={reading} />
              {right !== null && <small>{right.view.provenance.fileName} · {right.view.rowCount.toLocaleString('en-US')} {right.view.rowCount === 1 ? 'row' : 'rows'}</small>}
              {rightWarnings.map((warning, index) => <small key={index} role="status">{warning}</small>)}
            </label>
          </div>
        </div>
        <p className={PROSE_SMALL}>Each source uses the worker-backed CSV parser with an independent UTF-8, Windows-1252 or ISO-8859-1 choice and a 50 MiB file limit; the two files may total up to 100 MiB. The merge core also accepts validated Excel worksheet views, but this first UI pass selects CSV files.</p>
        {reading && <p role="status" className={PROSE}>Reading selected file…</p>}
      </div>
      {left !== null && right !== null && (
        <>
          <div className={CARD}>
            <h2 className={SECTION_TITLE}>2. Define keys and merge policies</h2>
            <label className={FIELD}>
              <span>Key normalization</span>
              <select value={normalization} onChange={event => { setNormalization(event.currentTarget.value as JoinKeyNormalization); setAnalysis(null); setMerged(null); setConfirming(false) }}>
                <option value="exact">Exact, case-sensitive</option>
                <option value="trim">Trim surrounding whitespace</option>
                <option value="trim-case-insensitive">Trim and ignore case (en-US)</option>
              </select>
            </label>
            <div className="grid gap-3 md:grid-cols-2">
              <label className={FIELD}>
                <span>Conflicting value policy</span>
                <select value={conflictPolicy} onChange={event => { setConflictPolicy(event.currentTarget.value as MergeConflictPolicy); setAnalysis(null); setMerged(null); setConfirming(false) }}>
                  <option value="reject">Reject conflicts (require review)</option>
                  <option value="prefer-left">Prefer left values</option>
                  <option value="prefer-right">Prefer right values</option>
                </select>
              </label>
              <label className={FIELD}>
                <span>Unmatched row policy</span>
                <select value={unmatchedPolicy} onChange={event => { setUnmatchedPolicy(event.currentTarget.value as MergeUnmatchedPolicy); setAnalysis(null); setMerged(null); setConfirming(false) }}>
                  <option value="include-both">Include unmatched rows from both sides</option>
                  <option value="matched-only">Matched rows only</option>
                  <option value="left-only">Matched + left-only rows</option>
                  <option value="right-only">Matched + right-only rows</option>
                </select>
              </label>
            </div>
            <p className={PROSE_SMALL}>Duplicate keys are always blocked because one-to-one reconciliation would be ambiguous. Blank and whitespace-only keys never match. With Reject conflicts selected, differing values in matched records must be resolved in the source data or by choosing a side policy.</p>
            <div className="flex flex-col gap-3">
              <h3 className="font-semibold text-ink">Key-column pairs</h3>
              {keyMappings.length === 0 && <p className={PROSE_SMALL}>No same-name key pair was found. Add a key pair and verify both selected columns before preview.</p>}
              <div className="grid gap-3 md:grid-cols-2">
                <label className={FIELD}><span>Find left key columns</span><input value={leftKeySearch} onChange={event => setLeftKeySearch(event.currentTarget.value)} placeholder="Search column names" /></label>
                <label className={FIELD}><span>Find right key columns</span><input value={rightKeySearch} onChange={event => setRightKeySearch(event.currentTarget.value)} placeholder="Search column names" /></label>
              </div>
              {(left.view.columns.length > KEY_OPTION_LIMIT || right.view.columns.length > KEY_OPTION_LIMIT) && <p className={PROSE_SMALL}>Search to find key columns; at most 500 matching options are listed at once.</p>}
              {keyMappings.map((mapping, index) => (
                <div key={index} className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
                  <label className={FIELD}>
                    <span>Left key {index + 1}</span>
                    <select value={mapping.leftColumnId} onChange={event => updateKeyMapping(index, 'left', event.currentTarget.value)}>
                      {leftKeyOptions.map(option => <option key={option.id} value={option.id} disabled={keyMappings.some((other, otherIndex) => otherIndex !== index && other.leftColumnId === option.id)}>{option.name}</option>)}
                    </select>
                  </label>
                  <label className={FIELD}>
                    <span>Right key {index + 1}</span>
                    <select value={mapping.rightColumnId} onChange={event => updateKeyMapping(index, 'right', event.currentTarget.value)}>
                      {rightKeyOptions.map(option => <option key={option.id} value={option.id} disabled={keyMappings.some((other, otherIndex) => otherIndex !== index && other.rightColumnId === option.id)}>{option.name}</option>)}
                    </select>
                  </label>
                  <button type="button" className={BTN_SECONDARY} onClick={() => removeKeyMapping(index)} disabled={keyMappings.length <= 1}>Remove</button>
                </div>
              ))}
              <button type="button" className={BTN_SECONDARY} onClick={addKeyMapping} disabled={keyMappings.length >= 16 || keyMappings.length >= left.view.columns.length || keyMappings.length >= right.view.columns.length}>Add composite key</button>
              {keyMappings.map((_, index) => (
                <label key={'key-name-' + index} className={FIELD}>
                  <span>Output name for key {index + 1}</span>
                  <input value={keyColumnNames[index] ?? ''} onChange={event => { const value = event.currentTarget.value; setKeyColumnNames(current => current.map((name, nameIndex) => nameIndex === index ? value : name)); setAnalysis(null); setMerged(null); setConfirming(false) }} />
                </label>
              ))}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className={FIELD}><span>Left collision suffix</span><input value={leftSuffix} onChange={event => { setLeftSuffix(event.currentTarget.value); setAnalysis(null); setMerged(null); setConfirming(false) }} /></label>
              <label className={FIELD}><span>Right collision suffix</span><input value={rightSuffix} onChange={event => { setRightSuffix(event.currentTarget.value); setAnalysis(null); setMerged(null); setConfirming(false) }} /></label>
            </div>
            <div className="flex flex-col gap-3">
              <h3 className="font-semibold text-ink">Rename output columns (optional)</h3>
              <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
                <label className={FIELD}><span>Find source column</span><input value={renameSearch} onChange={event => setRenameSearch(event.currentTarget.value)} placeholder="Search left and right columns" /></label>
                <label className={FIELD}>
                  <span>Source column</span>
                  <select value={renameTarget} onChange={event => setRenameTarget(event.currentTarget.value)}>
                    <option value="">Choose a non-key column</option>
                    {visibleRenameOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label className={FIELD}><span>New output name</span><input value={renameName} onChange={event => setRenameName(event.currentTarget.value)} placeholder="Enter a unique name" /></label>
                <button type="button" className={BTN_SECONDARY} onClick={applyRename} disabled={renameTarget === '' || renameName.trim() === ''}>Apply rename</button>
              </div>
              {renameOptions.length > KEY_OPTION_LIMIT && <p className={PROSE_SMALL}>Search to find columns; at most 500 matching rename targets are listed at once.</p>}
              {Object.entries(renames).length > 0 && (
                <ul className="flex flex-col gap-1 text-sm">
                  {Object.entries(renames).map(([target, name]) => <li key={target} className="flex items-center justify-between gap-2"><span>{renameOptions.find(option => option.value === target)?.label ?? target}: {name}</span><button type="button" className={BTN_SECONDARY} onClick={() => removeRename(target)}>Remove</button></li>)}
                </ul>
              )}
            </div>
            <button type="button" className={BTN_PRIMARY} onClick={runAnalysis}>Preview merge</button>
          </div>
          {analysis !== null && (
            <div className={CARD}>
              <h2 className={SECTION_TITLE}>3. Merge preview</h2>
              {analysis.ok ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div><strong>{analysis.summary.matchedRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Matched records</p></div>
                    <div><strong>{analysis.summary.leftOnlyRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Left-only records</p></div>
                    <div><strong>{analysis.summary.rightOnlyRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Right-only records</p></div>
                    <div><strong>{analysis.summary.outputRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Projected output rows</p></div>
                    <div><strong>{analysis.summary.conflictingCells.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Conflicting cells</p></div>
                    <div><strong>{analysis.summary.conflictingRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Rows with conflicts</p></div>
                    <div><strong>{analysis.summary.duplicateKeyGroups.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Duplicate-key groups</p></div>
                    <div><strong>{analysis.summary.ambiguousRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Ambiguous rows</p></div>
                    <div><strong>{analysis.summary.missingKeyRowsLeft.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Missing left keys</p></div>
                    <div><strong>{analysis.summary.missingKeyRowsRight.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Missing right keys</p></div>
                    <div><strong>{analysis.summary.outputColumns.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Projected columns</p></div>
                  </div>
                  <div>
                    <h3 className="font-semibold text-ink">Projected output schema</h3>
                    <p className={PROSE_SMALL}>{analysis.columns.slice(0, 50).map(column => column.name).join(' · ')}</p>
                    {analysis.columns.length > 50 && <p className={PROSE_SMALL}>Showing the first 50 of {analysis.columns.length.toLocaleString('en-US')} output columns.</p>}
                  </div>
                  {analysis.duplicateKeySamples.length > 0 && (
                    <div className="overflow-x-auto">
                      <h3 className="font-semibold text-ink">Duplicate-key conflicts</h3>
                      <table className="min-w-full border-collapse text-sm">
                        <thead><tr><th className="border-b border-line px-3 py-2 text-left">Key values</th><th className="border-b border-line px-3 py-2 text-right">Left rows</th><th className="border-b border-line px-3 py-2 text-right">Right rows</th></tr></thead>
                        <tbody>{analysis.duplicateKeySamples.map((sample, index) => <tr key={index}><td className="border-b border-line px-3 py-2">{sample.keyValues.join(' · ')}</td><td className="border-b border-line px-3 py-2 text-right">{sample.leftCount}</td><td className="border-b border-line px-3 py-2 text-right">{sample.rightCount}</td></tr>)}</tbody>
                      </table>
                      {analysis.duplicateKeySamplesTruncated && <p className={PROSE_SMALL}>Duplicate-key samples are truncated; aggregate counts remain exact.</p>}
                    </div>
                  )}
                  {analysis.conflictSamples.length > 0 && (
                    <div className="overflow-x-auto">
                      <h3 className="font-semibold text-ink">Conflicting values</h3>
                      <table className="min-w-full border-collapse text-sm">
                        <thead><tr><th className="border-b border-line px-3 py-2 text-left">Key</th><th className="border-b border-line px-3 py-2 text-left">Column</th><th className="border-b border-line px-3 py-2 text-left">Left value</th><th className="border-b border-line px-3 py-2 text-left">Right value</th></tr></thead>
                        <tbody>{analysis.conflictSamples.map((sample, index) => <tr key={index}><td className="border-b border-line px-3 py-2">{sample.keyValues.join(' · ')}</td><td className="border-b border-line px-3 py-2">{sample.columnName}</td><td className="border-b border-line px-3 py-2">{sample.leftValue || '—'}</td><td className="border-b border-line px-3 py-2">{sample.rightValue || '—'}</td></tr>)}</tbody>
                      </table>
                      {analysis.conflictSamplesTruncated && <p className={PROSE_SMALL}>Conflict samples are truncated; aggregate counts remain exact.</p>}
                    </div>
                  )}
                  {analysis.unmatchedSamples.length > 0 && (
                    <div className="overflow-x-auto">
                      <h3 className="font-semibold text-ink">Unmatched row samples</h3>
                      <table className="min-w-full border-collapse text-sm">
                        <thead><tr><th className="border-b border-line px-3 py-2 text-left">Source</th><th className="border-b border-line px-3 py-2 text-left">Reason</th><th className="border-b border-line px-3 py-2 text-left">Key values</th><th className="border-b border-line px-3 py-2 text-right">Source row</th></tr></thead>
                        <tbody>{analysis.unmatchedSamples.map((sample, index) => <tr key={index}><td className="border-b border-line px-3 py-2">{sample.side}</td><td className="border-b border-line px-3 py-2">{sample.reason}</td><td className="border-b border-line px-3 py-2">{sample.keyValues.join(' · ') || '—'}</td><td className="border-b border-line px-3 py-2 text-right">{sample.rowSource}</td></tr>)}</tbody>
                      </table>
                      {analysis.unmatchedSamplesTruncated && <p className={PROSE_SMALL}>Unmatched samples are truncated; aggregate counts remain exact.</p>}
                    </div>
                  )}
                  {analysis.blockers.length > 0 && <div role="alert" className={ALERT_CARD}>{analysis.blockers.map((item, index) => <p key={index}>{item.message}</p>)}</div>}
                  <button type="button" className={BTN_PRIMARY} onClick={reviewMerge} disabled={!analysis.canApply || merged?.ok === true}>Review merge</button>
                </>
              ) : (
                <p role="alert" className={ALERT_CARD}>{analysis.errors.map(item => item.message).join(' ')}</p>
              )}
            </div>
          )}
          {confirming && analysis?.ok && (
            <div role="dialog" aria-modal="true" aria-labelledby="merge-confirm-title" className={CARD}>
              <h2 id="merge-confirm-title" className={SECTION_TITLE}>Confirm merge creation</h2>
              <p className={PROSE}>Create a new derived dataset with {analysis.summary.outputRows.toLocaleString('en-US')} rows and {analysis.summary.outputColumns.toLocaleString('en-US')} columns. The left and right source datasets will remain unchanged.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BTN_PRIMARY} onClick={createMerge}>Confirm and create merged dataset</button>
                <button type="button" className={BTN_SECONDARY} onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          )}
          {merged?.ok && (
            <div className={CARD}>
              <h2 className={SECTION_TITLE}>4. Merged dataset preview</h2>
              <p className={PROSE}>{merged.dataset.rowCount.toLocaleString('en-US')} rows · {merged.dataset.columns.length.toLocaleString('en-US')} columns. Both source datasets remain unchanged.</p>
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse text-sm">
                  <thead><tr>{merged.dataset.columns.slice(0, PREVIEW_COLUMN_LIMIT).map(column => <th key={column.id} scope="col" className="border-b border-line px-3 py-2 text-left">{column.name}</th>)}</tr></thead>
                  <tbody>{merged.dataset.rows.slice(0, 10).map((row, rowIndex) => <tr key={rowIndex}>{row.slice(0, PREVIEW_COLUMN_LIMIT).map((cell, columnIndex) => <td key={columnIndex} className="border-b border-line px-3 py-2">{cell || '—'}</td>)}</tr>)}</tbody>
                </table>
              </div>
              <p className={PROSE_SMALL}>Showing up to 10 rows and the first 50 columns. The companion lineage JSON retains both source row references for every output row.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BTN_PRIMARY} onClick={downloadMergedCsv}>Download merged CSV</button>
                <button type="button" className={BTN_SECONDARY} onClick={downloadMergeLineage}>Download merge lineage JSON</button>
              </div>
              {downloadMessage !== null && <p role="status" className={PROSE_SMALL}>{downloadMessage}</p>}
            </div>
          )}
        </>
      )}
      {error !== null && <p role="alert" className={ALERT_CARD}>{error}</p>}
    </section>
  )
}
