// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
  ApplyInput,
  CommitStagedInput,
  ImportInput,
  PreviewInput,
  ProjectReplayInput,
} from '../../src/compute/compute-engine'
import { MainThreadEngine } from '../../src/compute/MainThreadEngine'
import { importCsv } from '../../src/core/import/import-csv'
import { applyOperations } from '../../src/core/operations/applyOperations'
import type { ApplyOperationsResult } from '../../src/core/operations/types'
import type { Operation } from '../../src/core/schemas/operations'
import type { Recipe } from '../../src/core/schemas/recipe'
import type { ImportResult } from '../../src/core/types'
import { CleanPage } from '../../src/ui/CleanPage'
import { CleaningSessionProvider } from '../../src/ui/cleaning-session'
import {
  useCleaningSession,
  type CleaningSessionValue,
} from '../../src/ui/cleaning-session-context'
import {
  ComputeEngineProvider,
  FALLBACK_NOTICE,
} from '../../src/ui/compute/ComputeEngineProvider'
import { ImportSessionProvider } from '../../src/ui/import-session'
import { useImportSession, type ImportSessionValue } from '../../src/ui/import-session-context'
import { RecipeStoreProvider } from '../../src/ui/recipes/RecipeStoreProvider'
import { ReplayPage } from '../../src/ui/replay/ReplayPage'
import { MemoryStorage, makeRecipe, seedRecipes } from './recipe-test-utils'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const TRIM_ALL: Operation = { type: 'trim', scope: { kind: 'all' } }

const REMOVE_EMPTY_ROWS: Operation = { type: 'removeEmptyRows' }

const DEDUPE_NAME: Operation = {
  type: 'removeDuplicates',
  keys: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] },
  keep: 'first',
  caseSensitive: true,
  compareAfterTrim: false,
}

const DROP_MISSING: Operation = {
  type: 'handleMissingValues',
  action: { kind: 'dropRows', columns: [{ name: 'missing', occurrence: 1 }], match: 'any' },
}

const TRIM_FILE = 'id,name\n 1 , Ada \n2, Bob \n'

const SOURCE_COLUMNS = [
  { name: 'id', occurrence: 1 },
  { name: 'name', occurrence: 1 },
]

class CountingEngine extends MainThreadEngine {
  readonly stageInputs: ImportInput[] = []
  readonly projections: ProjectReplayInput[] = []
  readonly commits: CommitStagedInput[] = []
  imports = 0
  applies = 0
  discards = 0

  override import(input: ImportInput): Promise<ImportResult> {
    this.imports += 1
    return super.import(input)
  }

  override apply(input: ApplyInput): Promise<ApplyOperationsResult> {
    this.applies += 1
    return super.apply(input)
  }

  override preview(input: PreviewInput) {
    return super.preview(input)
  }

  override stageImport(input: ImportInput): Promise<ImportResult> {
    this.stageInputs.push(input)
    return super.stageImport(input)
  }

  override projectReplay(input: ProjectReplayInput): Promise<ApplyOperationsResult> {
    this.projections.push(input)
    return super.projectReplay(input)
  }

  override commitStaged(input: CommitStagedInput): Promise<void> {
    this.commits.push(input)
    return super.commitStaged(input)
  }

  override discardStaged(): Promise<void> {
    this.discards += 1
    return super.discardStaged()
  }
}

class GatedStageEngine extends CountingEngine {
  stageAttempts = 0
  private releaseGate: (() => void) | null = null
  private gate: Promise<void> = Promise.resolve()

  hold(): void {
    this.gate = new Promise<void>((resolve) => {
      this.releaseGate = resolve
    })
  }

  release(): void {
    const release = this.releaseGate
    this.releaseGate = null
    release?.()
  }

  override async stageImport(input: ImportInput): Promise<ImportResult> {
    this.stageAttempts += 1
    await this.gate
    return super.stageImport(input)
  }
}

interface HarnessOptions {
  engine?: CountingEngine
  /** Let the provider create its own engine, which exercises the worker fallback. */
  useDefaultEngine?: boolean
  path?: string
}

function trimRecipe(name = 'Trim recipe'): Recipe {
  return makeRecipe({
    name,
    operations: [TRIM_ALL],
    sourceColumns: SOURCE_COLUMNS,
  })
}

