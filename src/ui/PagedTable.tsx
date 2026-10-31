import { useState } from 'react'

import { columnDisplayNames } from '../core/import/dataset'
import type { Column, Dataset } from '../core/types'
import { revealHiddenCharacters } from './hidden-characters'

/** BEHAVIOR section 11: both views show 100 rows per page plus the exact total. */
export const PAGE_SIZE = 100

/**
 * A word, not only styling: a column that got its name from nowhere must read as
 * "No header" and a column added for extra cells must read as "Added".
 */
function columnBadge(column: Column): string | null {
  if (column.synthetic) return 'Added'
  if (column.name === '') return 'No header'
  return null
}

export interface PagedTableProps {
  dataset: Dataset
  caption: string
  regionLabel: string
  emptyMessage: string
  showHidden: boolean
  /** Absolute row index in `dataset`; used by the cleaning view to mark changed cells. */
  isCellChanged?: (rowIndex: number, columnIndex: number) => boolean
}

export function PagedTable({
  dataset,
  caption,
  regionLabel,
  emptyMessage,
  showHidden,
  isCellChanged,
}: PagedTableProps) {
  const [requestedPage, setRequestedPage] = useState(0)
  const displayNames = columnDisplayNames(dataset.columns)
  const pageCount = Math.max(1, Math.ceil(dataset.rows.length / PAGE_SIZE))
  const pageIndex = Math.min(requestedPage, pageCount - 1)
  const start = pageIndex * PAGE_SIZE
  const pageRows = dataset.rows.slice(start, start + PAGE_SIZE)

  return (
    <>
      <div
        role="region"
        aria-label={regionLabel}
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
      >
        <table className="w-full min-w-max border-collapse text-left text-sm">
          <caption className="caption-top px-3 py-2 text-xs text-slate-500">{caption}</caption>
          <thead>
            <tr>
              {dataset.columns.map((column, index) => {
                const displayName = displayNames[index] ?? column.name
                const badge = columnBadge(column)
                return (
                  <th
                    key={column.id}
                    scope="col"
                    className={`border-b border-slate-200 px-3 py-2 align-top ${
                      badge === null ? 'font-semibold text-slate-900' : 'font-semibold text-slate-500'
                    }`}
                  >
                    <span className="block whitespace-pre-wrap">{displayName}</span>
                    {badge !== null && (
                      <span className="mt-0.5 block text-xs italic text-slate-500">{badge}</span>
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row, offset) => {
              const rowIndex = start + offset
              return (
                <tr key={rowIndex}>
                  {row.map((cell, columnIndex) => {
                    const changed = isCellChanged?.(rowIndex, columnIndex) ?? false
                    return (
                      <td
                        key={columnIndex}
                        data-changed={changed ? 'true' : undefined}
                        className={`border-b border-slate-100 px-3 py-1.5 align-top ${
                          changed ? 'bg-amber-50 text-slate-900' : 'text-slate-800'
                        }`}
                      >
                        <span className="block whitespace-pre-wrap">
                          {showHidden ? revealHiddenCharacters(cell) : cell}
                        </span>
                        {changed && (
                          <span className="mt-0.5 block text-xs font-semibold text-amber-900">
                            Changed
                          </span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
            {dataset.rows.length === 0 && (
              <tr>
                <td colSpan={dataset.columns.length} className="px-3 py-2 text-slate-500">
                  {emptyMessage}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">
          Showing {pageRows.length.toLocaleString('en-US')} of{' '}
          {dataset.rows.length.toLocaleString('en-US')} rows
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-slate-600">
            Page {pageIndex + 1} of {pageCount}
          </p>
          <button
            type="button"
            disabled={pageIndex === 0}
            onClick={() => setRequestedPage(pageIndex - 1)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={pageIndex >= pageCount - 1}
            onClick={() => setRequestedPage(pageIndex + 1)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Next
          </button>
        </div>
      </div>
    </>
  )
}
