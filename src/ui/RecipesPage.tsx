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

export const RECIPES_PRIVACY_NOTE =
  'Recipes are stored only in this browser. They record column names and step settings ' +
  '(including fill values) but never file data or file names. Replay applies a saved recipe ' +
  'to a file you choose without changing the recipe.'

const PRIMARY_BUTTON =
  'rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500'
const SECONDARY_BUTTON =
  'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500'
const DANGER_BUTTON =
  'rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-800 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500'
const INPUT =
  'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500'
const LINK =
  'rounded-sm font-medium text-slate-900 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500'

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
    <li className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-lg font-semibold text-slate-900">{recipe.name}</h2>
          <p className="text-sm text-slate-600">
            Created {formatRecipeDate(recipe.createdAt)} · Updated{' '}
            {formatRecipeDate(recipe.updatedAt)} · {plural(recipe.operations.length, 'step')}
          </p>
          <p className="text-sm text-slate-700">{recipeStepSummary(recipe.operations)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/replay/${recipe.id}`} className={SECONDARY_BUTTON}>
            Replay
          </Link>
          <button
            ref={renameTriggerRef}
            type="button"
            className={SECONDARY_BUTTON}
            onClick={openRename}
          >
            Rename
          </button>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            aria-expanded={expanded}
            aria-controls={stepsId}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? 'Hide steps' : 'View steps'}
          </button>
          <button
            ref={deleteTriggerRef}
            type="button"
            className={DANGER_BUTTON}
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
          className="flex flex-col gap-2 rounded-md border border-slate-200 bg-slate-50 p-3"
        >
          <label
            htmlFor={`rename-input-${recipe.id}`}
            className="text-sm font-medium text-slate-800"
          >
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
            className={INPUT}
          />
          {renameError !== null && (
            <div className="flex flex-col items-start gap-2">
              <p
                role="alert"
                id={`rename-error-${recipe.id}`}
                className="text-sm font-medium text-red-800"
              >
                {renameError.message}
              </p>
              {suggestion !== undefined && (
                <button type="button" className={SECONDARY_BUTTON} onClick={applyRenameSuggestion}>
                  Use &quot;{suggestion}&quot;
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={PRIMARY_BUTTON}>
              Save name
            </button>
            <button type="button" className={SECONDARY_BUTTON} onClick={cancelRename}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {confirmingDelete && (
        <div className="flex flex-col items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3">
          <p className="text-sm font-medium text-red-900">
            Delete &quot;{recipe.name}&quot;? This cannot be undone.
          </p>
          {deleteError !== null && (
            <p role="alert" className="text-sm font-medium text-red-800">
              {deleteError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={DANGER_BUTTON} onClick={confirmDelete}>
              Confirm delete
            </button>
            <button type="button" className={SECONDARY_BUTTON} onClick={keepRecipe}>
              Keep
            </button>
          </div>
        </div>
      )}

      {expanded && (
        <div
          id={stepsId}
          className="flex flex-col gap-2 rounded-md border border-slate-200 bg-slate-50 p-3"
        >
          <ol
            aria-label={`Steps in "${recipe.name}"`}
            className="list-decimal pl-5 text-sm text-slate-800"
          >
            {recipe.operations.map((operation, index) => (
              <li key={`${index}-${operation.type}`}>{describeOperation(operation)}</li>
            ))}
          </ol>
          <p className="text-sm text-slate-700">
            Saved import settings: {describeImportSettings(recipe.importSettings)}.
          </p>
          <p className="text-sm text-slate-700">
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
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-3xl font-semibold tracking-tight text-slate-900"
        >
          Recipes
        </h1>
        <p className="text-sm text-slate-600">{RECIPES_PRIVACY_NOTE}</p>
      </div>

      {notice !== null && (
        <p
          role="status"
          className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900"
        >
          {notice}
        </p>
      )}

      {listError !== null && (
        <section
          role="alert"
          aria-labelledby="recipes-error-heading"
          className="flex flex-col gap-2 rounded-lg border border-red-300 bg-red-50 p-4"
        >
          <h2 id="recipes-error-heading" className="text-lg font-semibold text-red-900">
            Recipes could not be read.
          </h2>
          <p className="text-sm text-red-900">{listError}</p>
          <p className="text-sm text-red-900">Importing and cleaning still work.</p>
        </section>
      )}

      {listError === null && recipes.length === 0 && problems.length === 0 && (
        <section className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-slate-700">
            Recipes save an ordered set of cleaning steps in this browser so you can reuse them
            later.
          </p>
          <p className="text-slate-700">
            No recipes are saved yet — import a CSV file, add steps in the cleaning workspace, and
            save them as a recipe.
          </p>
          <p>
            <Link to="/import" className={LINK}>
              Import a CSV file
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
        <section
          aria-labelledby="problems-heading"
          className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4"
        >
          <h2 id="problems-heading" className="text-lg font-semibold text-amber-900">
            Problems
          </h2>
          <p className="text-sm text-amber-900">
            These stored items are damaged or unreadable. Discard them to remove them from this
            browser&rsquo;s recipe storage.
          </p>
          <ul className="flex flex-col gap-3">
            {problems.map((problem, index) => {
              const problemId = problem.id
              return (
                <li
                  key={`${problemId ?? 'problem'}-${index}`}
                  className="flex flex-col gap-2 rounded-md border border-amber-200 bg-white p-3"
                >
                  <p className="text-sm text-amber-900">{problem.message}</p>
                  {problemId !== null && confirmingDiscardId === problemId && (
                    <div className="flex flex-col items-start gap-2">
                      <p className="text-sm text-slate-700">
                        Discard this broken stored item? This cannot be undone.
                      </p>
                      {discardError !== null && discardError.id === problemId && (
                        <p role="alert" className="text-sm font-medium text-red-800">
                          {discardError.message}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={DANGER_BUTTON}
                          onClick={() => discard(problemId)}
                        >
                          Confirm discard
                        </button>
                        <button type="button" className={SECONDARY_BUTTON} onClick={keepProblem}>
                          Keep
                        </button>
                      </div>
                    </div>
                  )}
                  {problemId !== null && confirmingDiscardId !== problemId && (
                    <div>
                      <button
                        type="button"
                        className={SECONDARY_BUTTON}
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
