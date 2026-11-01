import type { StepReport } from '../../core/operations/types'
import type { Operation } from '../../core/schemas/operations'
import { SaveRecipePanel } from '../recipes/SaveRecipePanel'
import { describeNote, describeOperation, formatColumns, plural } from './descriptions'

interface StepsPanelProps {
  operations: readonly Operation[]
  reports: readonly StepReport[] | null
  displayById: ReadonlyMap<string, string>
  confirmRemoveAll: boolean
  onRemoveStep: (index: number) => void
  onRequestRemoveAll: () => void
  onCancelRemoveAll: () => void
  onRemoveAll: () => void
}

export function StepsPanel({
  operations,
  reports,
  displayById,
  confirmRemoveAll,
  onRemoveStep,
  onRequestRemoveAll,
  onCancelRemoveAll,
  onRemoveAll,
}: StepsPanelProps) {
  return (
    <section aria-labelledby="steps-heading" className="flex flex-col gap-2">
      <h2 id="steps-heading" className="text-lg font-semibold text-slate-900">
        Cleaning steps
      </h2>
      <p className="text-sm text-slate-600">
        Steps are kept only for this session. You can save them as a recipe now; replaying a
        recipe on another file is not built yet.
      </p>

      {operations.length === 0 ? (
        <p className="text-sm text-slate-600">No steps yet.</p>
      ) : (
        <>
          <ol className="flex flex-col gap-2">
            {operations.map((operation, index) => {
              const report = reports === null ? undefined : reports[index]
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
                  {report !== undefined && report.notes !== undefined && report.notes.length > 0 && (
                    <ul className="flex flex-col gap-1 text-sm text-amber-800">
                      {report.notes.map((note, index) => (
                        <li key={index}>{describeNote(note)}</li>
                      ))}
                    </ul>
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
                onClick={onCancelRemoveAll}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              >
                Keep steps
              </button>
            </div>
          ) : (
            <div>
              <button
                type="button"
                onClick={onRequestRemoveAll}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              >
                Remove all steps
              </button>
            </div>
          )}
        </>
      )}

      <SaveRecipePanel operations={operations} />
    </section>
  )
}
