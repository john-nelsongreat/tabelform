import { useEffect, useMemo, useState } from 'react'

import { columnDisplayNames } from '../core/import/dataset'
import type { Column, Dataset } from '../core/types'
import { revealHiddenCharacters } from './hidden-characters'

/** BEHAVIOR section 11: both views show 100 rows per page plus the exact total. */
export const PAGE_SIZE = 100

/**
 * D6: a cell belongs to a numeric column only when the whole value is an integer or a
 * decimal number. Anything else (currency signs, thousands separators, scientific
 * notation, leading text) keeps the column left-aligned.
 */
export const NUMERIC_CELL = /^-?(?:\d+|\d*\.\d+)$/

/** Rows inspected per column, so a 100k-row dataset costs the same classification as a small one. */
const NUMERIC_SAMPLE_ROWS = 200

/**
 * One flag per column. A column with no non-empty sampled value is *not* numeric: an empty
 * column must not be right-aligned on the strength of an assertion nothing was checked against.
 */
function numericColumnFlags(rows: readonly (readonly string[])[], columnCount: number): boolean[] {
  const sampleHeight = Math.min(rows.length, NUMERIC_SAMPLE_ROWS)
  return Array.from({ length: columnCount }, (_, columnIndex) => {
    let nonEmpty = 0
    for (let rowIndex = 0; rowIndex < sampleHeight; rowIndex += 1) {
      const cell = rows[rowIndex]?.[columnIndex]
      if (cell === undefined || cell === '') continue
      if (!NUMERIC_CELL.test(cell)) return false
      nonEmpty += 1
    }
    return nonEmpty > 0
  })
}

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
  /** 1-based source row reference from a quality finding. */
  focusRowIndex?: number | null
  /** Stable column id from a quality finding. */
  focusColumnId?: string | null
  /** Unique prefix when more than one table is mounted in a view. */
  idPrefix?: string
}

export function PagedTable({
  dataset,
  caption,
  regionLabel,
  emptyMessage,
  showHidden,
  isCellChanged,
  focusRowIndex = null,
  focusColumnId = null,
  idPrefix = 'dataset',
}: PagedTableProps) {
  const [requestedPage, setRequestedPage] = useState(0)
  const displayNames = columnDisplayNames(dataset.columns)
  const numericColumns = useMemo(
    () => numericColumnFlags(dataset.rows, dataset.columns.length),
    [dataset],
  )
  const pageCount = Math.max(1, Math.ceil(dataset.rows.length / PAGE_SIZE))
  const pageIndex = Math.min(requestedPage, pageCount - 1)
  const start = pageIndex * PAGE_SIZE
  const pageRows = dataset.rows.slice(start, start + PAGE_SIZE)

  useEffect(() => {
    if (focusRowIndex === null) return
    let active = true
    queueMicrotask(() => {
      if (active) setRequestedPage(Math.floor((focusRowIndex - 1) / PAGE_SIZE))
    })
    return () => { active = false }
  }, [focusRowIndex])

  useEffect(() => {
    if (focusRowIndex === null) return
    const targetPage = Math.floor((focusRowIndex - 1) / PAGE_SIZE)
    if (pageIndex !== targetPage) return
    const row = document.getElementById(`${idPrefix}-row-${focusRowIndex}`)
    if (row !== null) {
      if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' })
      row.focus()
    }
  }, [focusRowIndex, idPrefix, pageIndex])

  useEffect(() => {
    if (focusColumnId === null) return
    const column = document.getElementById(`${idPrefix}-column-${focusColumnId}`)
    if (column !== null && typeof column.scrollIntoView === 'function') {
      column.scrollIntoView({ block: 'nearest', inline: 'center' })
    }
  }, [focusColumnId, idPrefix])

  return (
    <>
      <div
        role="region"
        aria-label={regionLabel}
        tabIndex={0}
        className="max-h-[60vh] overflow-auto rounded-lg border border-line bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <table className="w-full min-w-max border-collapse text-left text-sm">
          <caption className="caption-top px-[var(--cs-cell-pad-x)] py-2 text-xs text-ink-muted">{caption}</caption>
          <thead>
            <tr>
              {dataset.columns.map((column, index) => {
                const displayName = displayNames[index] ?? column.name
                const badge = columnBadge(column)
                const numeric = numericColumns[index] ?? false
                // An inset shadow, not border-b: a collapsed table border is painted with the table,
                // so it scrolls away and leaves a sticky header with no bottom rule.
                return (
                  <th
                    id={`${idPrefix}-column-${column.id}`}
                    key={column.id}
                    scope="col"
                    className={`sticky top-0 z-10 bg-surface px-[var(--cs-cell-pad-x)] py-2 align-top font-semibold text-ink shadow-[inset_0_-1px_0_var(--cs-border)] ${
                      numeric ? 'text-end' : 'text-start'
                    }`}
                  >
                    <span className="block whitespace-pre-wrap">{displayName}</span>
                    {badge !== null && (
                      <span className="mt-0.5 block text-xs italic text-ink-muted">{badge}</span>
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
                <tr id={`${idPrefix}-row-${rowIndex + 1}`} key={rowIndex} tabIndex={-1} className={offset % 2 === 1 ? 'bg-surface-muted' : 'bg-surface'}>
                  {row.map((cell, columnIndex) => {
                    const changed = isCellChanged?.(rowIndex, columnIndex) ?? false
                    const numeric = numericColumns[columnIndex] ?? false
                    return (
                      <td
                        key={columnIndex}
                        data-changed={changed ? 'true' : undefined}
                        className={`border-b border-line px-[var(--cs-cell-pad-x)] py-[var(--cs-cell-pad-y)] align-top text-ink ${
                          numeric ? 'font-mono tabular-nums text-end' : 'text-start'
                        } ${changed ? 'bg-warning-soft' : ''}`}
                      >
                        <span className="block whitespace-pre-wrap">
                          {showHidden ? revealHiddenCharacters(cell) : cell}
                        </span>
                        {changed && (
                          <span className="mt-0.5 block text-xs font-semibold text-warning">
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
                <td colSpan={dataset.columns.length} className="px-[var(--cs-cell-pad-x)] py-2 text-ink-muted">
                  {emptyMessage}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-muted">
          Showing {pageRows.length.toLocaleString('en-US')} of{' '}
          {dataset.rows.length.toLocaleString('en-US')} rows
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-ink-muted">
            Page {pageIndex + 1} of {pageCount}
          </p>
          <button
            type="button"
            disabled={pageIndex === 0}
            onClick={() => setRequestedPage(pageIndex - 1)}
            className="rounded-md border border-line-strong px-3 py-1.5 text-sm text-ink-muted hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={pageIndex >= pageCount - 1}
            onClick={() => setRequestedPage(pageIndex + 1)}
            className="rounded-md border border-line-strong px-3 py-1.5 text-sm text-ink-muted hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
          >
            Next
          </button>
        </div>
      </div>
    </>
  )
}
