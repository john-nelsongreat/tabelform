// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { IDBFactory } from 'fake-indexeddb'

import type { ComputeEngine } from '../../src/compute/compute-engine'
import { createProjectRepository } from '../../src/core/projects/repository'
import { BatchReplayPage } from '../../src/ui/replay/BatchReplayPage'
import { ComputeEngineProvider } from '../../src/ui/compute/ComputeEngineProvider'
import { ProjectStoreProvider } from '../../src/ui/projects/ProjectStoreProvider'
import { RecipeStoreProvider } from '../../src/ui/recipes/RecipeStoreProvider'
import { MemoryStorage, makeRecipe, seedRecipes } from './recipe-test-utils'

afterEach(cleanup)

function makeFakeEngine() {
  const transientFailures = new Set(['2'])
  let applyCalls = 0
  const engine = {
    import: async ({ bytes }: { bytes: Uint8Array }) => {
      const text = new TextDecoder().decode(bytes)
      if (text.startsWith('BROKEN')) {
        return { ok: false as const, errors: [{ code: 'parse-error' as const, message: 'Malformed CSV input.' }] }
      }
      const [header = '', data = ''] = text.trim().split(/\r?\n/)
      const names = header.split(',')
      const values = data.split(',')
      return {
        ok: true as const,
        dataset: {
          columns: names.map((name, index) => ({ id: 'column-' + index, name, occurrence: 1, rawHeader: name, synthetic: false })),
          rows: [values],
        },
        warnings: [],
        settingsUsed: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
        detected: { delimiter: ',', delimiterSource: 'detected' as const },
        ignoredRecords: [],
      }
    },
    apply: async ({ dataset }: { dataset: { columns: Array<{ id: string; name: string; occurrence: number; rawHeader: string; synthetic: boolean }>; rows: string[][] } }) => {
      applyCalls += 1
      const id = dataset.rows[0]?.[0] ?? ''
      if (id === '2' && transientFailures.has(id)) {
        transientFailures.delete(id)
        return { ok: false as const, errors: [{ stepIndex: 0, code: 'invalid-operation' as const, message: 'Transient worker failure.' }] }
      }
      return {
        ok: true as const,
        dataset: { columns: dataset.columns, rows: dataset.rows.map(row => row.map(value => value.trim())) },
        rowSources: dataset.rows.map((_, index) => index + 1),
        steps: [],
        cumulative: { rowsRemoved: 0, valuesChanged: 0, columnsAffected: [] },
      }
    },
  }
  return { engine: engine as unknown as ComputeEngine, applyCalls: () => applyCalls }
}

function renderBatch(recipeId: string, storage: MemoryStorage, engine: ComputeEngine, repository: ReturnType<typeof createProjectRepository>) {
  return render(
    <MemoryRouter initialEntries={['/batch-replay/' + recipeId]}>
      <ComputeEngineProvider engine={engine}>
        <ProjectStoreProvider repository={repository}>
          <RecipeStoreProvider storage={storage}>
            <Routes>
              <Route path="/batch-replay/:recipeId" element={<BatchReplayPage />} />
            </Routes>
          </RecipeStoreProvider>
        </ProjectStoreProvider>
      </ComputeEngineProvider>
    </MemoryRouter>,
  )
}

