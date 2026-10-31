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
      <ul className="flex flex-col gap-1 text-sm text-slate-700">
        <li>Rows removed: {step.rowsRemoved.toLocaleString('en-US')}</li>
        <li>Values changed: {step.valuesChanged.toLocaleString('en-US')}</li>
        <li>Columns affected: {formatColumns(step.columnsAffected, displayById)}</li>
      </ul>

      {step.notes !== undefined && step.notes.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-amber-800">
          {step.notes.map((note, index) => (
            <li key={index}>{describeNote(note)}</li>
          ))}
        </ul>
      )}

      {step.examples.changedValues.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold text-slate-900">Changed values</h3>
          <ul className="flex flex-col gap-1 text-sm text-slate-700">
            {step.examples.changedValues.map((example, index) => (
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
          {step.valuesChanged > step.examples.changedValues.length && (
            <p className="text-sm text-slate-600">
              {`${step.valuesChanged - step.examples.changedValues.length} more changed values are not shown.`}
            </p>
          )}
        </div>
      )}

      {step.examples.removedRows.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold text-slate-900">Removed rows</h3>
          <ul className="flex flex-col gap-1 text-sm text-slate-700">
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
            <p className="text-sm text-slate-600">
              {`${step.rowsRemoved - step.examples.removedRows.length} more removed rows are not shown.`}
            </p>
          )}
        </div>
      )}
    </>
  )
}
