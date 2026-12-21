import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'

import { columnDisplayNames } from '../core/import/dataset.ts'
import { readFileBytes } from '../core/import/read-file.ts'
import { nextRevision } from '../compute/revisions.ts'
import { createExportFile } from '../core/export/result.ts'
import { analyzeJoin, executeJoin, type JoinColumnRename, type JoinKeyMapping, type JoinKeyNormalization, type JoinOptions, type JoinType, type JoinAnalysisResult, type JoinExecutionResult } from '../core/shared/relational-join.ts'
import { sharedDatasetViewFromCsv, type SharedDatasetView } from '../core/shared/dataset-view.ts'
import type { DatasetView, Encoding } from '../core/types.ts'
import { useComputeEngine } from './compute/compute-engine-context'
import { downloadBytes } from './download'
import { ALERT_CARD, BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD, PROSE, PROSE_SMALL, SECTION_TITLE } from './styles'

const MAX_JOIN_INPUT_BYTES = 100 * 1024 * 1024
const KEY_OPTION_LIMIT = 500
const PREVIEW_COLUMN_LIMIT = 50

function sourceView(fileName: string, datasetId: string, revision: number, rows: readonly (readonly string[])[], columns: readonly string[], columnIds: readonly string[]): SharedDatasetView {
  const view: DatasetView = {
    id: datasetId,
    columns,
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
  return sharedDatasetViewFromCsv(view)
}

export function JoinPage() {
  const [left, setLeft] = useState<SharedDatasetView | null>(null)
  const [right, setRight] = useState<SharedDatasetView | null>(null)
  const [leftSize, setLeftSize] = useState(0)
  const [rightSize, setRightSize] = useState(0)
  const [leftEncoding, setLeftEncoding] = useState<Encoding>('utf-8')
  const [rightEncoding, setRightEncoding] = useState<Encoding>('utf-8')
  const [leftWarnings, setLeftWarnings] = useState<string[]>([])
  const [rightWarnings, setRightWarnings] = useState<string[]>([])
  const [keyMappings, setKeyMappings] = useState<JoinKeyMapping[]>([])
  const [keyColumnNames, setKeyColumnNames] = useState<string[]>([])
  const [joinType, setJoinType] = useState<JoinType>('left')
  const [normalization, setNormalization] = useState<JoinKeyNormalization>('exact')
  const [leftSuffix, setLeftSuffix] = useState('_left')
  const [rightSuffix, setRightSuffix] = useState('_right')
  const [renames, setRenames] = useState<Record<string, string>>({})
  const [renameTarget, setRenameTarget] = useState('')
  const [renameName, setRenameName] = useState('')
  const [renameSearch, setRenameSearch] = useState('')
  const [leftKeySearch, setLeftKeySearch] = useState('')
  const [rightKeySearch, setRightKeySearch] = useState('')
  const [analysis, setAnalysis] = useState<JoinAnalysisResult | null>(null)
  const [joined, setJoined] = useState<JoinExecutionResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const requestRef = useRef(0)
  const engine = useComputeEngine()

  useEffect(() => () => { requestRef.current += 1 }, [])

  function resetJoinOptionsForSources(nextLeft: SharedDatasetView | null, nextRight: SharedDatasetView | null) {
    const matches = nextLeft === null || nextRight === null ? [] : nextLeft.view.columns.flatMap((name, leftIndex) => {
      const rightIndex = nextRight.view.columns.indexOf(name)
      if (rightIndex < 0) return []
      return [{
        leftColumnId: nextLeft.view.kinds[leftIndex]!.columnId,
        rightColumnId: nextRight.view.kinds[rightIndex]!.columnId,
      }]
    }).slice(0, 1)
    const defaults = matches
    setKeyMappings(defaults)
    setKeyColumnNames(defaults.map(mapping => {
      const index = nextLeft!.view.kinds.findIndex(kind => kind.columnId === mapping.leftColumnId)
      return nextLeft!.view.columns[index]!
    }))
    setRenames({})
    setRenameTarget('')
    setRenameName('')
    setRenameSearch('')
    setLeftKeySearch('')
    setRightKeySearch('')
    setAnalysis(null)
    setJoined(null)
  }

  const options = useMemo<JoinOptions>(() => ({
    type: joinType,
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
  }), [joinType, keyMappings, keyColumnNames, normalization, leftSuffix, rightSuffix, renames])

  const leftKeyIds = useMemo(() => new Set(keyMappings.map(mapping => mapping.leftColumnId)), [keyMappings])
  const rightKeyIds = useMemo(() => new Set(keyMappings.map(mapping => mapping.rightColumnId)), [keyMappings])
  const leftNonKeyColumns = left?.view.kinds.filter(kind => !leftKeyIds.has(kind.columnId)) ?? []
  const rightNonKeyColumns = right?.view.kinds.filter(kind => !rightKeyIds.has(kind.columnId)) ?? []
  const leftKeyOptions = left === null ? [] : (() => {
    const all = left.view.kinds.map((kind, index) => ({ id: kind.columnId, name: left.view.columns[index]! }))
    const selected = all.filter(item => keyMappings.some(mapping => mapping.leftColumnId === item.id))
    const filtered = all.filter(item => item.name.toLocaleLowerCase('en-US').includes(leftKeySearch.toLocaleLowerCase('en-US')) && !selected.some(chosen => chosen.id === item.id))
    return [...selected, ...filtered].slice(0, KEY_OPTION_LIMIT)
  })()
  const rightKeyOptions = right === null ? [] : (() => {
    const all = right.view.kinds.map((kind, index) => ({ id: kind.columnId, name: right.view.columns[index]! }))
    const selected = all.filter(item => keyMappings.some(mapping => mapping.rightColumnId === item.id))
    const filtered = all.filter(item => item.name.toLocaleLowerCase('en-US').includes(rightKeySearch.toLocaleLowerCase('en-US')) && !selected.some(chosen => chosen.id === item.id))
    return [...selected, ...filtered].slice(0, KEY_OPTION_LIMIT)
  })()
  const renameOptions = [
    ...(left === null ? [] : leftNonKeyColumns.map(kind => ({ value: 'left:' + kind.columnId, label: 'Left — ' + left.view.columns[left.view.kinds.findIndex(item => item.columnId === kind.columnId)] }))),
    ...(right === null ? [] : rightNonKeyColumns.map(kind => ({ value: 'right:' + kind.columnId, label: 'Right — ' + right.view.columns[right.view.kinds.findIndex(item => item.columnId === kind.columnId)] }))),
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
    setJoined(null)
    setDownloadMessage(null)
    const otherSize = side === 'left' ? rightSize : leftSize
    if (!file.name.toLocaleLowerCase('en-US').endsWith('.csv') && file.type !== 'text/csv') {
      setReading(false)
      setError('Choose a CSV file for the ' + side + ' source.')
      return
    }
    if (file.size + otherSize > MAX_JOIN_INPUT_BYTES) {
      setReading(false)
      setError('The two selected files exceed the 100 MiB combined join limit.')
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
      const columns = columnDisplayNames(imported.dataset.columns)
      const columnIds = imported.dataset.columns.map(column => column.id)
      const dataset = sourceView(file.name, 'join-' + side + '-' + file.name, revision, imported.dataset.rows, columns, columnIds)
      const warningMessages = imported.warnings.map(warning => warning.message)
      if (side === 'left') {
        setLeft(dataset)
        setLeftSize(file.size)
        setLeftWarnings(warningMessages)
        resetJoinOptionsForSources(dataset, right)
      } else {
        setRight(dataset)
        setRightSize(file.size)
        setRightWarnings(warningMessages)
        resetJoinOptionsForSources(left, dataset)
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
    setJoined(null)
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
    setJoined(null)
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
    setJoined(null)
  }

  function removeKeyMapping(index: number) {
    setKeyMappings(current => current.filter((_, mappingIndex) => mappingIndex !== index))
    setKeyColumnNames(current => current.filter((_, nameIndex) => nameIndex !== index))
    setAnalysis(null)
    setJoined(null)
  }

  function applyRename() {
    if (renameTarget === '' || renameName.trim() === '') return
    setRenames(current => ({ ...current, [renameTarget]: renameName.trim() }))
    setRenameName('')
    setAnalysis(null)
    setJoined(null)
  }

  function removeRename(target: string) {
    setRenames(current => { const next = { ...current }; delete next[target]; return next })
    setAnalysis(null)
    setJoined(null)
  }

  function runAnalysis() {
    if (left === null || right === null) return
    const result = analyzeJoin(left, right, options)
    setAnalysis(result)
    setJoined(null)
    setDownloadMessage(null)
    setError(null)
  }

  function createJoin() {
    if (left === null || right === null || analysis === null || !analysis.ok || !analysis.canExecute) return
    const result = executeJoin(left, right, options)
    setJoined(result)
    setDownloadMessage(null)
    setError(result.ok ? null : result.errors.map(item => item.message).join(' '))
  }

  function downloadJoinedCsv() {
    if (joined === null || !joined.ok) return
    const dataset = {
      columns: joined.dataset.columns.map(column => ({
        id: column.id,
        name: column.name,
        occurrence: 1,
        rawHeader: column.name,
        synthetic: false,
      })),
      rows: joined.dataset.rows.map(row => row as string[]),
    }
    const exported = createExportFile(dataset, undefined, {
      bom: true,
      newline: 'crlf',
      mitigateFormulaLike: true,
      delimiter: ',',
    })
    downloadBytes(exported.bytes, 'joined-dataset.csv', 'text/csv;charset=utf-8')
    setDownloadMessage('Downloaded joined-dataset.csv. Common formula-like values were prefixed where detected.')
  }

  function downloadJoinLineage() {
    if (joined === null || !joined.ok) return
    const bytes = new TextEncoder().encode(JSON.stringify({
      sources: joined.dataset.sources,
      rowOrigins: joined.dataset.rowOrigins,
      summary: joined.summary,
    }, null, 2))
    downloadBytes(bytes, 'joined-dataset-lineage.json', 'application/json;charset=utf-8')
    setDownloadMessage('Downloaded joined-dataset-lineage.json with both source row references.')
  }

  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">Relational joins</h1>
        <p className={PROSE}>Combine columns from two datasets using explicit key mappings. Review exact row counts and duplicate-key fan-out before creating the joined result.</p>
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
        <p className={PROSE_SMALL}>Each source uses Tabelform's worker-backed CSV parser with an independent UTF-8, Windows-1252 or ISO-8859-1 encoding choice and a 50 MiB file limit; the two files may total up to 100 MiB. The join core also accepts validated Excel worksheet views, but this first UI pass selects CSV files.</p>
        {reading && <p role="status" className={PROSE}>Reading selected file…</p>}
      </div>
      {left !== null && right !== null && (
        <>
          <div className={CARD}>
            <h2 className={SECTION_TITLE}>2. Define join keys and output columns</h2>
            <label className={FIELD}>
              <span>Join type</span>
              <select value={joinType} onChange={event => { setJoinType(event.currentTarget.value as JoinType); setAnalysis(null); setJoined(null) }}>
                <option value="inner">Inner — matched rows only</option>
                <option value="left">Left — all left rows</option>
                <option value="right">Right — all right rows</option>
                <option value="full">Full outer — all rows from both sides</option>
              </select>
            </label>
            <label className={FIELD}>
              <span>Key normalization</span>
              <select value={normalization} onChange={event => { setNormalization(event.currentTarget.value as JoinKeyNormalization); setAnalysis(null); setJoined(null) }}>
                <option value="exact">Exact, case-sensitive</option>
                <option value="trim">Trim surrounding whitespace</option>
                <option value="trim-case-insensitive">Trim and ignore case (en-US)</option>
              </select>
            </label>
            <p className={PROSE_SMALL}>Blank and whitespace-only key components never match, including other blank keys. Duplicate keys create every matching row pair; review the exact cardinality before execution.</p>
            <div className="flex flex-col gap-3">
              <h3 className="font-semibold text-ink">Key-column pairs</h3>
              {keyMappings.length === 0 && <p className={PROSE_SMALL}>No same-name key pair was found. Add a key pair and verify both selected columns before analysis.</p>}
              <div className="grid gap-3 md:grid-cols-2">
                <label className={FIELD}><span>Find left key columns</span><input value={leftKeySearch} onChange={event => setLeftKeySearch(event.currentTarget.value)} placeholder="Search column names" /></label>
                <label className={FIELD}><span>Find right key columns</span><input value={rightKeySearch} onChange={event => setRightKeySearch(event.currentTarget.value)} placeholder="Search column names" /></label>
              </div>
              {(left.view.columns.length > KEY_OPTION_LIMIT || right.view.columns.length > KEY_OPTION_LIMIT) && <p className={PROSE_SMALL}>Search to find key columns; at most 500 matching options are listed at once.</p>}
              {keyMappings.map((mapping, index) => (
                <div key={index} className="grid gap-2 md:grid-cols-[1fr_1fr_1fr_auto]">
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
                  <input value={keyColumnNames[index] ?? ''} onChange={event => { const value = event.currentTarget.value; setKeyColumnNames(current => current.map((name, nameIndex) => nameIndex === index ? value : name)); setAnalysis(null); setJoined(null) }} />
                </label>
              ))}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className={FIELD}><span>Left conflict suffix</span><input value={leftSuffix} onChange={event => { setLeftSuffix(event.currentTarget.value); setAnalysis(null); setJoined(null) }} /></label>
              <label className={FIELD}><span>Right conflict suffix</span><input value={rightSuffix} onChange={event => { setRightSuffix(event.currentTarget.value); setAnalysis(null); setJoined(null) }} /></label>
            </div>
            <div className="flex flex-col gap-3">
              <h3 className="font-semibold text-ink">Rename non-key output columns (optional)</h3>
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
            <button type="button" className={BTN_PRIMARY} onClick={runAnalysis}>Analyze join cardinality</button>
          </div>
          {analysis !== null && (
            <div className={CARD}>
              <h2 className={SECTION_TITLE}>3. Cardinality analysis</h2>
              {analysis.ok ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div><strong>{analysis.summary.outputRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Projected output rows</p></div>
                    <div><strong>{analysis.summary.matchedPairs.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Matched row pairs</p></div>
                    <div><strong>{analysis.summary.leftUnmatchedRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Unmatched left rows</p></div>
                    <div><strong>{analysis.summary.rightUnmatchedRows.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Unmatched right rows</p></div>
                    <div><strong>{analysis.summary.duplicateKeyGroups.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Duplicate key groups</p></div>
                    <div><strong>{analysis.summary.maxFanOut.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Maximum pair fan-out</p></div>
                    <div><strong>{analysis.summary.missingKeyRowsLeft.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Missing left keys</p></div>
                    <div><strong>{analysis.summary.missingKeyRowsRight.toLocaleString('en-US')}</strong><p className={PROSE_SMALL}>Missing right keys</p></div>
                  </div>
                  <div>
                    <h3 className="font-semibold text-ink">Projected output schema</h3>
                    <p className={PROSE_SMALL}>{analysis.columns.slice(0, 50).map(column => column.name).join(' · ')}</p>
                    {analysis.columns.length > 50 && <p className={PROSE_SMALL}>Showing the first 50 of {analysis.columns.length.toLocaleString('en-US')} output columns.</p>}
                  </div>
                  {analysis.summary.rowMultiplication && <p role="alert" className={ALERT_CARD}>Duplicate keys will multiply rows. A key group can create up to {analysis.summary.maxFanOut.toLocaleString('en-US')} output pairs. Review the samples before execution.</p>}
                  {analysis.duplicateKeySamples.length > 0 && (
                    <div className="overflow-x-auto">
                      <h3 className="font-semibold text-ink">Duplicate-key samples</h3>
                      <table className="min-w-full border-collapse text-sm">
                        <thead><tr><th className="border-b border-line px-3 py-2 text-left">Key values</th><th className="border-b border-line px-3 py-2 text-right">Left rows</th><th className="border-b border-line px-3 py-2 text-right">Right rows</th><th className="border-b border-line px-3 py-2 text-right">Output pairs</th></tr></thead>
                        <tbody>{analysis.duplicateKeySamples.map((sample, index) => <tr key={index}><td className="border-b border-line px-3 py-2">{sample.keyValues.join(' · ')}</td><td className="border-b border-line px-3 py-2 text-right">{sample.leftCount}</td><td className="border-b border-line px-3 py-2 text-right">{sample.rightCount}</td><td className="border-b border-line px-3 py-2 text-right">{sample.outputPairs.toLocaleString('en-US')}</td></tr>)}</tbody>
                      </table>
                      {analysis.duplicateKeySamplesTruncated && <p className={PROSE_SMALL}>Duplicate-key samples are truncated; aggregate group counts remain exact.</p>}
                    </div>
                  )}
                  {analysis.executionBlockers.length > 0 && <div role="alert" className={ALERT_CARD}>{analysis.executionBlockers.map(item => <p key={item.code}>{item.message}</p>)}</div>}
                  <button type="button" className={BTN_PRIMARY} onClick={createJoin} disabled={!analysis.canExecute}>Create joined dataset</button>
                </>
              ) : (
                <p role="alert" className={ALERT_CARD}>{analysis.errors.map(item => item.message).join(' ')}</p>
              )}
            </div>
          )}
          {joined?.ok && (
            <div className={CARD}>
              <h2 className={SECTION_TITLE}>4. Joined dataset preview</h2>
              <p className={PROSE}>{joined.dataset.rowCount.toLocaleString('en-US')} rows · {joined.dataset.columns.length.toLocaleString('en-US')} columns. Both source datasets remain unchanged.</p>
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse text-sm">
                  <thead><tr>{joined.dataset.columns.slice(0, PREVIEW_COLUMN_LIMIT).map(column => <th key={column.id} scope="col" className="border-b border-line px-3 py-2 text-left">{column.name}</th>)}</tr></thead>
                  <tbody>{joined.dataset.rows.slice(0, 10).map((row, rowIndex) => <tr key={rowIndex}>{row.slice(0, PREVIEW_COLUMN_LIMIT).map((cell, columnIndex) => <td key={columnIndex} className="border-b border-line px-3 py-2">{cell || '—'}</td>)}</tr>)}</tbody>
                </table>
              </div>
              <p className={PROSE_SMALL}>Showing up to 10 rows and the first 50 columns. The companion lineage JSON retains both source row references for every output row.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BTN_PRIMARY} onClick={downloadJoinedCsv}>Download joined CSV</button>
                <button type="button" className={BTN_SECONDARY} onClick={downloadJoinLineage}>Download join lineage JSON</button>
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
