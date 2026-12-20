import type { StepReport } from '../../core/operations/types'
import type { Operation } from '../../core/schemas/operations'
import { SaveRecipePanel } from '../recipes/SaveRecipePanel'
import { BTN_SECONDARY, BTN_WARNING, PROSE } from '../styles'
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
      <h2 id="steps-heading" className="text-lg font-semibold text-ink">
        Cleaning steps
      </h2>
      <p className="text-sm text-ink-muted">
        Steps are kept only for this session. Save them as a recipe, then replay it on another
        file from the recipes page.
      </p>

      {operations.length === 0 ? (
        <p className="text-sm text-ink-muted">No steps yet.</p>
      ) : (
        <>
          <ol className="flex flex-col gap-2">
            {operations.map((operation, index) => {
              const report = reports === null ? undefined : reports[index]
              return (
                <li key={index} className="flex flex-col gap-1 rounded-lg border border-line p-3">
                  <p className="font-medium text-ink">
                    Step {index + 1}: {describeOperation(operation)}
                  </p>
                  {report !== undefined && (
                    <p className={PROSE}>
                      {`${plural(report.valuesChanged, 'value')} changed · ${plural(
                        report.rowsRemoved,
                        'row',
                      )} removed · Columns affected: ${formatColumns(
                        report.columnsAffected,
                        displayById,
                      )}`}
                    </p>
                  )}
                  {report?.calculationErrorCount !== undefined && report.calculationErrorCount > 0 && (
                    <p className="text-sm text-warning">{report.calculationErrorCount.toLocaleString('en-US')} calculated cell error(s); affected cells are blank.</p>
                  )}
                  {report !== undefined && report.notes !== undefined && report.notes.length > 0 && (
                    <ul className="flex flex-col gap-1 text-sm text-warning">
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
                      className={BTN_SECONDARY}
                    >
                      Remove step
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>

          {confirmRemoveAll ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-warning-border-mid bg-warning-soft p-3">
              <p className="text-sm text-warning">
                Remove all {plural(operations.length, 'step')}? This cannot be undone.
              </p>
              <button
                type="button"
                onClick={onRemoveAll}
                className={BTN_WARNING}
              >
                Yes, remove all
              </button>
              <button
                type="button"
                onClick={onCancelRemoveAll}
                className={`${BTN_SECONDARY} bg-surface`}
              >
                Keep steps
              </button>
            </div>
          ) : (
            <div>
              <button
                type="button"
                onClick={onRequestRemoveAll}
                className={BTN_SECONDARY}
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
