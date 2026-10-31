import { useState } from 'react'

import type { Dataset } from '../core/types'
import { PagedTable } from './PagedTable'

export interface PreviewTableProps {
  dataset: Dataset
  fileName: string
}

export function PreviewTable({ dataset, fileName }: PreviewTableProps) {
  const [showHidden, setShowHidden] = useState(false)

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

      <PagedTable
        dataset={dataset}
        caption={`${fileName} — cells are shown as imported text, never as markup.`}
        regionLabel="Table preview rows"
        emptyMessage="The header has no data records under it."
        showHidden={showHidden}
      />
    </section>
  )
}