function setup(recipe: Recipe, options: HarnessOptions = {}) {
  const storage = new MemoryStorage()
  seedRecipes(storage, [recipe])
  const engine = options.engine ?? new CountingEngine()

  let importValue: ImportSessionValue | undefined
  let cleaningValue: CleaningSessionValue | undefined

  function Probe() {
    importValue = useImportSession()
    cleaningValue = useCleaningSession()
    return null
  }

  const content = (
    <ImportSessionProvider>
      <CleaningSessionProvider>
        <Routes>
          <Route path="/replay/:recipeId" element={<ReplayPage />} />
          <Route path="/clean" element={<CleanPage />} />
          <Route path="/recipes" element={<p>Recipes screen</p>} />
        </Routes>
        <Probe />
      </CleaningSessionProvider>
    </ImportSessionProvider>
  )

  const view = render(
    <MemoryRouter initialEntries={[options.path ?? `/replay/${recipe.id}`]}>
      <RecipeStoreProvider storage={storage}>
        {options.useDefaultEngine === true ? (
          <ComputeEngineProvider>{content}</ComputeEngineProvider>
        ) : (
          <ComputeEngineProvider engine={engine}>{content}</ComputeEngineProvider>
        )}
      </RecipeStoreProvider>
    </MemoryRouter>,
  )

  const importSession = (): ImportSessionValue => {
    if (importValue === undefined) throw new Error('import probe never rendered')
    return importValue
  }
  const cleaningSession = (): CleaningSessionValue => {
    if (cleaningValue === undefined) throw new Error('cleaning probe never rendered')
    return cleaningValue
  }

  async function chooseFile(text: string, fileName: string): Promise<void> {
    const input = screen.getByLabelText('Choose a CSV file')
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File([encode(text).slice()], fileName)] } })
    })
  }

  async function waitForReady(): Promise<HTMLElement> {
    return screen.findByRole('heading', { name: 'Replay result' })
  }

  async function waitForBlocked(): Promise<HTMLElement> {
    return screen.findByRole(
      'heading',
      { name: 'This recipe cannot be applied to this file.' },
    )
  }

  async function openWorkspace(text: string, fileName: string): Promise<void> {
    await act(async () => {
      importSession().openFile(fileName, encode(text))
    })
    await waitFor(
      () => {
        if (importSession().result === null) throw new Error('workspace import still running')
      },
    )
  }

  async function addWorkspaceStep(operation: Operation): Promise<void> {
    act(() => {
      cleaningSession().addStep(operation)
    })
    await waitFor(
      () => {
        const value = cleaningSession()
        if (value.isApplying || value.result === null) throw new Error('apply still running')
      },
    )
  }

  return {
    engine,
    storage,
    view,
    importSession,
    cleaningSession,
    chooseFile,
    waitForReady,
    waitForBlocked,
    openWorkspace,
    addWorkspaceStep,
  }
}

