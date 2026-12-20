import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'

import { columnDisplayNames } from '../../core/import/dataset'
import { MAX_FILE_BYTES, WARN_FILE_BYTES } from '../../core/import/limits'
import type { CompatibilityResult, CompatibilityWarning } from '../../core/recipes/compatibility'
import type { Recipe, RecipeImportSettings } from '../../core/schemas/recipe'
import type { Delimiter, ImportWarning } from '../../core/types'
import { describeOperation, formatColumns, plural, warningIndexes } from '../clean/descriptions'
import { StepReportDetails } from '../clean/StepReportDetails'
import { FileChooser } from '../FileChooser'
import { useImportSession, type SessionSettings } from '../import-session-context'
import { PagedTable } from '../PagedTable'
import { useRecipeStore } from '../recipes/recipe-store-context'
import { useOptionalProjectStore } from '../projects/project-store-context'
import {
  DELIMITER_LABELS,
  ENCODING_LABELS,
  describeImportSettings,
} from '../recipes/recipe-summary'
import {
  ALERT_CARD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_TOGGLE,
  CARD,
  CARD_PLAIN,
  FIELD,
  FOCUS_RING,
  LINK,
  PANEL_STACK,
  PROSE,
  PROSE_SMALL,
  SECTION_TITLE,
  WARNING_CARD,
} from '../styles'
import { useReplaySession } from './replay-session'

/** BEHAVIOR section 10: the header row picker offers the first 20 records. */
const HEADER_ROW_CHOICES = 20

const MiB = 1024 * 1024
const WARN_FILE_BYTES_LABEL = `${WARN_FILE_BYTES / MiB} MiB`
const MAX_FILE_BYTES_LABEL = `${MAX_FILE_BYTES / MiB} MiB`

const DELIMITER_CHOICES: readonly { value: Delimiter; label: string }[] = [
  { value: ',', label: 'Comma' },
  { value: ';', label: 'Semicolon' },
  { value: '\t', label: 'Tab' },
  { value: '|', label: 'Pipe' },
]

const ENCODING_CHOICES: readonly SessionSettings['encoding'][] = [
  'utf-8',
  'windows-1252',
  'iso-8859-1',
]

const ENCODING_CHOICES_LABELS: Record<SessionSettings['encoding'], string> = {
  'utf-8': 'UTF-8',
  'windows-1252': 'Windows-1252',
  'iso-8859-1': 'ISO-8859-1 (decodes as Windows-1252)',
}

const IMPORT_WARNING_CODES: ReadonlySet<string> = new Set([
  'short-row-padded',
  'extra-columns-added',
  'duplicate-header',
  'empty-header',
  'decode-replacement-characters',
  'delimiter-undetectable',
  'large-file',
  'many-rows',
])

function isImportWarning(warning: CompatibilityWarning): warning is ImportWarning {
  return IMPORT_WARNING_CODES.has(warning.code)
}

function describeColumn(column: { name: string; occurrence: number }): string {
  if (column.name === '') return 'a column with no header'
  return column.occurrence > 1 ? `${column.name} (${column.occurrence})` : column.name
}

function settingsDifferences(
  saved: RecipeImportSettings,
  current: SessionSettings,
): string[] {
  const differences: string[] = []
  if (current.delimiter !== saved.delimiter) {
    differences.push(
      `Delimiter: ${DELIMITER_LABELS[current.delimiter]} (the recipe uses ${DELIMITER_LABELS[saved.delimiter]})`,
    )
  }
  if (current.encoding !== saved.encoding) {
    differences.push(
      `Encoding: ${ENCODING_LABELS[current.encoding]} (the recipe uses ${ENCODING_LABELS[saved.encoding]})`,
    )
  }
  if (current.headerRecordIndex !== saved.headerRecordIndex) {
    differences.push(
      `Header row: record ${current.headerRecordIndex} (the recipe uses record ${saved.headerRecordIndex})`,
    )
  }
  return differences
}