describe('batch recipe replay workspace', () => {
  it('keeps truncated output names unique and within the project name limit', async () => {
    const storage = new MemoryStorage()
    const recipe = makeRecipe({
      id: 'recipe-batch-ui-long-names',
      name: 'Trim names',
      operations: [{ type: 'trim', scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] } }],
      sourceColumns: [{ name: 'id', occurrence: 1 }, { name: 'name', occurrence: 1 }],
    })
    seedRecipes(storage, [recipe])
    const repository = createProjectRepository(new IDBFactory())
    const project = await repository.createProject({ name: 'Long filename outputs' })
    const fake = makeFakeEngine()
    renderBatch(recipe.id, storage, fake.engine, repository)

    const sharedPrefix = 'a'.repeat(245)
    const files = [
      new File(['id,name\n4,Ada\n'], sharedPrefix + 'x.csv', { type: 'text/csv' }),
      new File(['id,name\n5,Bob\n'], sharedPrefix + 'y.csv', { type: 'text/csv' }),
    ]
    await act(async () => {
      fireEvent.change(screen.getByLabelText('CSV files to process'), { target: { files } })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Preflight remaining files' }))
    await waitFor(() => expect(screen.getAllByText('Compatible').length).toBeGreaterThan(1), { timeout: 10000 })
    fireEvent.click(screen.getByRole('button', { name: 'Run compatible files' }))
    await waitFor(() => expect(screen.getAllByText('Complete')).toHaveLength(2), { timeout: 10000 })
    await waitFor(() => expect(screen.getByLabelText('Destination project')).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Destination project'), { target: { value: project.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 successful output(s) to project' }))
    await waitFor(() => expect(screen.getByText(/Saved all 2 successful output snapshot/)).toBeInTheDocument())

    const datasets = await repository.listDatasets(project.id)
    const names = datasets.map(dataset => dataset.name)
    expect(names).toHaveLength(2)
    expect(new Set(names.map(name => name.toLocaleLowerCase('en-US'))).size).toBe(2)
    expect(names.every(name => name.length <= 255)).toBe(true)
  })

  it('preflights all files before applying, isolates failures, retries failed files and atomically saves successes', async () => {
    const storage = new MemoryStorage()
    const recipe = makeRecipe({
      id: 'recipe-batch-ui-001',
      name: 'Trim names',
      operations: [{ type: 'trim', scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] } }],
      sourceColumns: [{ name: 'id', occurrence: 1 }, { name: 'name', occurrence: 1 }],
    })
    seedRecipes(storage, [recipe])
    const repository = createProjectRepository(new IDBFactory())
    const project = await repository.createProject({ name: 'Batch outputs' })
    const fake = makeFakeEngine()
    renderBatch(recipe.id, storage, fake.engine, repository)

    const files = [
      new File(['id,name\n1, Ada \n'], 'good.csv', { type: 'text/csv' }),
      new File(['id,name\n2, Bob \n'], 'retry.csv', { type: 'text/csv' }),
      new File(['id,other\n3,value\n'], 'missing.csv', { type: 'text/csv' }),
      new File(['BROKEN CSV'], 'broken.csv', { type: 'text/csv' }),
    ]
    await act(async () => {
      fireEvent.change(screen.getByLabelText('CSV files to process'), { target: { files } })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Preflight remaining files' }))
    await waitFor(() => {
      expect(screen.getAllByText('Compatible').length).toBeGreaterThan(0)
      expect(screen.getAllByText('Blocked').length).toBeGreaterThan(0)
      expect(screen.getAllByText('Import failed').length).toBeGreaterThan(0)
    }, { timeout: 10000 })
    expect(fake.applyCalls()).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: 'Run compatible files' }))
    await waitFor(() => expect(screen.getAllByText('Complete')).toHaveLength(1))
    expect(screen.getAllByText('Failed').length).toBeGreaterThan(0)
    expect(fake.applyCalls()).toBe(2)

    fireEvent.click(screen.getByRole('button', { name: 'Retry failed files' }))
    await waitFor(() => expect(screen.getAllByText('Complete')).toHaveLength(2), { timeout: 10000 })
    expect(fake.applyCalls()).toBe(3)
    expect(screen.getAllByText('Blocked').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Import failed').length).toBeGreaterThan(0)

    await waitFor(() => expect(screen.getByLabelText('Destination project')).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Destination project'), { target: { value: project.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 successful output(s) to project' }))
    await waitFor(() => expect(screen.getByText(/Saved all 2 successful output snapshot/)).toBeInTheDocument())

    const datasets = await repository.listDatasets(project.id)
    expect(datasets).toHaveLength(2)
    expect(datasets.every(dataset => dataset.sourceFileId === null)).toBe(true)
    expect(datasets.map(dataset => dataset.name).sort()).toEqual(['good-cleaned.csv', 'retry-cleaned.csv'])
    const newestDataset = datasets[0]
    const oldestDataset = datasets[1]
    if (!newestDataset || !oldestDataset) throw new Error('expected two saved output datasets')
    expect(newestDataset.createdAt >= oldestDataset.createdAt).toBe(true)
    const projectDatasetIds = (await repository.getProject(project.id))?.datasetIds ?? []
    expect(new Set(projectDatasetIds)).toEqual(new Set(datasets.map(dataset => dataset.id)))
    expect((await repository.getProject(project.id))?.sourceFileIds).toEqual([])
  })
})
