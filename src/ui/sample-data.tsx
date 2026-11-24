import { SAMPLE_FILE_BYTES, SAMPLE_FILE_NAME } from '../sample-data'
import { useImportSession } from './import-session-context'
import { BTN_SECONDARY, CARD, PROSE, SECTION_TITLE } from './styles'

const SAMPLE_HELPER_TEXT =
  'The sample is a fictional customer list with deliberately messy rows: extra spaces, blank rows, duplicates, missing values, leading-zero identifiers and a few harmless formula-like values. Try trimming it, removing empty rows and duplicates, filling missing values, saving a recipe, replaying the recipe on it, and exporting.'

interface SampleDataBlockProps {
  /** Called after the sample has been opened, before the import screen is reached. */
  onOpened?: () => void
}

export function SampleDataBlock({ onOpened }: SampleDataBlockProps) {
  const { openFile } = useImportSession()

  return (
    <section aria-labelledby="sample-data-heading" className={`flex flex-col gap-2 ${CARD}`}>
      <h2 id="sample-data-heading" className={SECTION_TITLE}>
        Sample data (fictional)
      </h2>
      <p className={`text-sm ${PROSE}`}>{SAMPLE_HELPER_TEXT}</p>
      <button
        type="button"
        onClick={() => {
          openFile(SAMPLE_FILE_NAME, SAMPLE_FILE_BYTES)
          onOpened?.()
        }}
        className={`self-start ${BTN_SECONDARY}`}
      >
        Try the sample file
      </button>
    </section>
  )
}
