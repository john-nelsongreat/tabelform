import type { StepReport } from '../../core/operations/types'
import { revealHiddenCharacters } from '../hidden-characters'
import { describeNote, formatColumns } from './descriptions'

interface StepReportDetailsProps {
  step: StepReport
  displayById: ReadonlyMap<string, string>
}

export function StepReportDetails({ step, displayById }: StepReportDetailsProps) {
  return (
    <>
      <ul className="flex flex-col gap-1 text-sm text-ink">
        <li>Rows removed: {step.rowsRemoved.toLocaleString('en-US')}</li>
        <li>Values changed: {step.valuesChanged.toLocaleString('en-US')}</li>
        <li>Columns affected: {step.addedColumnName ?? formatColumns(step.columnsAffected, displayById)}</li>
      </ul>

      {step.columnsAdded !== undefined && step.columnsAdded > 0 && (
        <p className="text-sm text-ink">Calculated columns added: {step.columnsAdded.toLocaleString('en-US')}</p>
      )}

      {step.calculationErrorCount !== undefined && step.calculationErrorCount > 0 && (
        <section role="status" aria-label="Calculated cell errors" className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-warning">{step.calculationErrorCount.toLocaleString('en-US')} calculated cell error(s); affected cells are left blank.</p>
          <ul className="flex flex-col gap-1 text-sm text-warning">
            {step.calculationErrors?.map((error, index) => (
              <li key={index}>Imported record {error.rowSource} · {error.columnName}: {error.message}</li>
            ))}
          </ul>
          {step.calculationErrorCount > (step.calculationErrors?.length ?? 0) && (
            <p className="text-sm text-ink-muted">{(step.calculationErrorCount - (step.calculationErrors?.length ?? 0)).toLocaleString('en-US')} additional errors are not shown.</p>
          )}
        </section>
      )}

      {step.notes !== undefined && step.notes.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-warning">
          {step.notes.map((note, index) => (
            <li key={index}>{describeNote(note)}</li>
          ))}
        </ul>
      )}

      {step.examples.changedValues.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold text-ink">Changed values</h3>
          <ul className="flex flex-col gap-1 text-sm text-ink">
            {step.examples.changedValues.map((example, index) => (
              <li key={index}>
                {`Imported record ${example.rowSource} · ${
                  (step.addedColumnName !== undefined && step.columnsAffected.includes(example.columnId)) ? step.addedColumnName : (displayById.get(example.columnId) ?? example.columnId)
                }: `}
                <span className="rounded bg-surface-muted px-1">
                  {`"${revealHiddenCharacters(example.before)}"`}
                </span>{' '}
                <span aria-hidden="true">&rarr;</span>{' '}
                <span className="rounded bg-surface-muted px-1">
                  {`"${revealHiddenCharacters(example.after)}"`}
                </span>
              </li>
            ))}
          </ul>
          {step.valuesChanged > step.examples.changedValues.length && (
            <p className="text-sm text-ink-muted">
              {`${step.valuesChanged - step.examples.changedValues.length} more changed values are not shown.`}
            </p>
          )}
        </div>
      )}

      {step.examples.removedRows.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold text-ink">Removed rows</h3>
          <ul className="flex flex-col gap-1 text-sm text-ink">
            {step.examples.removedRows.map((example) => (
              <li key={example.rowSource}>
                {`Imported record ${example.rowSource}: `}
                {example.cells
                  .map((cell) => (cell === '' ? '(empty)' : revealHiddenCharacters(cell)))
                  .join(' | ')}
                {example.keptRowSource !== undefined &&
                  ` — kept: imported record ${example.keptRowSource}`}
              </li>
            ))}
          </ul>
          {step.rowsRemoved > step.examples.removedRows.length && (
            <p className="text-sm text-ink-muted">
              {`${step.rowsRemoved - step.examples.removedRows.length} more removed rows are not shown.`}
            </p>
          )}
        </div>
      )}
    </>
  )
}
