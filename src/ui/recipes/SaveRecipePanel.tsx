import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import { createRecipe } from '../../core/schemas/recipe'
import type { Operation } from '../../core/schemas/operations'
import type { RecipeStoreError } from '../../core/recipes/store'
import { describeOperation } from '../clean/descriptions'
import { useImportSession } from '../import-session-context'
import { useRecipeStoreIfAvailable } from './recipe-store-context'
import {
  describeImportSettings,
  describeSourceColumnCount,
  freeRecipeName,
  isDuplicateRecipeName,
  recipeNameError,
  recipeSourceColumns,
} from './recipe-summary'

const SAVE_TRIGGER = 'Save steps as a recipe'
const DISABLED_REASON = 'Add at least one step to save a recipe.'

interface SaveRecipePanelProps {
  operations: readonly Operation[]
}

interface SaveError {
  message: string
  suggestion: string | null
  showRecipesLink: boolean
}

function newRecipeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `recipe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function duplicateError(name: string, existingNames: readonly string[]): SaveError {
  return {
    message: `A recipe named "${name}" already exists. Choose another name.`,
    suggestion: freeRecipeName(name, existingNames),
    showRecipesLink: false,
  }
}

function storeError(
  error: RecipeStoreError,
  name: string,
  existingNames: readonly string[],
): SaveError {
  if (error.code === 'duplicate-name') return duplicateError(name, existingNames)
  return {
    message: error.message,
    suggestion: null,
    showRecipesLink: error.code === 'too-many-recipes' || error.code === 'quota-exceeded',
  }
}

export function SaveRecipePanel({ operations }: SaveRecipePanelProps) {
  const store = useRecipeStoreIfAvailable()
  const { settings, result } = useImportSession()
  const [isOpen, setIsOpen] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<SaveError | null>(null)
  const [saved, setSaved] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const wasOpen = useRef(false)

  useEffect(() => {
    if (isOpen) {
      nameRef.current?.focus()
    } else if (wasOpen.current) {
      triggerRef.current?.focus()
    }
    wasOpen.current = isOpen
  }, [isOpen])

  if (store === null) return null
  const activeStore = store

  const imported = result !== null && result.ok ? result.dataset : null
  const sourceColumns = recipeSourceColumns(imported?.columns ?? [])
  const existingNames = activeStore.recipes.map((recipe) => recipe.name)

  function open(): void {
    setName(freeRecipeName('Cleaning recipe', existingNames))
    setError(null)
    setSaved(false)
    setIsOpen(true)
  }

  function rejectName(message: string): void {
    setError({ message, suggestion: null, showRecipesLink: false })
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (operations.length === 0) return

    const validation = recipeNameError(name)
    if (validation !== null) {
      rejectName(validation)
      return
    }

    const trimmed = name.trim()
    if (isDuplicateRecipeName(trimmed, existingNames)) {
      setError(duplicateError(trimmed, existingNames))
      return
    }

    const recipe = createRecipe(
      {
        name: trimmed,
        importSettings: {
          delimiter: settings.delimiter,
          encoding: settings.encoding,
          headerRecordIndex: settings.headerRecordIndex,
        },
        operations: [...operations],
        sourceColumns,
      },
      { now: () => new Date(), newId: newRecipeId },
    )
    const saveResult = activeStore.save(recipe)
    if (!saveResult.ok) {
      setError(storeError(saveResult.error, trimmed, existingNames))
      return
    }

    setError(null)
    setSaved(true)
    setIsOpen(false)
  }

  return (
    <section
      aria-labelledby="save-recipe-heading"
      className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3"
    >
      <h3 id="save-recipe-heading" className="text-base font-semibold text-slate-900">
        Save as a recipe
      </h3>

      {isOpen ? (
        <form aria-label={SAVE_TRIGGER} onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="recipe-name" className="text-sm font-medium text-slate-700">
              Recipe name
            </label>
            <input
              id="recipe-name"
              ref={nameRef}
              value={name}
              aria-invalid={error !== null}
              aria-describedby={error !== null ? 'recipe-name-error' : undefined}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
            />
          </div>

          <div className="flex flex-col gap-1 text-sm text-slate-700">
            <p>This recipe saves these steps, in order:</p>
            <ol className="list-decimal pl-5">
              {operations.map((operation, index) => (
                <li key={index}>{describeOperation(operation)}</li>
              ))}
            </ol>
            <p>Saved import settings: {describeImportSettings(settings)}.</p>
            <p>{describeSourceColumnCount(sourceColumns)}</p>
            <p>The file name and its data are not saved.</p>
          </div>

          {error !== null && (
            <div className="flex flex-col gap-1 rounded-md border border-red-300 bg-red-50 p-2">
              <p role="alert" id="recipe-name-error" className="text-sm text-red-900">
                {error.message}
              </p>
              {error.suggestion !== null && error.suggestion !== name.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setName(error.suggestion ?? '')
                    setError(null)
                    nameRef.current?.focus()
                  }}
                  className="self-start rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                >
                  Use &quot;{error.suggestion}&quot;
                </button>
              )}
              {error.showRecipesLink && (
                <p className="text-sm text-red-900">
                  <Link
                    to="/recipes"
                    className="rounded-sm font-medium underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                  >
                    Open the recipes page
                  </Link>
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="rounded-md border border-slate-900 bg-slate-900 px-3 py-1.5 text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
            >
              Save recipe
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-1">
          <div>
            <button
              ref={triggerRef}
              type="button"
              disabled={operations.length === 0}
              onClick={open}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
            >
              {SAVE_TRIGGER}
            </button>
          </div>
          {operations.length === 0 && (
            <p className="text-sm text-slate-600">{DISABLED_REASON}</p>
          )}
          {saved && (
            <p role="status" className="text-sm font-medium text-slate-700">
              Recipe saved.{' '}
              <Link
                to="/recipes"
                className="rounded-sm font-medium text-slate-900 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              >
                View recipes
              </Link>
            </p>
          )}
        </div>
      )}
    </section>
  )
}
