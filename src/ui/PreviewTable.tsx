import { useState } from 'react'

import { columnDisplayNames } from '../core/import/dataset'
import type { Column, Dataset } from '../core/types'

/** BEHAVIOR section 10: the preview shows the first 100 data rows plus the total count. */
const PREVIEW_ROW_LIMIT = 100

// Built from codepoints so the characters this reveals never have to appear in the source.
const MIDDLE_DOT = String.fromCharCode(0xb7)
const RIGHT_ARROW = String.fromCharCode(0x2192)
const RETURN_SIGN = String.fromCharCode(0x21b5)

/**
 * A display-only substitution: the dataset cells are never changed, so cleaning and export
 * keep the original characters.
 */
function revealHiddenCharacters(text: string): string {
  return text
    .replaceAll(' ', MIDDLE_DOT)
    .replaceAll('\t', RIGHT_ARROW)
    .replaceAll('\r', RETURN_SIGN)
    .replaceAll('\n', RETURN_SIGN)
}

/**
 * A word, not only styling: a column that got its name from nowhere must read as
 * "No header" and a column added for extra cells must read as "Added" (BEHAVIOR section 10,
 * which also keeps both out of the recipe scope picker).
 */
function columnBadge(column: Column): string | null {
  if (column.synthetic) return 'Added'
  if (column.name === '') return 'No header'
  return null
}

export interface PreviewTableProps {
  dataset: Dataset
  fileName: string
}

export function PreviewTable({ dataset, fileName }: PreviewTableProps) {
  const [showHidden, setShowHidden] = useState(false)
  const displayNames = columnDisplayNames(dataset.columns)
  const previewRows = dataset.rows.slice(0, PREVIEW_ROW_LIMIT)

  return (
    <section aria-labelledby="table-preview-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="table-preview-heading" className="text-lg font-semibold text-slate-900">
          Table preview
        </h2>
        <button
          type="button"
          aria-pressed={showHidden}
          onClick={() => setShowHidden((current) => !current)}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        >
          {showHidden ? 'Hide hidden characters' : 'Show hidden characters'}
        </button>
      </div>

      <div
        role="region"
        aria-label="Table preview rows"
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
      >
        <table className="w-full min-w-max border-collapse text-left text-sm">
          <caption className="caption-top px-3 py-2 text-xs text-slate-500">
            {fileName} &mdash; cells are shown as imported text, never as markup.
          </caption>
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
            {previewRows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, columnIndex) => (
                  <td key={columnIndex} className="border-b border-slate-100 px-3 py-1.5 align-top text-slate-800">
                    <span className="block whitespace-pre-wrap">
                      {showHidden ? revealHiddenCharacters(cell) : cell}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
            {dataset.rows.length === 0 && (
              <tr>
                <td colSpan={dataset.columns.length} className="px-3 py-2 text-slate-500">
                  The header has no data records under it.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="text-sm text-slate-600">
        Showing {previewRows.length.toLocaleString('en-US')} of {dataset.rows.length.toLocaleString('en-US')} rows
      </p>
    </section>
  )
}
