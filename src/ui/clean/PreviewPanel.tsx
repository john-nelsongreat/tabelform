import type { OperationError } from '../../core/operations/types'
import type { StepPreview } from '../cleaning-session-context'
import { describeOperation } from './descriptions'
import { StepReportDetails } from './StepReportDetails'

interface PreviewPanelProps {
  preview: StepPreview | null
  previewErrors: OperationError[] | null
  displayById: ReadonlyMap<string, string>
  isOutOfDate: boolean
}

export function PreviewPanel({
  preview,
  previewErrors,
  displayById,
  isOutOfDate,
}: PreviewPanelProps) {
  return (
    <>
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
          {isOutOfDate && (
            <p className="text-sm font-semibold text-amber-900">
              Preview is out of date — preview again
            </p>
          )}
          <StepReportDetails step={preview.step} displayById={displayById} />

          <p className="text-sm text-slate-600">
            This preview does not change the working data or the step list.
          </p>
        </section>
      )}
    </>
  )
}
