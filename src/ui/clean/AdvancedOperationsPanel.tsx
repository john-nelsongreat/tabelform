import { useState } from 'react'
import type { Column } from '../../core/types'
import type { Operation } from '../../core/schemas/operations'
import { BTN_PRIMARY, FIELD, PROSE_SMALL } from '../styles'

interface AdvancedOperationsPanelProps {
  columns: readonly Column[]
  displayNames: readonly string[]
  onPreview: (operation: Operation) => void
}

export function AdvancedOperationsPanel({ columns, displayNames, onPreview }: AdvancedOperationsPanelProps) {
  const [mode, setMode] = useState<'filter' | 'sort' | 'transform'>('filter')
  const [columnId, setColumnId] = useState(columns[0]?.id ?? '')
  const [dataType, setDataType] = useState<'text' | 'number' | 'date' | 'boolean'>('text')
  const [condition, setCondition] = useState('equals')
  const [value, setValue] = useState('')
  const [direction, setDirection] = useState<'ascending' | 'descending'>('ascending')
  const [empty, setEmpty] = useState<'first' | 'last'>('last')
  const [replacement, setReplacement] = useState('')
  const selectableColumns = columns.filter((item) => !item.synthetic && item.name !== '')
  const selected = selectableColumns.find((column) => column.id === columnId) ?? selectableColumns[0]
  const displayName = selected ? displayNames[columns.indexOf(selected)] ?? selected.name : ''
  const column = selected ? { name: selected.name, occurrence: selected.occurrence } : null

  function submit(): void {
    if (column === null || selected?.synthetic || selected.name === '') return
    if (mode === 'sort') {
      onPreview({ type: 'sortRows', keys: [{ column, direction, dataType, empty, caseSensitive: false }] })
      return
    }
    const filterCondition = {
      kind: condition as 'equals' | 'not-equals' | 'contains' | 'starts-with' | 'ends-with' | 'greater-than' | 'greater-or-equal' | 'less-than' | 'less-or-equal' | 'is-blank' | 'is-not-blank',
      value,
      dataType,
      caseSensitive: false,
      trimValues: true,
    }
    if (mode === 'filter') {
      onPreview({ type: 'filterRows', column, condition: filterCondition, keepMatches: true })
      return
    }
    onPreview({ type: 'conditionalTransform', column, condition: filterCondition, action: { kind: 'set-value', value: replacement } })
  }

  return (
    <section aria-labelledby="advanced-operations-heading" className="flex flex-col gap-3 rounded-lg border border-line p-3">
      <div>
        <h2 id="advanced-operations-heading" className="font-semibold text-ink">Advanced operations</h2>
        <p className={PROSE_SMALL}>Filter rows, sort by a typed value, or conditionally transform matching cells. Every change is previewed before it is added.</p>
      </div>
      <label className="flex flex-col gap-1 text-sm">Operation
        <select className={FIELD} value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
          <option value="filter">Filter rows</option>
          <option value="sort">Sort rows</option>
          <option value="transform">Conditional transform</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">Column
        <select className={FIELD} value={selected?.id ?? ''} onChange={(event) => setColumnId(event.target.value)}>
          {selectableColumns.map((item) => (
            <option key={item.id} value={item.id}>{displayNames[columns.indexOf(item)] ?? item.name}</option>
          ))}
        </select>
      </label>
      {mode === 'sort' ? (
        <>
          <label className="flex flex-col gap-1 text-sm">Value type
            <select className={FIELD} value={dataType} onChange={(event) => setDataType(event.target.value as typeof dataType)}>
              <option value="text">Text</option><option value="number">Number</option><option value="date">ISO date</option><option value="boolean">Boolean</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">Direction
            <select className={FIELD} value={direction} onChange={(event) => setDirection(event.target.value as typeof direction)}>
              <option value="ascending">Ascending</option><option value="descending">Descending</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">Empty / invalid values
            <select className={FIELD} value={empty} onChange={(event) => setEmpty(event.target.value as typeof empty)}>
              <option value="last">Last</option><option value="first">First</option>
            </select>
          </label>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-sm">Condition
            <select className={FIELD} value={condition} onChange={(event) => setCondition(event.target.value)}>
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
                <select className={FIELD} value={dataType} onChange={(event) => setDataType(event.target.value as typeof dataType)}>
                  <option value="text">Text</option><option value="number">Number</option><option value="date">ISO date</option><option value="boolean">Boolean</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">Compare value
                <input className={FIELD} value={value} onChange={(event) => setValue(event.target.value)} maxLength={1000} />
              </label>
            </>
          )}
          {mode === 'transform' && (
            <label className="flex flex-col gap-1 text-sm">Replace matching cell with
              <input className={FIELD} value={replacement} onChange={(event) => setReplacement(event.target.value)} maxLength={1000} />
            </label>
          )}
        </>
      )}
      <p className={PROSE_SMALL}>Selected: {displayName || 'No selectable column'}. Invalid typed values do not match numeric, date or boolean comparisons.</p>
      <button type="button" className={BTN_PRIMARY} onClick={submit} disabled={column === null || selected?.synthetic || selected?.name === '' || (mode !== 'sort' && !['is-blank', 'is-not-blank'].includes(condition) && value.length === 0)}>
        Preview advanced operation
      </button>
    </section>
  )
}
