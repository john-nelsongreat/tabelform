import { useState } from 'react'
import { Link } from 'react-router-dom'

import { columnDisplayNames } from '../core/import/dataset'
import type { Operation } from '../core/schemas/operations'
import type { ImportWarning } from '../core/types'
import { useCleaningSession } from './cleaning-session-context'
import { revealHiddenCharacters } from './hidden-characters'
import { useImportSession } from './import-session-context'
import { PagedTable } from './PagedTable'

const OPERATION_DESCRIPTIONS = {
  trim: 'Removes spaces, tabs and other whitespace from the start and end of the chosen cells. Zero-width spaces are not removed.',
  removeEmptyRows:
    'Removes rows where every cell is empty after trimming. This operation does not change any cell values.',
} as const

type OperationChoice = keyof typeof OPERATION_DESCRIPTIONS
type TrimScopeChoice = 'all' | 'columns'
type TableView = 'imported' | 'cleaned'

function plural(count: number, word: string): string {
  return `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`
}

function describeOperation(operation: Operation): string {
  if (operation.type === 'removeEmptyRows') return 'Remove empty rows'
  if (operation.scope.kind === 'all') return 'Trim whitespace (all columns)'
  return `Trim whitespace (${plural(operation.scope.columns.length, 'selected column')})`
}

function formatColumns(ids: readonly string[], displayById: ReadonlyMap<string, string>): string {
  if (ids.length === 0) return 'none'
  return ids.map((id) => displayById.get(id) ?? id).join(', ')
}

function warningIndexes(warning: ImportWarning): string | null {
  const indexes = warning.recordIndexes ?? []
  if (indexes.length === 0) return null
  const shown = indexes.slice(0, 10).join(', ')
  const hidden = (warning.recordCount ?? indexes.length) - Math.min(indexes.length, 10)
  return hidden > 0
    ? `Imported file records: ${shown}, and ${hidden} more`
    : `Imported file records: ${shown}`
}

/** A new import resets the builder and table state; the cleaning session keeps the shared steps. */
export function CleanPage() {
  const { importRevision } = useImportSession()
  return <CleaningWorkspace key={importRevision} />
}