function directApply(text: string, operations: Operation[]) {
  const imported = importCsv(encode(text), {})
  if (!imported.ok) throw new Error('the test fixture does not import')
  const applied = applyOperations(imported.dataset, operations)
  if (!applied.ok) throw new Error('the test fixture does not apply')
  return { imported: imported.dataset, applied }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('replay screen unknown recipe', () => {
  it('explains that the recipe is not available and links back to the list', () => {
    setup(trimRecipe(), { path: '/replay/not-a-real-recipe' })

    expect(screen.getByRole('heading', { level: 1, name: 'Recipe not found' })).toBeInTheDocument()
    expect(screen.getByText(/No saved recipe with this address exists/)).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Back to recipes' })
    expect(link.getAttribute('href')).toBe('/recipes')
    expect(screen.queryByLabelText('Choose a CSV file')).toBeNull()
  })
})

describe('replay screen compatible file', () => {
  it('shows the same cumulative summary and step report as the core computes', async () => {
    const recipe = trimRecipe()
    const harness = setup(recipe)
    const direct = directApply(TRIM_FILE, recipe.operations)

    await harness.chooseFile(TRIM_FILE, 'trim.csv')
    await harness.waitForReady()

    const result = screen.getByRole('region', { name: 'Replay result' })
    expect(
      within(result).getByText(`Records in: ${direct.imported.rows.length} records`),
    ).toBeInTheDocument()
    expect(
      within(result).getByText(
        `Records after the recipe: ${direct.applied.dataset.rows.length} records`,
      ),
    ).toBeInTheDocument()
    expect(
      within(result).getByText(`Rows removed: ${direct.applied.cumulative.rowsRemoved}`),
    ).toBeInTheDocument()
    expect(
      within(result).getByText(`Values changed: ${direct.applied.cumulative.valuesChanged}`),
    ).toBeInTheDocument()
    expect(within(result).getByText('Columns affected: id, name')).toBeInTheDocument()

    const step = direct.applied.steps[0]
    if (step === undefined) throw new Error('the core produced no step report')
    const steps = screen.getByRole('region', { name: 'Steps' })
    expect(within(steps).getByText('Step 1: Trim whitespace (all columns)')).toBeInTheDocument()
    expect(
      within(steps).getByText(`Values changed: ${step.valuesChanged}`),
    ).toBeInTheDocument()
    expect(within(steps).getByText(`Rows removed: ${step.rowsRemoved}`)).toBeInTheDocument()

    const projected = screen.getByRole('region', { name: 'Projected data rows' })
    expect(within(projected).getByText('Ada')).toBeInTheDocument()
    expect(projected.querySelectorAll('td[data-changed="true"]')).toHaveLength(
      direct.applied.cumulative.valuesChanged,
    )

    expect(harness.engine.stageInputs).toHaveLength(1)
    expect(harness.engine.projections).toHaveLength(1)
    expect(harness.engine.imports).toBe(0)
    expect(harness.engine.commits).toHaveLength(0)
    expect(harness.engine.discards).toBe(0)
  })

  it('offers the imported view as well as the projected view', async () => {
    const harness = setup(trimRecipe())

    await harness.chooseFile(TRIM_FILE, 'trim.csv')
    await harness.waitForReady()

    const importedButton = screen.getByRole('button', { name: 'Imported' })
    const projectedButton = screen.getByRole('button', { name: 'Projected' })
    expect(projectedButton.getAttribute('aria-pressed')).toBe('true')
    expect(importedButton.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(importedButton)
    const imported = screen.getByRole('region', { name: 'Imported data rows' })
    expect(within(imported).getByText('Ada')).toBeInTheDocument()
    expect(imported.querySelectorAll('td[data-changed="true"]')).toHaveLength(0)
  })
})

describe('replay screen blocked file', () => {
  it('lists every missing column with its step, never projects and offers no confirm', async () => {
    const recipe = makeRecipe({
      name: 'Missing column recipe',
      operations: [DROP_MISSING],
      sourceColumns: [{ name: 'missing', occurrence: 1 }],
    })
    const harness = setup(recipe)

    await harness.chooseFile('id,name\n1,Ada\n', 'without-column.csv')
    await harness.waitForBlocked()

    const message =
      'Column "missing" (occurrence 1) is missing from the new file (used in step 1).'
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apply to my workspace' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Choose a different file' })).toBeInTheDocument()
    const blocked = screen.getByRole('region', {
      name: 'This recipe cannot be applied to this file.',
    })
    expect(within(blocked).getByRole('link', { name: 'Back to recipes' }).getAttribute('href')).toBe(
      '/recipes',
    )
    expect(harness.engine.projections).toHaveLength(0)

    await waitFor(() => {
      expect(document.activeElement?.textContent).toContain(message)
    })
  })

  it('shows compatibility warnings and file notes while blocked', async () => {
    const recipe = makeRecipe({
      name: 'Warnings recipe',
      operations: [TRIM_ALL, DEDUPE_NAME],
      sourceColumns: SOURCE_COLUMNS,
    })
    const harness = setup(recipe)

    await harness.chooseFile('id,name,note\n1,,a\n2,,b\n', 'warnings.csv')
    await harness.waitForReady()

    const warnings = screen.getByRole('region', { name: 'Warnings' })
    expect(
      within(warnings).getByText(
        'This recipe applies a step to all columns and was saved with 2 named columns; the new file has 3.',
      ),
    ).toBeInTheDocument()
    expect(
      within(warnings).getByText(
        'Column "name" (occurrence 1) is entirely empty in the new file (used in step 2).',
      ),
    ).toBeInTheDocument()

    const notes = screen.getByRole('region', { name: 'Notes about this file' })
    expect(
      within(notes).getByText('Extra columns the recipe does not use: note.'),
    ).toBeInTheDocument()
  })
})

