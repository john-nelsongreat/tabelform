import { SAMPLE_FILE_BYTES, SAMPLE_FILE_NAME } from '../sample-data'
import { useImportSession } from './import-session-context'

const SAMPLE_HELPER_TEXT =
  'The sample is a fictional customer list with deliberately messy rows: extra spaces, blank rows, duplicates, missing values, leading-zero identifiers and a few harmless formula-like values. Try trimming it, removing empty rows and duplicates, filling missing values, saving a recipe, replaying the recipe on it, and exporting.'

interface SampleDataBlockProps {
  /** Called after the sample has been opened, before the import screen is reached. */
  onOpened?: () => void
}

export function SampleDataBlock({ onOpened }: SampleDataBlockProps) {
  const { openFile } = useImportSession()

  return (
    <section
      aria-labelledby="sample-data-heading"
      className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4"
    >
      <h2 id="sample-data-heading" className="text-lg font-semibold text-slate-900">
        Sample data (fictional)
      </h2>
      <p className="text-sm text-slate-700">{SAMPLE_HELPER_TEXT}</p>
      <button
        type="button"
        onClick={() => {
          openFile(SAMPLE_FILE_NAME, SAMPLE_FILE_BYTES)
          onOpened?.()
        }}
        className="self-start rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
      >
        Try the sample file
      </button>
    </section>
  )
}