function CleaningWorkspace() {
  const { fileName, result: importResult, isReading } = useImportSession()
  const {
    operations,
    result,
    isApplying,
    preview,
    previewErrors,
    clearedNotice,
    addStep,
    removeStep,
    clearSteps,
    showPreview,
    cancelPreview,
    dismissNotice,
  } = useCleaningSession()

  const [choice, setChoice] = useState<OperationChoice>('trim')
  const [trimScope, setTrimScope] = useState<TrimScopeChoice>('all')
  const [selectedColumnIds, setSelectedColumnIds] = useState<string[]>([])
  const [view, setView] = useState<TableView>('imported')
  const [showHidden, setShowHidden] = useState(false)
  const [confirmRemoveAll, setConfirmRemoveAll] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const imported = importResult !== null && importResult.ok ? importResult.dataset : null
  const warnings = importResult !== null && importResult.ok ? importResult.warnings : []

  const displayNames = imported === null ? [] : columnDisplayNames(imported.columns)
  const displayById = new Map(
    imported === null
      ? []
      : imported.columns.map((column, index) => [column.id, displayNames[index] ?? column.name]),
  )
  const selectedColumns =
    imported === null
      ? []
      : imported.columns.filter(
          (column) =>
            selectedColumnIds.includes(column.id) && column.name !== '' && !column.synthetic,
        )

  const candidateOperation: Operation | null =
    choice === 'removeEmptyRows'
      ? { type: 'removeEmptyRows' }
      : trimScope === 'all'
        ? { type: 'trim', scope: { kind: 'all' } }
        : selectedColumns.length > 0
          ? {
              type: 'trim',
              scope: {
                kind: 'columns',
                columns: selectedColumns.map((column) => ({
                  name: column.name,
                  occurrence: column.occurrence,
                })),
              },
            }
          : null

  if (imported === null) {
    return (
      <section className="flex flex-col gap-4">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
          Cleaning workspace
        </h1>
        {isReading && (
          <p role="status" className="text-sm font-medium text-slate-700">
            Reading the file…
          </p>
        )}
        {clearedNotice !== null && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          >
            <p>{clearedNotice}</p>
            <button
              type="button"
              onClick={dismissNotice}
              className="rounded-md border border-amber-400 bg-white px-2 py-1 text-sm text-amber-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
            >
              Dismiss
            </button>
          </div>
        )}
        <p className="text-slate-700">
          No data is imported yet. Import a CSV file first, then come back here to build cleaning
          steps.
        </p>
        {importResult !== null && !importResult.ok && (
          <p className="text-sm text-red-800">
            The last import failed. Check the import screen for the exact error.
          </p>
        )}
        <p>
          <Link
            to="/import"
            className="rounded-sm font-medium text-slate-900 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Import a CSV file
          </Link>
        </p>
      </section>
    )
  }

  const okResult = result !== null && result.ok ? result : null
  const applyErrors = result !== null && !result.ok ? result.errors : []
  const cleaned = okResult?.dataset ?? null
  const rowSources = okResult?.rowSources ?? []
  const cumulative = okResult?.cumulative
  const tableDataset = view === 'cleaned' && cleaned !== null ? cleaned : imported

  function isCellChanged(rowIndex: number, columnIndex: number): boolean {
    if (cleaned === null) return false
    const source = rowSources[rowIndex]
    const importedRow = source === undefined ? undefined : imported?.rows[source - 1]
    if (importedRow === undefined) return false
    return cleaned.rows[rowIndex]?.[columnIndex] !== importedRow[columnIndex]
  }

  function toggleColumn(id: string, checked: boolean): void {
    setSelectedColumnIds((current) =>
      checked ? [...current, id] : current.filter((existing) => existing !== id),
    )
  }

  function onPreview(): void {
    if (candidateOperation === null) return
    showPreview(candidateOperation)
    setStatusMessage(null)
  }

  function onAddStep(): void {
    if (candidateOperation === null) return
    addStep(candidateOperation)
    setStatusMessage(
      `Added ${describeOperation(candidateOperation)} as step ${operations.length + 1}.`,
    )
    setConfirmRemoveAll(false)
  }

  function onRemoveStep(index: number): void {
    removeStep(index)
    setStatusMessage(`Removed step ${index + 1}.`)
    setConfirmRemoveAll(false)
  }

  function onRemoveAll(): void {
    clearSteps()
    setStatusMessage('Removed all steps.')
    setConfirmRemoveAll(false)
  }

  const importedCount = imported.rows.length
  const cleanedCount = cleaned?.rows.length ?? importedCount
  const summary =
    isApplying
      ? `${plural(importedCount, 'row')} imported · applying steps…`
      : applyErrors.length > 0
        ? `${plural(importedCount, 'row')} imported · steps could not be applied`
        : `${plural(importedCount, 'row')} imported → ${plural(cleanedCount, 'row')} now`

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
          Cleaning workspace
        </h1>
        <p className="text-slate-700">
          <span className="font-medium text-slate-900">{fileName}</span> — {summary};{' '}
          {plural(operations.length, 'step')}.
        </p>
      </section>

      {isApplying && (
        <p role="status" className="text-sm font-medium text-slate-700">
          Applying steps…
        </p>
      )}
      {!isApplying && statusMessage !== null && (
        <p role="status" className="text-sm font-medium text-slate-700">
          {statusMessage}
        </p>
      )}
      {clearedNotice !== null && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <p>{clearedNotice}</p>
          <button
            type="button"
            onClick={dismissNotice}
            className="rounded-md border border-amber-400 bg-white px-2 py-1 text-sm text-amber-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
          >
            Dismiss
          </button>
        </div>
      )}

      {applyErrors.length > 0 && (
        <section
          role="alert"
          aria-labelledby="apply-error-heading"
          className="rounded-lg border border-red-300 bg-red-50 p-4"
        >
          <h2 id="apply-error-heading" className="text-lg font-semibold text-red-800">
            The cleaning steps could not be applied.
          </h2>
          <ul className="mt-1 flex flex-col gap-1 text-sm text-red-900">
            {applyErrors.map((error, index) => (
              <li key={index}>{error.message}</li>
            ))}
          </ul>
        </section>
      )}

      {warnings.length > 0 && (
        <section
          aria-labelledby="import-warnings-heading"
          className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4"
        >
          <h2 id="import-warnings-heading" className="text-lg font-semibold text-amber-900">
            Import warnings
          </h2>
          <p className="text-sm text-amber-900">
            Record numbers refer to the imported file. They never change when rows are removed.
          </p>
          <ul className="flex flex-col gap-1 text-sm text-amber-900">
            {warnings.map((warning, index) => {
              const indexes = warningIndexes(warning)
              return (
                <li key={index}>
                  <p>{warning.message}</p>
                  {indexes !== null && <p className="text-xs">{indexes}</p>}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="add-step-heading" className="flex flex-col gap-3">
        <h2 id="add-step-heading" className="text-lg font-semibold text-slate-900">
          Add a step
        </h2>

        <div className="flex flex-col gap-1">
          <label htmlFor="operation" className="text-sm font-medium text-slate-700">
            Operation
          </label>
          <select
            id="operation"
            value={choice}
            onChange={(event) => setChoice(event.target.value as OperationChoice)}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 sm:w-auto"
          >
            <option value="trim">Trim whitespace</option>
            <option value="removeEmptyRows">Remove empty rows</option>
          </select>
          <p className="text-sm text-slate-600">{OPERATION_DESCRIPTIONS[choice]}</p>
        </div>

        {choice === 'trim' && (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-slate-700">Trim scope</legend>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="trim-scope"
                value="all"
                checked={trimScope === 'all'}
                onChange={() => setTrimScope('all')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              All columns
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="trim-scope"
                value="columns"
                checked={trimScope === 'columns'}
                onChange={() => setTrimScope('columns')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              Selected columns
            </label>
          </fieldset>
        )}

        {choice === 'trim' && trimScope === 'columns' && (
          <fieldset className="flex flex-col gap-2 rounded-md border border-slate-200 p-3">
            <legend className="px-1 text-sm font-medium text-slate-700">Columns to trim</legend>
            <ul className="flex flex-col gap-2">
              {imported.columns.map((column, index) => {
                const label = displayNames[index] ?? column.name
                const unavailable = column.name === '' || column.synthetic
                const reason = column.synthetic
                  ? 'Added column; only All columns can include it.'
                  : 'No header name; only All columns can include it.'
                return (
                  <li key={column.id} className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                      <input
                        id={`scope-column-${column.id}`}
                        type="checkbox"
                        checked={selectedColumnIds.includes(column.id)}
                        disabled={unavailable}
                        onChange={(event) => toggleColumn(column.id, event.target.checked)}
                        className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed"
                      />
                      <label
                        htmlFor={`scope-column-${column.id}`}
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
            {selectedColumns.length === 0 && (
              <p className="text-sm text-amber-800">Choose at least one column to trim.</p>
            )}
          </fieldset>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={candidateOperation === null}
            onClick={onPreview}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Preview effect
          </button>
          <button
            type="button"
            disabled={candidateOperation === null}
            onClick={onAddStep}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Add step
          </button>
          <button
            type="button"
            onClick={() => {
              cancelPreview()
              setStatusMessage(null)
            }}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            Cancel
          </button>
        </div>
      </section>

      {previewErrors !== null && previewErrors.length > 0 && (
        <section
          role="alert"
          aria-labelledby="preview-error-heading"
          className="rounded-lg border border-red-300 bg-red-50 p-4"
        >
          <h2 id="preview-error-heading" className="text-lg font-semibold text-red-800">
            This step cannot be previewed.
          </h2>
          <ul className="mt-1 flex flex-col gap-1 text-sm text-red-900">
            {previewErrors.map((error, index) => (
              <li key={index}>{error.message}</li>
            ))}
          </ul>
        </section>
      )}

      {preview !== null && (
        <section
          aria-labelledby="preview-heading"
          className="flex flex-col gap-3 rounded-lg border border-slate-200 p-4"
        >
          <h2 id="preview-heading" className="text-lg font-semibold text-slate-900">
            Preview: {describeOperation(preview.operation)}
          </h2>
          <ul className="flex flex-col gap-1 text-sm text-slate-700">
            <li>Rows removed: {preview.step.rowsRemoved.toLocaleString('en-US')}</li>
            <li>Values changed: {preview.step.valuesChanged.toLocaleString('en-US')}</li>
            <li>
              Columns affected: {formatColumns(preview.step.columnsAffected, displayById)}
            </li>
          </ul>

          {preview.step.examples.changedValues.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="text-base font-semibold text-slate-900">Changed values</h3>
              <ul className="flex flex-col gap-1 text-sm text-slate-700">
                {preview.step.examples.changedValues.map((example, index) => (
                  <li key={index}>
                    {`Imported record ${example.rowSource} · ${
                      displayById.get(example.columnId) ?? example.columnId
                    }: `}
                    <span className="rounded bg-slate-100 px-1">
                      {`"${revealHiddenCharacters(example.before)}"`}
                    </span>{' '}
                    <span aria-hidden="true">&rarr;</span>{' '}
                    <span className="rounded bg-slate-100 px-1">
                      {`"${revealHiddenCharacters(example.after)}"`}
                    </span>
                  </li>
                ))}
              </ul>
              {preview.step.valuesChanged > preview.step.examples.changedValues.length && (
                <p className="text-sm text-slate-600">
                  {`${
                    preview.step.valuesChanged - preview.step.examples.changedValues.length
                  } more changed values are not shown.`}
                </p>
              )}
            </div>
          )}

          {preview.step.examples.removedRows.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="text-base font-semibold text-slate-900">Removed rows</h3>
              <ul className="flex flex-col gap-1 text-sm text-slate-700">
                {preview.step.examples.removedRows.map((example) => (
                  <li key={example.rowSource}>
                    {`Imported record ${example.rowSource}: `}
                    {example.cells
                      .map((cell) => (cell === '' ? '(empty)' : revealHiddenCharacters(cell)))
                      .join(' | ')}
                  </li>
                ))}
              </ul>
              {preview.step.rowsRemoved > preview.step.examples.removedRows.length && (
                <p className="text-sm text-slate-600">
                  {`${
                    preview.step.rowsRemoved - preview.step.examples.removedRows.length
                  } more removed rows are not shown.`}
                </p>
              )}
            </div>
          )}

          <p className="text-sm text-slate-600">
            This preview does not change the working data or the step list.
          </p>
        </section>
      )}

      <section aria-labelledby="steps-heading" className="flex flex-col gap-2">
        <h2 id="steps-heading" className="text-lg font-semibold text-slate-900">
          Cleaning steps
        </h2>
        <p className="text-sm text-slate-600">
          Steps are kept only for this session. Saving them as a recipe is not built yet.
        </p>

        {operations.length === 0 ? (
          <p className="text-sm text-slate-600">No steps yet.</p>
        ) : (
          <>
            <ol className="flex flex-col gap-2">
              {operations.map((operation, index) => {
                const report = okResult?.steps[index]
                return (
                  <li key={index} className="flex flex-col gap-1 rounded-lg border border-slate-200 p-3">
                    <p className="font-medium text-slate-900">
                      Step {index + 1}: {describeOperation(operation)}
                    </p>
                    {report !== undefined && (
                      <p className="text-sm text-slate-700">
                        {`${plural(report.valuesChanged, 'value')} changed · ${plural(
                          report.rowsRemoved,
                          'row',
                        )} removed · Columns affected: ${formatColumns(
                          report.columnsAffected,
                          displayById,
                        )}`}
                      </p>
                    )}
                    <div>
                      <button
                        type="button"
                        aria-label={`Remove step ${index + 1}`}
                        onClick={() => onRemoveStep(index)}
                        className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                      >
                        Remove step
                      </button>
                    </div>
                  </li>
                )
              })}
            </ol>

            {confirmRemoveAll ? (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3">
                <p className="text-sm text-amber-900">
                  Remove all {plural(operations.length, 'step')}? This cannot be undone.
                </p>
                <button
                  type="button"
                  onClick={onRemoveAll}
                  className="rounded-md border border-amber-400 bg-white px-3 py-1.5 text-sm text-amber-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
                >
                  Yes, remove all
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveAll(false)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                >
                  Keep steps
                </button>
              </div>
            ) : (
              <div>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveAll(true)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                >
                  Remove all steps
                </button>
              </div>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="data-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="data-heading" className="text-lg font-semibold text-slate-900">
            Data
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Data view" className="flex gap-2">
              <button
                type="button"
                aria-pressed={view === 'imported'}
                onClick={() => setView('imported')}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 aria-pressed:bg-slate-900 aria-pressed:text-white"
              >
                Imported
              </button>
              <button
                type="button"
                aria-pressed={view === 'cleaned'}
                disabled={cleaned === null}
                onClick={() => setView('cleaned')}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 aria-pressed:bg-slate-900 aria-pressed:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cleaned
              </button>
            </div>
            <button
              type="button"
              aria-pressed={showHidden}
              onClick={() => setShowHidden((current) => !current)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
            >
              {showHidden ? 'Hide hidden characters' : 'Show hidden characters'}
            </button>
          </div>
        </div>

        {isApplying ? (
          <p className="text-sm text-slate-600">The table updates when the steps finish applying.</p>
        ) : (
          <>
            {view === 'cleaned' && cumulative !== undefined && cumulative.rowsRemoved > 0 && (
              <p className="text-sm text-slate-600">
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
              {...(view === 'cleaned' ? { isCellChanged } : {})}
            />
          </>
        )}
      </section>
    </div>
  )
}
