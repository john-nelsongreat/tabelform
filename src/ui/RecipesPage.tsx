import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import type { RecipeStoreResult } from '../core/recipes/store'
import type { Recipe } from '../core/schemas/recipe'
import { describeOperation, plural } from './clean/descriptions'
import { useRecipeStore } from './recipes/recipe-store-context'
import {
  describeImportSettings,
  describeRecordedColumns,
  formatRecipeDate,
  freeRecipeName,
  isDuplicateRecipeName,
  recipeNameError,
  recipeStepSummary,
} from './recipes/recipe-summary'
import {
  ALERT_CARD,
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  FIELD,
  INSET,
  LINK,
  NOTE,
  PANEL,
  PANEL_STACK,
  PROSE,
  PROSE_SMALL,
  SECTION_TITLE,
  WARNING_CARD,
} from './styles'

export const RECIPES_PRIVACY_NOTE =
  'Recipes are stored only in this browser. They record column names and step settings ' +
  '(including fill values) but never file data or file names. Replay applies a saved recipe ' +
  'to a file you choose without changing the recipe.'

interface RenameError {
  message: string
  suggestion?: string
}

interface RecipeCardProps {
  recipe: Recipe
  /** Names of every other saved recipe, used for the case-insensitive duplicate check. */
  existingNames: readonly string[]
  onRename: (id: string, name: string) => RecipeStoreResult<{ recipe: Recipe }>
  onRemove: (id: string) => RecipeStoreResult<{ removed: boolean }>
  onRenamed: (name: string) => void
  onDeleted: (name: string) => void
}

