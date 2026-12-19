import { Link } from 'react-router-dom'

import { useCleaningVersionSave } from '../projects/use-cleaning-version-save'
import {
  ALERT_CARD,
  BTN_SECONDARY,
  CARD,
  LINK,
  PROSE_SMALL,
} from '../styles'

/**
 * The explicit approval boundary for project work: previews and step edits never write,
 * and this panel is absent from ordinary browser-session cleaning.
 */
export function VersionSavePanel() {
  const {
    hasProjectContext,
    target,
    isSaving,
    canSave,
    disabledReason,
    savedVersion,
    error,
    save,
  } = useCleaningVersionSave()

  if (!hasProjectContext) return null

  return (
    <section aria-labelledby="save-version-heading" className={CARD}>
      <h2 id="save-version-heading" className="text-lg font-semibold text-ink">
        Save cleaned result
      </h2>
      <p className={PROSE_SMALL}>
        Saving creates a new immutable version of this project dataset. The original source file
        and every earlier version stay unchanged.
      </p>

      <p
        role="status"
        aria-label="Version save status"
        className={savedVersion === null ? 'sr-only' : 'text-sm font-medium text-ink'}
      >
        {savedVersion === null ? '' : `Saved version ${savedVersion.version}.`}
      </p>

      {error !== null && (
        <div role="alert" className={ALERT_CARD}>
          <p className="font-medium text-danger">The cleaned result was not saved.</p>
          <p className="mt-1 text-sm text-danger">{error}</p>
        </div>
      )}

      <div>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave}
          className={BTN_SECONDARY}
        >
          {isSaving ? 'Saving version…' : 'Save cleaned result as version'}
        </button>
      </div>

      {disabledReason !== null && <p className={PROSE_SMALL}>{disabledReason}</p>}

      {target !== null && (
        <p>
          <Link to={`/projects/${target.projectId}`} className={LINK}>
            Open project version history
          </Link>
        </p>
      )}
    </section>
  )
}