describe('replay screen import recovery', () => {
  it('shows the import error with recovery controls and recovers with another file', async () => {
    const harness = setup(trimRecipe())

    await harness.chooseFile('id,name\n1,"oops\n', 'broken.csv')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The file could not be read as CSV.')
    expect(within(alert).getByRole('button', { name: 'Try a different delimiter' })).toBeVisible()
    expect(within(alert).getByRole('button', { name: 'Try another encoding' })).toBeVisible()
    expect(within(alert).getByRole('button', { name: 'Choose another file' })).toBeVisible()
    // The settings disclosure opens itself so the recovery buttons can focus real controls.
    expect(screen.getByLabelText('Delimiter')).toBeVisible()

    await harness.chooseFile(TRIM_FILE, 'recovered.csv')
    await harness.waitForReady()

    expect(harness.engine.stageInputs).toHaveLength(2)
    expect(screen.queryByText('The file could not be read as CSV.')).toBeNull()
  })

  it('restages after a settings override and lists the difference', async () => {
    const recipe = trimRecipe()
    const harness = setup(recipe)

    await harness.chooseFile('id;name\n1;Ada\n', 'semicolon.csv')
    await harness.waitForReady()
    expect(harness.engine.stageInputs).toHaveLength(1)

    fireEvent.change(screen.getByLabelText('Delimiter'), { target: { value: ';' } })
    await waitFor(() => {
      expect(harness.engine.stageInputs).toHaveLength(2)
    })
    await harness.waitForReady()

    expect(
      await screen.findByText('Delimiter: semicolon (the recipe uses auto-detect)'),
    ).toBeInTheDocument()
    expect(screen.getByText('Changed for this file:')).toBeInTheDocument()
    expect(harness.engine.stageInputs[1]?.settings.delimiter).toBe(';')
    expect(harness.engine.stageInputs[1]?.revision).toBeGreaterThan(
      harness.engine.stageInputs[0]?.revision ?? 0,
    )
  })
})

describe('replay screen status region', () => {
  it('keeps the status region mounted at rest', () => {
    setup(trimRecipe())

    const region = screen.getByRole('status', { name: 'Replay status' })
    expect(region.textContent).toBe('')
    expect(region.className).toContain('sr-only')
  })
})

describe('replay screen supersession', () => {
  it('keeps only the latest of two quick file choices', async () => {
    const engine = new GatedStageEngine()
    const harness = setup(trimRecipe(), { engine })
    engine.hold()

    const status = screen.getByRole('status', { name: 'Replay status' })

    await harness.chooseFile('id,name\n 1 , Ada \n', 'first.csv')
    await waitFor(() => {
      expect(engine.stageAttempts).toBe(1)
    })
    await waitFor(() => {
      expect(status).toHaveTextContent('Reading and parsing first.csv…')
    })
    expect(screen.getByRole('status', { name: 'Replay status' })).toBe(status)

    await harness.chooseFile('id,name\n2, Bob \n', 'second.csv')
    await waitFor(() => {
      expect(status).toHaveTextContent('Reading and parsing second.csv…')
    })
    expect(screen.getByRole('status', { name: 'Replay status' })).toBe(status)

    engine.release()
    await harness.waitForReady()
    expect(screen.getByRole('status', { name: 'Replay status' })).toBe(status)
    expect(status.textContent).toBe('')

    const projected = screen.getByRole('region', { name: 'Projected data rows' })
    expect(within(projected).getByText('Bob')).toBeInTheDocument()
    expect(within(projected).queryByText('Ada')).toBeNull()
    expect(engine.stageInputs).toHaveLength(2)
    expect(engine.projections.at(-1)?.revision).toBe(engine.stageInputs.at(-1)?.revision)
  })
})