function RecipeCard({
  recipe,
  existingNames,
  onRename,
  onRemove,
  onRenamed,
  onDeleted,
}: RecipeCardProps) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(recipe.name)
  const [renameError, setRenameError] = useState<RenameError | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const renameTriggerRef = useRef<HTMLButtonElement>(null)
  const deleteTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (renaming) nameInputRef.current?.focus()
  }, [renaming])

  const stepsId = `recipe-steps-${recipe.id}`
  const suggestion = renameError?.suggestion

  function openRename(): void {
    setName(recipe.name)
    setRenameError(null)
    setRenaming(true)
  }

  function cancelRename(): void {
    setRenaming(false)
    setRenameError(null)
    renameTriggerRef.current?.focus()
  }

  function applyRenameSuggestion(): void {
    if (suggestion === undefined) return
    setName(suggestion)
    setRenameError(null)
    nameInputRef.current?.focus()
  }

  function submitRename(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const message = recipeNameError(name)
    if (message !== null) {
      setRenameError({ message })
      return
    }
    const trimmed = name.trim()
    if (isDuplicateRecipeName(trimmed, existingNames)) {
      setRenameError({
        message: `A recipe named "${trimmed}" already exists. Choose another name.`,
        suggestion: freeRecipeName(trimmed, existingNames),
      })
      return
    }
    const result = onRename(recipe.id, trimmed)
    if (!result.ok) {
      setRenameError({ message: result.error.message })
      return
    }
    setRenaming(false)
    setRenameError(null)
    renameTriggerRef.current?.focus()
    onRenamed(result.recipe.name)
  }

  function startDelete(): void {
    setConfirmingDelete(true)
    setDeleteError(null)
  }

  function keepRecipe(): void {
    setConfirmingDelete(false)
    setDeleteError(null)
    deleteTriggerRef.current?.focus()
  }

  function confirmDelete(): void {
    const result = onRemove(recipe.id)
    if (!result.ok) {
      setDeleteError(result.error.message)
      return
    }
    onDeleted(recipe.name)
  }

  return (
    <li className={`flex flex-col gap-3 ${PANEL}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className={SECTION_TITLE}>{recipe.name}</h2>
          <p className={PROSE_SMALL}>
            Created {formatRecipeDate(recipe.createdAt)} · Updated{' '}
            {formatRecipeDate(recipe.updatedAt)} · {plural(recipe.operations.length, 'step')}
          </p>
          <p className={`text-sm ${PROSE}`}>{recipeStepSummary(recipe.operations)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/replay/${recipe.id}`} className={BTN_SECONDARY}>
            Replay
          </Link>
          <Link to={`/batch-replay/${recipe.id}`} className={BTN_SECONDARY}>
            Batch replay
          </Link>
          <button
            ref={renameTriggerRef}
            type="button"
            className={BTN_SECONDARY}
            onClick={openRename}
          >
            Rename
          </button>
          <button
            type="button"
            className={BTN_SECONDARY}
            aria-expanded={expanded}
            aria-controls={stepsId}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? 'Hide steps' : 'View steps'}
          </button>
          <button
            ref={deleteTriggerRef}
            type="button"
            className={BTN_DANGER}
            onClick={startDelete}
          >
            Delete
          </button>
        </div>
      </div>

      {renaming && (
        <form
          aria-label="Rename recipe"
          onSubmit={submitRename}
          className={`flex flex-col gap-2 ${INSET}`}
        >
          <label htmlFor={`rename-input-${recipe.id}`} className="text-sm font-medium text-ink">
            New name
          </label>
          <input
            id={`rename-input-${recipe.id}`}
            ref={nameInputRef}
            value={name}
            aria-invalid={renameError !== null}
            aria-describedby={
              renameError !== null ? `rename-error-${recipe.id}` : undefined
            }
            onChange={(event) => setName(event.target.value)}
            className={FIELD}
          />
          {renameError !== null && (
            <div className="flex flex-col items-start gap-2">
              <p
                role="alert"
                id={`rename-error-${recipe.id}`}
                className="text-sm font-medium text-danger"
              >
                {renameError.message}
              </p>
              {suggestion !== undefined && (
                <button type="button" className={BTN_SECONDARY} onClick={applyRenameSuggestion}>
                  Use &quot;{suggestion}&quot;
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={BTN_PRIMARY}>
              Save name
            </button>
            <button type="button" className={BTN_SECONDARY} onClick={cancelRename}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {confirmingDelete && (
        <div className="flex flex-col items-start gap-2 rounded-md border border-danger-border-soft bg-danger-soft p-3">
          <p className="text-sm font-medium text-danger">
            Delete &quot;{recipe.name}&quot;? This cannot be undone.
          </p>
          {deleteError !== null && (
            <p role="alert" className="text-sm font-medium text-danger">
              {deleteError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN_DANGER} onClick={confirmDelete}>
              Confirm delete
            </button>
            <button type="button" className={BTN_SECONDARY} onClick={keepRecipe}>
              Keep
            </button>
          </div>
        </div>
      )}

      {expanded && (
        <div id={stepsId} className={`flex flex-col gap-2 ${INSET}`}>
          <ol aria-label={`Steps in "${recipe.name}"`} className="list-decimal pl-5 text-sm text-ink">
            {recipe.operations.map((operation, index) => (
              <li key={`${index}-${operation.type}`}>{describeOperation(operation)}</li>
            ))}
          </ol>
          <p className={`text-sm ${PROSE}`}>
            Saved import settings: {describeImportSettings(recipe.importSettings)}.
          </p>
          <p className={`text-sm ${PROSE}`}>
            Recorded columns: {describeRecordedColumns(recipe.sourceColumns)}.
          </p>
        </div>
      )}
    </li>
  )
}

export function RecipesPage() {
  const { recipes, problems, listError, rename, remove, discardProblem } = useRecipeStore()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmingDiscardId, setConfirmingDiscardId] = useState<string | null>(null)
  const [discardError, setDiscardError] = useState<{ id: string; message: string } | null>(null)

  function handleRenamed(name: string): void {
    setNotice(`Renamed recipe to "${name}".`)
  }

  function handleDeleted(name: string): void {
    setNotice(`Deleted "${name}".`)
    headingRef.current?.focus()
  }

  function startDiscard(problemId: string): void {
    setConfirmingDiscardId(problemId)
    setDiscardError(null)
  }

  function keepProblem(): void {
    setConfirmingDiscardId(null)
    setDiscardError(null)
  }

  function discard(problemId: string): void {
    const result = discardProblem(problemId)
    if (!result.ok) {
      setDiscardError({ id: problemId, message: result.error.message })
      return
    }
    setConfirmingDiscardId(null)
    setDiscardError(null)
  }

  return (
    <section className={PANEL_STACK}>
      <div className="flex flex-col gap-2">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-3xl font-semibold tracking-tight text-ink"
        >
          Recipes
        </h1>
        <p className={PROSE_SMALL}>{RECIPES_PRIVACY_NOTE}</p>
      </div>

      <p
        role="status"
        aria-label="Recipe list status"
        className={notice === null ? 'sr-only' : NOTE}
      >
        {notice ?? ''}
      </p>

      {listError !== null && (
        <section
          role="alert"
          aria-labelledby="recipes-error-heading"
          className={`flex flex-col gap-2 ${ALERT_CARD}`}
        >
          <h2 id="recipes-error-heading" className="text-lg font-semibold text-danger">
            Recipes could not be read.
          </h2>
          <p className="text-sm text-danger">{listError}</p>
          <p className="text-sm text-danger">Importing and cleaning still work.</p>
        </section>
      )}

      {listError === null && recipes.length === 0 && problems.length === 0 && (
        <section className={`flex flex-col gap-2 ${PANEL}`}>
          <p className={PROSE}>
            Recipes save an ordered set of cleaning steps in this browser so you can reuse them
            later.
          </p>
          <p className={PROSE}>
            No recipes are saved yet — import a CSV or Excel file from the Cleaning workspace, add steps,
            and save them as a recipe.
          </p>
          <p>
            <Link to="/clean" className={LINK}>
              Open Cleaning workspace
            </Link>
          </p>
        </section>
      )}

      {recipes.length > 0 && (
        <ul aria-label="Saved recipes" className="flex flex-col gap-4">
          {recipes.map((recipe) => (
            <RecipeCard
              key={recipe.id}
              recipe={recipe}
              existingNames={recipes
                .filter((other) => other.id !== recipe.id)
                .map((other) => other.name)}
              onRename={rename}
              onRemove={remove}
              onRenamed={handleRenamed}
              onDeleted={handleDeleted}
            />
          ))}
        </ul>
      )}

      {problems.length > 0 && (
        <section aria-labelledby="problems-heading" className={`flex flex-col gap-3 ${WARNING_CARD}`}>
          <h2 id="problems-heading" className="text-lg font-semibold text-warning">
            Problems
          </h2>
          <p className="text-sm text-warning">
            These stored items are damaged or unreadable. Discard them to remove them from this
            browser&rsquo;s recipe storage.
          </p>
          <ul className="flex flex-col gap-3">
            {problems.map((problem, index) => {
              const problemId = problem.id
              return (
                <li
                  key={`${problemId ?? 'problem'}-${index}`}
                  className="flex flex-col gap-2 rounded-md border border-warning-border-soft bg-surface p-3"
                >
                  <p className="text-sm text-warning">{problem.message}</p>
                  {problemId !== null && confirmingDiscardId === problemId && (
                    <div className="flex flex-col items-start gap-2">
                      <p className={`text-sm ${PROSE}`}>
                        Discard this broken stored item? This cannot be undone.
                      </p>
                      {discardError !== null && discardError.id === problemId && (
                        <p role="alert" className="text-sm font-medium text-danger">
                          {discardError.message}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={BTN_DANGER}
                          onClick={() => discard(problemId)}
                        >
                          Confirm discard
                        </button>
                        <button type="button" className={BTN_SECONDARY} onClick={keepProblem}>
                          Keep
                        </button>
                      </div>
                    </div>
                  )}
                  {problemId !== null && confirmingDiscardId !== problemId && (
                    <div>
                      <button
                        type="button"
                        className={BTN_SECONDARY}
                        onClick={() => startDiscard(problemId)}
                      >
                        Discard
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </section>
  )
}
