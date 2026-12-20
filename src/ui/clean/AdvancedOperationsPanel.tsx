import { useState } from 'react'
import type { Column } from '../../core/types'
import type { Operation } from '../../core/schemas/operations'
import { BTN_PRIMARY, FIELD, PROSE_SMALL } from '../styles'

type FilterKind = 'equals' | 'not-equals' | 'contains' | 'starts-with' | 'ends-with' | 'greater-than' | 'greater-or-equal' | 'less-than' | 'less-or-equal' | 'is-blank' | 'is-not-blank'
interface FilterCondition { columnId: string; kind: FilterKind; value: string; dataType: 'text' | 'number' | 'date' | 'boolean' }

interface AdvancedOperationsPanelProps {
  columns: readonly Column[]
  displayNames: readonly string[]
  onPreview: (operation: Operation) => void
  onFormChange: () => void
}

export function AdvancedOperationsPanel({ columns, displayNames, onPreview, onFormChange }: AdvancedOperationsPanelProps) {
  const [mode, setMode] = useState<'filter' | 'sort' | 'transform' | 'calculated'>('filter')
  const [columnId, setColumnId] = useState(columns[0]?.id ?? '')
  const [dataType, setDataType] = useState<'text' | 'number' | 'date' | 'boolean'>('text')
  const [condition, setCondition] = useState('equals')
  const [value, setValue] = useState('')
  const [direction, setDirection] = useState<'ascending' | 'descending'>('ascending')
  const [empty, setEmpty] = useState<'first' | 'last'>('last')
  const [replacement, setReplacement] = useState('')
  const [calculatedName, setCalculatedName] = useState('')
  const [expression, setExpression] = useState('')
  const [filterConditions, setFilterConditions] = useState<FilterCondition[]>([{ columnId: columns[0]?.id ?? '', kind: 'equals', value: '', dataType: 'text' }])
  const [filterMatch, setFilterMatch] = useState<'all' | 'any'>('all')
  const [sortColumnIds, setSortColumnIds] = useState<string[]>(columns.filter((item) => !item.synthetic && item.name !== '').slice(0, 2).map((item) => item.id))
  const selectableColumns = columns.filter((item) => !item.synthetic && item.name !== '')
  const activeSortColumnIds = sortColumnIds.filter((id) => selectableColumns.some((item) => item.id === id))
  const selected = selectableColumns.find((column) => column.id === columnId) ?? selectableColumns[0]
  const displayName = selected ? displayNames[columns.indexOf(selected)] ?? selected.name : ''
  const column = selected ? { name: selected.name, occurrence: selected.occurrence } : null

  function update<T>(setter: (value: T) => void, nextValue: T): void {
    setter(nextValue)
    onFormChange()
  }

  function submit(): void {
    if (mode === 'calculated') {
      if (calculatedName.trim() !== '' && expression.trim() !== '') onPreview({ type: 'addCalculatedColumn', name: calculatedName, expression })
      return
    }
    if (mode === 'filter') {
      const conditions = filterConditions.flatMap((item) => {
        const selectedColumn = selectableColumns.find((candidate) => candidate.id === item.columnId) ?? selectableColumns[0]
        if (selectedColumn === undefined) return []
        const blank = item.kind === 'is-blank' || item.kind === 'is-not-blank'
        return [{
          column: { name: selectedColumn.name, occurrence: selectedColumn.occurrence },
          condition: blank
            ? { kind: item.kind }
            : { kind: item.kind, value: item.value, dataType: item.dataType, caseSensitive: false, trimValues: true },
        }]
      })
      if (conditions.length === filterConditions.length) onPreview({ type: 'filterRows', conditions, match: filterMatch, keepMatches: true })
      return
    }
    if (mode === 'sort') {
      const keys = activeSortColumnIds.map((id) => columns.find((item) => item.id === id)).filter((item): item is Column => item !== undefined && !item.synthetic && item.name !== '').map((item) => ({ column: { name: item.name, occurrence: item.occurrence }, direction, dataType, empty, caseSensitive: false }))
      if (keys.length > 0) onPreview({ type: 'sortRows', keys })
      return
    }
    if (column === null || selected === undefined || selected.synthetic || selected.name === '') return
    const filterCondition = {
      kind: condition as FilterKind,
      value,
      dataType,
      caseSensitive: false,
      trimValues: true,
    }
    onPreview({ type: 'conditionalTransform', column, condition: filterCondition, action: { kind: 'set-value', value: replacement } })
  }

  return (
    <section aria-labelledby="advanced-operations-heading" className="flex flex-col gap-3 rounded-lg border border-line p-3">
      <div>
        <h2 id="advanced-operations-heading" className="font-semibold text-ink">Advanced operations</h2>
        <p className={PROSE_SMALL}>Filter rows, sort by a typed value, or conditionally transform matching cells. Every change is previewed before it is added.</p>
      </div>
      <label className="flex flex-col gap-1 text-sm">Advanced operation
        <select className={FIELD} value={mode} onChange={(event) => update(setMode, event.target.value as typeof mode)}>
          <option value="filter">Filter rows</option>
          <option value="sort">Sort rows</option>
          <option value="transform">Conditional transform</option>
          <option value="calculated">Calculated column</option>
        </select>
      </label>
      {mode === 'transform' && <label className="flex flex-col gap-1 text-sm">Column
        <select className={FIELD} value={selected?.id ?? ''} onChange={(event) => update(setColumnId, event.target.value)}>
          {selectableColumns.map((item) => (
            <option key={item.id} value={item.id}>{displayNames[columns.indexOf(item)] ?? item.name}</option>
          ))}
        </select>
      </label>}
      {mode === 'calculated' ? (
        <>
          <label className="flex flex-col gap-1 text-sm">New column name
            <input className={FIELD} value={calculatedName} onChange={(event) => update(setCalculatedName, event.target.value)} maxLength={80} />
          </label>
          <label className="flex flex-col gap-1 text-sm">Expression
            <textarea className={FIELD} rows={3} value={expression} onChange={(event) => update(setExpression, event.target.value)} maxLength={1000} placeholder="NUMBER(COL(&quot;Amount&quot;)) * 1.2" />
          </label>
          <p className={PROSE_SMALL}>Use COL("Header", occurrence) to reference a column. Functions include NUMBER, BOOLEAN, DATE, TEXT, CONCAT, UPPER, LOWER, TRIM, LEN, ABS, ROUND, MIN, MAX, IF, COALESCE, ISBLANK, YEAR, MONTH, DAY and DAYS_BETWEEN.</p>
        </>
      ) : mode === 'filter' ? (
        <>
          <label className="flex flex-col gap-1 text-sm">Match conditions
            <select className={FIELD} value={filterMatch} onChange={(event) => update(setFilterMatch, event.target.value as typeof filterMatch)}>
              <option value="all">All conditions (AND)</option><option value="any">Any condition (OR)</option>
            </select>
          </label>
          {filterConditions.map((item, index) => (
            <fieldset key={index} className="flex flex-col gap-2 rounded-md border border-line p-2 text-sm">
              <legend className="font-medium">Condition {index + 1}</legend>
              <label className="flex flex-col gap-1">Column
                <select className={FIELD} value={item.columnId} onChange={(event) => update(setFilterConditions, filterConditions.map((condition, conditionIndex) => conditionIndex === index ? { ...condition, columnId: event.target.value } : condition))}>
                  {selectableColumns.map((candidate) => <option key={candidate.id} value={candidate.id}>{displayNames[columns.indexOf(candidate)] ?? candidate.name}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1">Condition
                <select className={FIELD} value={item.kind} onChange={(event) => update(setFilterConditions, filterConditions.map((condition, conditionIndex) => conditionIndex === index ? { ...condition, kind: event.target.value as FilterKind } : condition))}>
                  <option value="equals">Equals</option><option value="not-equals">Does not equal</option><option value="contains">Contains</option><option value="starts-with">Starts with</option><option value="ends-with">Ends with</option>
                  <option value="greater-than">Greater than</option><option value="greater-or-equal">At least</option><option value="less-than">Less than</option><option value="less-or-equal">At most</option><option value="is-blank">Is blank</option><option value="is-not-blank">Is not blank</option>
                </select>
              </label>
              {!['is-blank', 'is-not-blank'].includes(item.kind) && (
                <>
                  <label className="flex flex-col gap-1">Value type
                    <select className={FIELD} value={item.dataType} onChange={(event) => update(setFilterConditions, filterConditions.map((condition, conditionIndex) => conditionIndex === index ? { ...condition, dataType: event.target.value as FilterCondition['dataType'] } : condition))}>
                      <option value="text">Text</option><option value="number">Number</option><option value="date">ISO date</option><option value="boolean">Boolean</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">Compare value
                    <input className={FIELD} value={item.value} onChange={(event) => update(setFilterConditions, filterConditions.map((condition, conditionIndex) => conditionIndex === index ? { ...condition, value: event.target.value } : condition))} maxLength={1000} />
                  </label>
                </>
              )}
              {filterConditions.length > 1 && <button type="button" className={BTN_PRIMARY} onClick={() => update(setFilterConditions, filterConditions.filter((_, conditionIndex) => conditionIndex !== index))}>Remove condition</button>}
            </fieldset>
          ))}
          <button type="button" className={BTN_PRIMARY} disabled={filterConditions.length >= 16 || selectableColumns.length === 0} onClick={() => update(setFilterConditions, [...filterConditions, { columnId: selectableColumns[0]?.id ?? '', kind: 'equals', value: '', dataType: 'text' }])}>Add condition</button>
        </>
      ) : mode === 'sort' ? (
        <>
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="font-medium">Sort priority (top to bottom)</legend>
            {selectableColumns.map((item) => (
              <label key={item.id} className="flex items-center gap-2">
                <input type="checkbox" checked={sortColumnIds.includes(item.id)} onChange={(event) => { setSortColumnIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id)); onFormChange() }} />
                {displayNames[columns.indexOf(item)] ?? item.name}
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1 text-sm">Value type
            <select className={FIELD} value={dataType} onChange={(event) => update(setDataType, event.target.value as typeof dataType)}>
              <option value="text">Text</option><option value="number">Number</option><option value="date">ISO date</option><option value="boolean">Boolean</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">Direction
            <select className={FIELD} value={direction} onChange={(event) => update(setDirection, event.target.value as typeof direction)}>
              <option value="ascending">Ascending</option><option value="descending">Descending</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">Empty / invalid values
            <select className={FIELD} value={empty} onChange={(event) => update(setEmpty, event.target.value as typeof empty)}>
              <option value="last">Last</option><option value="first">First</option>
            </select>
          </label>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-sm">Condition
            <select className={FIELD} value={condition} onChange={(event) => update(setCondition, event.target.value)}>
              <option value="equals">Equals</option><option value="not-equals">Does not equal</option>
              <option value="contains">Contains</option><option value="starts-with">Starts with</option><option value="ends-with">Ends with</option>
              <option value="greater-than">Greater than</option><option value="greater-or-equal">At least</option>
              <option value="less-than">Less than</option><option value="less-or-equal">At most</option>
              <option value="is-blank">Is blank</option><option value="is-not-blank">Is not blank</option>
            </select>
          </label>
          {!['is-blank', 'is-not-blank'].includes(condition) && (
            <>
              <label className="flex flex-col gap-1 text-sm">Comparison type
                <select className={FIELD} value={dataType} onChange={(event) => update(setDataType, event.target.value as typeof dataType)}>
                  <option value="text">Text</option><option value="number">Number</option><option value="date">ISO date</option><option value="boolean">Boolean</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">Compare value
                <input className={FIELD} value={value} onChange={(event) => update(setValue, event.target.value)} maxLength={1000} />
              </label>
            </>
          )}
          {mode === 'transform' && (
            <label className="flex flex-col gap-1 text-sm">Replace matching cell with
              <input className={FIELD} value={replacement} onChange={(event) => update(setReplacement, event.target.value)} maxLength={1000} />
            </label>
          )}
        </>
      )}
      {mode === 'transform' && <p className={PROSE_SMALL}>Selected: {displayName || 'No selectable column'}. Invalid typed values do not match numeric, date or boolean comparisons.</p>}
      <button type="button" className={BTN_PRIMARY} onClick={submit} disabled={mode === 'calculated' ? calculatedName.trim().length === 0 || expression.trim().length === 0 : mode === 'sort' ? activeSortColumnIds.length === 0 : mode === 'filter' ? filterConditions.length === 0 || filterConditions.some((item) => !['is-blank', 'is-not-blank'].includes(item.kind) && item.value.length === 0) : column === null || selected === undefined || selected.synthetic || selected.name === '' || (!['is-blank', 'is-not-blank'].includes(condition) && value.length === 0)}>
        Preview advanced operation
      </button>
    </section>
  )
}