describe('replay screen cancel and unmount', () => {
  it('cancel keeps the workspace untouched and discards the staged file once', async () => {
    const harness = setup(trimRecipe())
    await harness.openWorkspace('id,name\n1,Ada\n', 'workspace.csv')
    await harness.addWorkspaceStep(REMOVE_EMPTY_ROWS)

    const workspaceName = harness.importSession().fileName
    const workspaceSteps = harness.cleaningSession().operations
    expect(workspaceSteps).toHaveLength(1)

    await harness.chooseFile(TRIM_FILE, 'cancel-me.csv')
    await harness.waitForReady()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(await screen.findByText('Recipes screen')).toBeInTheDocument()
    expect(harness.importSession().fileName).toBe(workspaceName)
    expect(harness.cleaningSession().operations).toBe(workspaceSteps)
    expect(harness.cleaningSession().clearedNotice).toBeNull()
    await waitFor(() => {
      expect(harness.engine.discards).toBe(1)
    })
    expect(harness.engine.commits).toHaveLength(0)
  })

  it('discards the staged file when the screen unmounts', async () => {
    const harness = setup(trimRecipe())

    await harness.chooseFile(TRIM_FILE, 'unmount.csv')
    await harness.waitForReady()
    expect(harness.engine.discards).toBe(0)

    harness.view.unmount()
    await waitFor(() => {
      expect(harness.engine.discards).toBe(1)
    })
  })
})

describe('replay screen confirm', () => {
  it('adopts the staged file and the recipe steps without a second import', async () => {
    const recipe = trimRecipe()
    const harness = setup(recipe)

    await harness.chooseFile(TRIM_FILE, 'trim.csv')
    await harness.waitForReady()
    fireEvent.click(screen.getByRole('button', { name: 'Apply to my workspace' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cleaning workspace' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Applied "Trim recipe" to trim.csv. The recipe steps are in the cleaning workspace.',
      ),
    ).toBeInTheDocument()

    expect(harness.engine.imports).toBe(0)
    expect(harness.engine.stageInputs).toHaveLength(1)
    expect(harness.engine.commits).toHaveLength(1)
    expect(harness.importSession().fileName).toBe('trim.csv')
    expect(harness.importSession().result?.ok).toBe(true)
    expect(harness.cleaningSession().operations).toEqual(recipe.operations)
    expect(harness.cleaningSession().clearedNotice).toBeNull()
    expect(screen.queryByText(/Steps were cleared/)).toBeNull()

    await waitFor(() => {
      const value = harness.cleaningSession().result
      if (value === null || !value.ok) throw new Error('the adopted steps are still applying')
      expect(value.dataset.rows).toEqual([
        ['1', 'Ada'],
        ['2', 'Bob'],
      ])
    })
  })

  it('warns that an existing workspace file and its steps will be replaced', async () => {
    const recipe = trimRecipe()
    const harness = setup(recipe)
    await harness.openWorkspace('id,name\n1,Ada\n', 'workspace.csv')
    await harness.addWorkspaceStep(REMOVE_EMPTY_ROWS)

    await harness.chooseFile(TRIM_FILE, 'replacement.csv')
    await harness.waitForReady()

    const confirmArea = screen.getByRole('region', { name: 'Apply to my workspace' })
    expect(confirmArea).toHaveTextContent(/already has workspace\.csv and its steps/)
    expect(confirmArea).toHaveTextContent(/replaces the workspace file and its steps/)

    fireEvent.click(within(confirmArea).getByRole('button', { name: 'Apply to my workspace' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cleaning workspace' }),
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(harness.importSession().fileName).toBe('replacement.csv')
      expect(harness.cleaningSession().operations).toEqual(recipe.operations)
    })
    expect(harness.cleaningSession().clearedNotice).toBeNull()
  })
})

describe('replay screen determinism', () => {
  it('shows identical numbers when the same file is replayed twice', async () => {
    const harness = setup(trimRecipe())

    await harness.chooseFile(TRIM_FILE, 'same.csv')
    await harness.waitForReady()
    const first = screen.getByRole('region', { name: 'Replay result' }).textContent

    await harness.chooseFile(TRIM_FILE, 'same.csv')
    await waitFor(() => {
      expect(harness.engine.stageInputs).toHaveLength(2)
    })
    await harness.waitForReady()
    const second = screen.getByRole('region', { name: 'Replay result' }).textContent

    expect(second).toBe(first)
  })
})

describe('replay screen fallback', () => {
  it('shows the fallback notice and still replays on the main thread', async () => {
    vi.stubGlobal('Worker', undefined)
    const harness = setup(trimRecipe(), { useDefaultEngine: true })

    expect(screen.getByText(FALLBACK_NOTICE)).toBeInTheDocument()

    await harness.chooseFile(TRIM_FILE, 'fallback.csv')
    await harness.waitForReady()

    const projected = screen.getByRole('region', { name: 'Projected data rows' })
    expect(within(projected).getByText('Ada')).toBeInTheDocument()
  })
})
