import type { CumulativeReport } from '../../core/operations/types'
import type { Dataset } from '../../core/types'
import { PagedTable } from '../PagedTable'
import { BTN_SECONDARY, BTN_TOGGLE } from '../styles'
import { plural } from './descriptions'

export type TableView = 'imported' | 'cleaned'

interface DataPanelProps {
  fileName: string
  tableDataset: Dataset
  cleaned: Dataset | null
  cumulative: CumulativeReport | undefined
  isApplying: boolean
  view: TableView
  onViewChange: (view: TableView) => void
  showHidden: boolean
  onToggleHidden: () => void
  isCellChanged: (rowIndex: number, columnIndex: number) => boolean
  focusRowIndex?: number | null
  focusColumnId?: string | null
}

export function DataPanel({
  fileName,
  tableDataset,
  cleaned,
  cumulative,
  isApplying,
  view,
  onViewChange,
  showHidden,
  onToggleHidden,
  isCellChanged,
  focusRowIndex = null,
  focusColumnId = null,
}: DataPanelProps) {
  return (
    <section aria-labelledby="data-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="data-heading" className="text-lg font-semibold text-ink">
          Data
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Data view" className="flex gap-2">
            <button
              type="button"
              aria-pressed={view === 'imported'}
              onClick={() => onViewChange('imported')}
              className={BTN_TOGGLE}
            >
              Imported
            </button>
            <button
              type="button"
              aria-pressed={view === 'cleaned'}
              disabled={cleaned === null}
              onClick={() => onViewChange('cleaned')}
              className={BTN_TOGGLE}
            >
              Cleaned
            </button>
          </div>
          <button
            type="button"
            aria-pressed={showHidden}
            onClick={onToggleHidden}
            className={BTN_SECONDARY}
          >
            {showHidden ? 'Hide hidden characters' : 'Show hidden characters'}
          </button>
        </div>
      </div>

      {isApplying ? (
        <p className="text-sm text-ink-muted">The table updates when the steps finish applying.</p>
      ) : (
        <>
          {view === 'cleaned' && cumulative !== undefined && cumulative.rowsRemoved > 0 && (
            <p className="text-sm text-ink-muted">
              {plural(cumulative.rowsRemoved, 'row')} removed; removed rows are not shown.
            </p>
          )}
          <PagedTable
            key={view}
            dataset={tableDataset}
            caption={`${fileName} — ${view === 'cleaned' ? 'cleaned' : 'imported'} data, shown as plain text, never as markup.`}
            regionLabel={view === 'cleaned' ? 'Cleaned data rows' : 'Imported data rows'}
            emptyMessage="The header has no data records under it."
            showHidden={showHidden}
            focusRowIndex={view === 'imported' ? focusRowIndex : null}
            focusColumnId={view === 'imported' ? focusColumnId : null}
            idPrefix={view === 'imported' ? 'cleaning-imported' : 'cleaning-cleaned'}
            {...(view === 'cleaned' ? { isCellChanged } : {})}
          />
        </>
      )}
    </section>
  )
}