function CompatibilityNotes({ compatibility }: { compatibility: CompatibilityResult }) {
  const { warnings, info } = compatibility

  return (
    <>
      {warnings.length > 0 && (
        <section
          aria-labelledby="replay-warnings-heading"
          className={`flex flex-col gap-2 ${WARNING_CARD}`}
        >
          <h2 id="replay-warnings-heading" className="text-lg font-semibold text-warning">
            Warnings
          </h2>
          <ul className="flex flex-col gap-1 text-sm text-warning">
            {warnings.map((warning, index) => {
              const indexes = isImportWarning(warning) ? warningIndexes(warning) : null
              return (
                <li key={index} className="break-words">
                  <p>{warning.message}</p>
                  {indexes !== null && <p className="text-xs">{indexes}</p>}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {(info.extraColumns.length > 0 ||
        info.reordered ||
        info.absentUnreferencedSourceColumns.length > 0) && (
        <section
          aria-labelledby="replay-info-heading"
          className={`flex flex-col gap-2 ${CARD}`}
        >
          <h2 id="replay-info-heading" className={SECTION_TITLE}>
            Notes about this file
          </h2>
          <ul className={`list-disc pl-5 text-sm ${PROSE}`}>
            {info.extraColumns.length > 0 && (
              <li className="break-words">
                {`Extra columns the recipe does not use: ${info.extraColumns
                  .map(describeColumn)
                  .join(', ')}.`}
              </li>
            )}
            {info.reordered && (
              <li>
                The columns are in a different order than when the recipe was saved. Steps use
                column names, so they still apply.
              </li>
            )}
            {info.absentUnreferencedSourceColumns.length > 0 && (
              <li className="break-words">
                {`Columns saved with the recipe but not in this file (no step uses them): ${info.absentUnreferencedSourceColumns
                  .map(describeColumn)
                  .join(', ')}.`}
              </li>
            )}
          </ul>
        </section>
      )}
    </>
  )
}

function UnknownRecipe({ listError }: { listError: string | null }) {
  return (
    <section className="flex flex-col gap-3">
      <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">
        Recipe not found
      </h1>
      {listError === null ? (
        <p className={PROSE}>
          No saved recipe with this address exists in this browser. It may have been deleted.
        </p>
      ) : (
        <>
          <p className={PROSE}>
            Stored recipes could not be read, so this recipe cannot be opened.
          </p>
          <p role="alert" className="text-sm text-danger">
            {listError}
          </p>
        </>
      )}
      <p>
        <Link to="/recipes" className={LINK}>
          Back to recipes
        </Link>
      </p>
    </section>
  )
}

type TableView = 'imported' | 'projected'

function ReplayScreen({ recipe, projectId }: { recipe: Recipe; projectId: string | null }) {
  const navigate = useNavigate()
  const projectStore = useOptionalProjectStore()
  const importSession = useImportSession()
  const session = useReplaySession(recipe, {
    onAdopted: async (file, result) => {
      const notice = { replayNotice: { recipeName: recipe.name, fileName: file.fileName } }
      if (projectId === null) {
        navigate('/clean', { state: notice })
        return
      }
      const repository = projectStore?.repository
      if (repository === null || repository === undefined) {
        throw new Error('Project storage is unavailable. The replay result remains in this session but was not saved to the project.')
      }
      const added = await repository.addImportedDataset({
        projectId,
        fileName: file.fileName,
        mediaType: 'text/csv',
        detectedFormat: 'csv',
        importSettings: result.settingsUsed,
        rowCount: result.dataset.rows.length,
        columnCount: result.dataset.columns.length,
        bytes: new Blob([new Uint8Array(file.bytes).buffer], { type: 'text/csv' }),
      })
      await projectStore?.refresh()
      const params = new URLSearchParams({
        projectId,
        datasetId: added.dataset.id,
        versionId: added.dataset.currentVersionId ?? '',
      })
      navigate(`/clean?${params.toString()}`, { state: notice })
    },
  })

  const fileInput = useRef<HTMLInputElement>(null)
  const delimiterSelect = useRef<HTMLSelectElement>(null)
  const encodingSelect = useRef<HTMLSelectElement>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const firstBlocking = useRef<HTMLLIElement>(null)
  const alive = useRef(true)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [view, setView] = useState<TableView>('projected')
  const [showHidden, setShowHidden] = useState(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (session.status === 'ready') resultHeading.current?.focus()
    if (session.status === 'blocked') firstBlocking.current?.focus()
  }, [session.status, session.revision])

  async function readAndOpen(file: File): Promise<void> {
    const buffer = await file.arrayBuffer()
    if (!alive.current) return
    session.chooseFile(file.name, new Uint8Array(buffer))
  }

  function cancelReplay(): void {
    session.cancel()
    navigate('/recipes')
  }

  const staged = session.staged
  const projection =
    session.projection !== null && session.projection.ok ? session.projection : null
  const compatibility = session.compatibility
  const differences = settingsDifferences(recipe.importSettings, session.settings)
  const replayStatus =
    session.file === null
      ? ''
      : session.status === 'staging'
        ? `Reading and parsing ${session.file.fileName}…`
        : session.status === 'projecting'
          ? 'Applying the recipe…'
          : session.status === 'confirming'
            ? 'Applying the recipe to your workspace…'
            : ''

  const displayNames = staged === null ? [] : columnDisplayNames(staged.dataset.columns)
  const displayById = new Map(
    staged === null
      ? []
      : staged.dataset.columns.map((column, index) => [column.id, displayNames[index] ?? column.name]),
  )

  function isProjectedCellChanged(rowIndex: number, columnIndex: number): boolean {
    if (projection === null || staged === null) return false
    const source = projection.rowSources[rowIndex]
    const importedRow = source === undefined ? undefined : staged.dataset.rows[source - 1]
    if (importedRow === undefined) return false
    return projection.dataset.rows[rowIndex]?.[columnIndex] !== importedRow[columnIndex]
  }

  return (
    <div className={`flex min-w-0 flex-col ${PANEL_STACK}`}>
      <section className="flex flex-col gap-2">
        <p className="text-sm">
          <Link to="/recipes" className={LINK}>
            Back to recipes
          </Link>
        </p>
        <h1
          tabIndex={-1}
          className="break-words text-3xl font-semibold tracking-tight text-ink"
        >
          {recipe.name}
        </h1>
        <p className={PROSE}>
          Replay this saved recipe on a CSV file. The file and its data stay in this browser and are
          never uploaded.
        </p>
        <h2 className={SECTION_TITLE}>Recipe steps</h2>
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-ink">
          {recipe.operations.map((operation, index) => (
            <li key={index} className="break-words">
              <span className="font-medium">Step {index + 1}:</span> {describeOperation(operation)}
            </li>
          ))}
        </ol>
        <p className={`text-sm ${PROSE}`}>
          Saved import settings: {describeImportSettings(recipe.importSettings)}.
        </p>
      </section>

      <section aria-labelledby="replay-file-heading" className="flex flex-col gap-3">
        <h2 id="replay-file-heading" className={SECTION_TITLE}>
          Choose a file
        </h2>
        <p className={PROSE_SMALL}>
          Files are comfortable up to {WARN_FILE_BYTES_LABEL}, and a file is refused above{' '}
          {MAX_FILE_BYTES_LABEL} before anything is read.
        </p>
        <FileChooser
          fileName={session.file?.fileName ?? null}
          onFile={(file) => void readAndOpen(file)}
          inputRef={fileInput}
        />
      </section>

      {session.file !== null && (
        <details
          open={settingsOpen || session.status === 'importFailed'}
          onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
          className={CARD_PLAIN}
        >
          <summary className={`cursor-pointer text-lg font-semibold text-ink ${FOCUS_RING}`}>
            Import settings for this file
          </summary>
          <p className={`mt-2 text-sm ${PROSE_SMALL}`}>
            The recipe&rsquo;s saved settings are used unless you change them for this file.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="delimiter" className="text-sm font-medium text-ink">
                Delimiter
              </label>
              <select
                id="delimiter"
                ref={delimiterSelect}
                value={session.settings.delimiter}
                onChange={(event) =>
                  session.changeSettings({ delimiter: event.target.value as Delimiter | 'auto' })
                }
                className={`w-full ${FIELD}`}
              >
                <option value="auto">Auto-detect</option>
                {DELIMITER_CHOICES.map((choice) => (
                  <option key={choice.label} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="encoding" className="text-sm font-medium text-ink">
                Encoding
              </label>
              <select
                id="encoding"
                ref={encodingSelect}
                value={session.settings.encoding}
                onChange={(event) =>
                  session.changeSettings({
                    encoding: event.target.value as SessionSettings['encoding'],
                  })
                }
                className={`w-full ${FIELD}`}
              >
                {ENCODING_CHOICES.map((encoding) => (
                  <option key={encoding} value={encoding}>
                    {ENCODING_CHOICES_LABELS[encoding]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="header-row" className="text-sm font-medium text-ink">
                Header row
              </label>
              <select
                id="header-row"
                value={session.settings.headerRecordIndex}
                onChange={(event) =>
                  session.changeSettings({ headerRecordIndex: Number(event.target.value) })
                }
                className={`w-full ${FIELD}`}
              >
                {Array.from({ length: HEADER_ROW_CHOICES }, (_, index) => (
                  <option key={index + 1} value={index + 1}>
                    Record {index + 1}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {differences.length > 0 && (
            <div className="mt-3 flex flex-col gap-1 rounded-md border border-warning-border-mid bg-warning-soft p-3">
              <p className="text-sm font-medium text-warning">Changed for this file:</p>
              <ul className="list-disc pl-5 text-sm text-warning">
                {differences.map((difference) => (
                  <li key={difference}>{difference}</li>
                ))}
              </ul>
              <p className="text-sm text-warning">
                These settings apply to this replay only; the saved recipe is not changed.
              </p>
            </div>
          )}
        </details>
      )}

      <p
        role="status"
        aria-label="Replay status"
        className={replayStatus === '' ? 'sr-only' : `text-sm font-medium ${PROSE}`}
      >
        {replayStatus}
      </p>

      {session.status === 'importFailed' && session.failedImport !== null && (
        <section
          role="alert"
          aria-labelledby="replay-import-error-heading"
          className={ALERT_CARD}
        >
          <h2 id="replay-import-error-heading" className="text-lg font-semibold text-danger">
            The file could not be read as CSV.
          </h2>
          <ul className="mt-1 flex flex-col gap-1 text-sm text-danger">
            {session.failedImport.errors.map((error, index) => (
              <li key={index}>
                <p>{error.message}</p>
                {error.recordIndexes !== undefined && error.recordIndexes.length > 0 && (
                  <p>
                    Problem in {error.recordIndexes.length === 1 ? 'record' : 'records'}{' '}
                    {error.recordIndexes.join(', ')}.
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => delimiterSelect.current?.focus()}
              className={BTN_SECONDARY}
            >
              Try a different delimiter
            </button>
            <button
              type="button"
              onClick={() => encodingSelect.current?.focus()}
              className={BTN_SECONDARY}
            >
              Try another encoding
            </button>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className={BTN_SECONDARY}
            >
              Choose another file
            </button>
          </div>
        </section>
      )}

      {session.status === 'blocked' && compatibility !== null && (
        <section
          aria-labelledby="replay-blocked-heading"
          className={`flex flex-col gap-3 ${WARNING_CARD}`}
        >
          <h2 id="replay-blocked-heading" className="text-lg font-semibold text-warning">
            This recipe cannot be applied to this file.
          </h2>
          <p className="text-sm text-warning">
            The recipe contains a missing source column, invalid expression, or duplicate calculated-column name, so nothing has been applied. Review the listed issue and choose a compatible file or correct the recipe.
          </p>
          <ul className="flex flex-col gap-2 text-sm text-warning">
            {compatibility.blocking.map((entry, index) => (
              <li
                key={
                  entry.code === 'missing-column'
                    ? `${entry.column.name}\u0000${entry.column.occurrence}`
                    : `blocking-${index}`
                }
                ref={index === 0 ? firstBlocking : undefined}
                tabIndex={index === 0 ? -1 : undefined}
                className={`break-words rounded-md bg-surface p-2 ${FOCUS_RING}`}
              >
                {entry.message}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className={BTN_SECONDARY}
            >
              Choose a different file
            </button>
            <Link to="/recipes" className={BTN_SECONDARY}>
              Back to recipes
            </Link>
          </div>
        </section>
      )}

      {session.status === 'error' && (
        <section
          role="alert"
          aria-labelledby="replay-engine-error-heading"
          className={`flex flex-col gap-2 ${ALERT_CARD}`}
        >
          <h2 id="replay-engine-error-heading" className="text-lg font-semibold text-danger">
            The recipe could not be replayed.
          </h2>
          <p className="text-sm text-danger">{session.errorMessage}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={session.retry} className={BTN_SECONDARY}>
              Try again
            </button>
            <Link to="/recipes" className={BTN_SECONDARY}>
              Back to recipes
            </Link>
          </div>
        </section>
      )}

      {(session.status === 'blocked' ||
        session.status === 'ready' ||
        session.status === 'confirming') &&
        compatibility !== null && <CompatibilityNotes compatibility={compatibility} />}

      {(session.status === 'ready' || session.status === 'confirming') &&
        staged !== null &&
        projection !== null &&
        compatibility !== null && (
          <>
            <section aria-labelledby="replay-result-heading" className="flex flex-col gap-2">
              <h2
                id="replay-result-heading"
                ref={resultHeading}
                tabIndex={-1}
                className={`text-lg font-semibold text-ink ${FOCUS_RING}`}
              >
                Replay result
              </h2>
              <p className={`text-sm ${PROSE}`}>
                Nothing has changed in your workspace yet. Review the result, then apply it or
                cancel.
              </p>
              <ul className={`flex flex-col gap-1 text-sm ${PROSE}`}>
                <li>{`Records in: ${plural(staged.dataset.rows.length, 'record')}`}</li>
                <li>
                  {`Records after the recipe: ${plural(
                    projection.dataset.rows.length,
                    'record',
                  )}`}
                </li>
                <li>{`Rows removed: ${projection.cumulative.rowsRemoved.toLocaleString('en-US')}`}</li>
                <li>
                  {`Values changed: ${projection.cumulative.valuesChanged.toLocaleString('en-US')}`}
                </li>
                <li>
                  {`Columns affected: ${formatColumns(
                    projection.cumulative.columnsAffected,
                    displayById,
                  )}`}
                </li>
              </ul>
            </section>

            <section aria-labelledby="replay-steps-heading" className="flex flex-col gap-2">
              <h2 id="replay-steps-heading" className={SECTION_TITLE}>
                Steps
              </h2>
              <ol className="flex flex-col gap-2">
                {recipe.operations.map((operation, index) => {
                  const report = projection.steps[index]
                  return (
                    <li
                      key={index}
                      className="flex flex-col gap-1 rounded-lg border border-line p-3"
                    >
                      <p className="break-words font-medium text-ink">
                        Step {index + 1}: {describeOperation(operation)}
                      </p>
                      {report !== undefined && (
                        <StepReportDetails step={report} displayById={displayById} />
                      )}
                    </li>
                  )
                })}
              </ol>
            </section>

            <section aria-labelledby="replay-data-heading" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="replay-data-heading" className={SECTION_TITLE}>
                  Data
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <div role="group" aria-label="Data view" className="flex gap-2">
                    <button
                      type="button"
                      aria-pressed={view === 'imported'}
                      onClick={() => setView('imported')}
                      className={BTN_TOGGLE}
                    >
                      Imported
                    </button>
                    <button
                      type="button"
                      aria-pressed={view === 'projected'}
                      onClick={() => setView('projected')}
                      className={BTN_TOGGLE}
                    >
                      Projected
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-pressed={showHidden}
                    onClick={() => setShowHidden((current) => !current)}
                    className={BTN_SECONDARY}
                  >
                    {showHidden ? 'Hide hidden characters' : 'Show hidden characters'}
                  </button>
                </div>
              </div>
              {view === 'projected' && projection.cumulative.rowsRemoved > 0 && (
                <p className={PROSE_SMALL}>
                  {plural(projection.cumulative.rowsRemoved, 'row')} removed; removed rows are not
                  shown.
                </p>
              )}
              <PagedTable
                key={view}
                dataset={view === 'projected' ? projection.dataset : staged.dataset}
                caption={`${session.file?.fileName ?? 'The file'} — ${
                  view === 'projected' ? 'projected' : 'imported'
                } data, shown as plain text, never as markup.`}
                regionLabel={view === 'projected' ? 'Projected data rows' : 'Imported data rows'}
                emptyMessage="The header has no data records under it."
                showHidden={showHidden}
                {...(view === 'projected' ? { isCellChanged: isProjectedCellChanged } : {})}
              />
            </section>

            <section
              aria-labelledby="replay-confirm-heading"
              className={`flex flex-col gap-2 ${CARD_PLAIN}`}
            >
              <h2 id="replay-confirm-heading" className={SECTION_TITLE}>
                Apply to my workspace
              </h2>
              {importSession.bytes !== null ? (
                <p className={`text-sm ${PROSE}`}>
                  Your workspace already has{' '}
                  <span className="font-medium text-ink">{importSession.fileName}</span> and
                  its steps. Applying this recipe replaces the workspace file and its steps;
                  Cancel keeps them.
                </p>
              ) : (
                <p className={`text-sm ${PROSE}`}>
                  Applying this recipe loads the file and the recipe&rsquo;s steps into the
                  cleaning workspace.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={session.confirm}
                  disabled={session.status !== 'ready'}
                  className={BTN_PRIMARY}
                >
                  Apply to my workspace
                </button>
                <button
                  type="button"
                  onClick={cancelReplay}
                  disabled={session.status === 'confirming'}
                  className={BTN_SECONDARY}
                >
                  Cancel
                </button>
              </div>
            </section>
          </>
        )}
    </div>
  )
}

type ProjectRecipeLoadState =
  | { key: string; recipe: Recipe; error: null }
  | { key: string; recipe: null; error: string }

export function ReplayPage() {
  const { recipeId } = useParams()
  const location = useLocation()
  const projectStore = useOptionalProjectStore()
  const { recipes, listError } = useRecipeStore()
  const projectId = new URLSearchParams(location.search).get('projectId')
  const projectRecipeKey =
    projectId === null || recipeId === undefined ? null : JSON.stringify([projectId, recipeId])
  const globalRecipe =
    recipeId === undefined ? null : recipes.find((candidate) => candidate.id === recipeId) ?? null
  const [projectRecipeState, setProjectRecipeState] = useState<ProjectRecipeLoadState | null>(null)

  useEffect(() => {
    if (projectRecipeKey === null || projectId === null || recipeId === undefined) return
    let active = true
    const repository = projectStore?.repository
    void Promise.resolve().then(async () => {
      if (repository === null || repository === undefined) {
        throw new Error('Project storage is unavailable.')
      }
      const record = await repository.getProjectRecipe(projectId, recipeId)
      if (!active) return
      setProjectRecipeState(record === null
        ? { key: projectRecipeKey, recipe: null, error: 'This recipe does not belong to the selected project or no longer exists.' }
        : { key: projectRecipeKey, recipe: record.recipe, error: null })
    }).catch((cause: unknown) => {
      if (!active) return
      setProjectRecipeState({
        key: projectRecipeKey,
        recipe: null,
        error: cause instanceof Error ? cause.message : 'The project recipe could not be loaded.',
      })
    })
    return () => { active = false }
  }, [projectRecipeKey, projectId, recipeId, projectStore?.repository])

  if (projectId !== null) {
    const state = projectRecipeState?.key === projectRecipeKey ? projectRecipeState : null
    if (state === null) {
      return <section className="flex flex-col gap-3"><h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink">Loading project recipe…</h1></section>
    }
    if (state.recipe === null) return <UnknownRecipe listError={state.error} />
    return <ReplayScreen key={state.recipe.id} recipe={state.recipe} projectId={projectId} />
  }

  if (globalRecipe === null) return <UnknownRecipe listError={listError} />
  return <ReplayScreen key={globalRecipe.id} recipe={globalRecipe} projectId={null} />
}
