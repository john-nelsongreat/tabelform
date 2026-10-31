import type { Column } from '../../core/types'

interface ColumnChecklistProps {
  idPrefix: string
  legend: string
  columns: readonly Column[]
  displayNames: readonly string[]
  selectedIds: readonly string[]
  emptyMessage: string
  onToggle: (id: string, checked: boolean) => void
}

export function ColumnChecklist({
  idPrefix,
  legend,
  columns,
  displayNames,
  selectedIds,
  emptyMessage,
  onToggle,
}: ColumnChecklistProps) {
  const selectedCount = columns.filter(
    (column) => selectedIds.includes(column.id) && column.name !== '' && !column.synthetic,
  ).length

  return (
    <fieldset className="flex flex-col gap-2 rounded-md border border-slate-200 p-3">
      <legend className="px-1 text-sm font-medium text-slate-700">{legend}</legend>
      <ul className="flex flex-col gap-2">
        {columns.map((column, index) => {
          const label = displayNames[index] ?? column.name
          const unavailable = column.name === '' || column.synthetic
          const reason = column.synthetic
            ? 'Added column; only All columns can include it.'
            : 'No header name; only All columns can include it.'
          return (
            <li key={column.id} className="flex flex-col gap-0.5">
              <span className="flex items-center gap-2">
                <input
                  id={`${idPrefix}-${column.id}`}
                  type="checkbox"
                  checked={selectedIds.includes(column.id)}
                  disabled={unavailable}
                  onChange={(event) => onToggle(column.id, event.target.checked)}
                  className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed"
                />
                <label
                  htmlFor={`${idPrefix}-${column.id}`}
                  className={`text-sm ${unavailable ? 'text-slate-500' : 'text-slate-700'}`}
                >
                  {label}
                </label>
              </span>
              {unavailable && <span className="pl-6 text-xs text-slate-500">{reason}</span>}
            </li>
          )
        })}
      </ul>
      {selectedCount === 0 && <p className="text-sm text-amber-800">{emptyMessage}</p>}
    </fieldset>
  )
}
