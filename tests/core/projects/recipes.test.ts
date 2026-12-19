import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'

import {
  createProjectRepository,
  PROJECT_DATABASE_NAME,
  ProjectRepositoryError,
  type ProjectRepository,
  type ProjectRepositoryErrorCode,
} from '../../../src/core/projects/repository'
import type { Project } from '../../../src/core/projects/model'
import type { Recipe } from '../../../src/core/schemas/recipe'

const TIMESTAMP = '2026-12-12T12:00:00.000Z'

function makeRecipe(index: number, patch: Partial<Recipe> = {}): Recipe {
  return {
    schemaVersion: 1,
    id: `recipe-${String(index).padStart(4, '0')}`,
    name: `Recipe ${index}`,
    importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    operations: [{ type: 'trim', scope: { kind: 'all' } }],
    sourceColumns: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...patch,
  }
}

function createHarness(): { repository: ProjectRepository; factory: IDBFactory } {
  const factory = new IDBFactory()
  return {
    factory,
    repository: createProjectRepository(factory, { now: () => new Date(TIMESTAMP) }),
  }
}

async function createProject(repository: ProjectRepository, name: string): Promise<Project> {
  return repository.createProject({ name })
}

async function expectRepositoryError(
  operation: Promise<unknown>,
  code: ProjectRepositoryErrorCode,
  message: string,
): Promise<void> {
  let error: unknown
  try {
    await operation
  } catch (cause) {
    error = cause
  }
  expect(error).toBeInstanceOf(ProjectRepositoryError)
  expect(error).toMatchObject({ code, message })
}

async function readRawRows(
  factory: IDBFactory,
  storeName: string,
): Promise<Array<Record<string, unknown>>> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(PROJECT_DATABASE_NAME)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readonly')
      const request = transaction.objectStore(storeName).getAll()
      request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>)
      request.onerror = () => reject(request.error)
    })
  } finally {
    database.close()
  }
}

describe('project recipe repository', () => {
  it('rejects case-insensitive duplicate recipe names without overwriting the original', async () => {
    const { repository } = createHarness()
    const project = await createProject(repository, 'Recipe duplicates')
    const original = await repository.saveProjectRecipe(project.id, makeRecipe(1, { name: 'Trim names' }))

    await expectRepositoryError(
      repository.saveProjectRecipe(project.id, makeRecipe(2, { name: '  trim NAMES  ' })),
      'conflict',
      'A recipe named "trim NAMES" already exists in this project.',
    )

    const recipes = await repository.listProjectRecipes(project.id)
    expect(recipes).toHaveLength(1)
    expect(recipes[0]).toMatchObject({ id: original.id, recipe: { name: 'Trim names' } })
  })

  it('enforces the 50-recipe per-project limit', async () => {
    const { repository } = createHarness()
    const project = await createProject(repository, 'Recipe limit')

    for (let index = 1; index <= 50; index += 1) {
      await repository.saveProjectRecipe(project.id, makeRecipe(index))
    }

    await expectRepositoryError(
      repository.saveProjectRecipe(project.id, makeRecipe(51)),
      'conflict',
      'A project can store up to 50 recipes.',
    )

    expect(await repository.listProjectRecipes(project.id)).toHaveLength(50)
  })

  it('rejects a recipe whose serialized form exceeds 100 KiB', async () => {
    const { repository } = createHarness()
    const project = await createProject(repository, 'Recipe size limit')
    const oversized = makeRecipe(1, {
      name: 'Oversized recipe',
      sourceColumns: Array.from({ length: 500 }, (_, index) => ({
        name: `column-${index}-${'x'.repeat(300)}`,
        occurrence: 1,
      })),
    })
    expect(new TextEncoder().encode(JSON.stringify(oversized)).byteLength).toBeGreaterThan(100 * 1024)

    await expectRepositoryError(
      repository.saveProjectRecipe(project.id, oversized),
      'invalid-record',
      'This recipe is larger than 100 KiB and was not saved.',
    )

    expect(await repository.listProjectRecipes(project.id)).toHaveLength(0)
    await repository.saveProjectRecipe(project.id, makeRecipe(2, { name: 'Small recipe' }))
    expect(await repository.listProjectRecipes(project.id)).toHaveLength(1)
  })

  it('blocks all recipe writes while the project is archived, then allows them after restore', async () => {
    const { repository } = createHarness()
    const project = await createProject(repository, 'Archived recipes')
    const original = await repository.saveProjectRecipe(project.id, makeRecipe(1, { name: 'Trim names' }))
    await repository.archiveProject(project.id)

    await expectRepositoryError(
      repository.saveProjectRecipe(project.id, makeRecipe(2)),
      'conflict',
      'Archived projects cannot receive new recipes.',
    )
    await expectRepositoryError(
      repository.renameProjectRecipe(project.id, original.id, 'Renamed while archived'),
      'conflict',
      'Archived projects cannot rename recipes.',
    )
    await expectRepositoryError(
      repository.removeProjectRecipe(project.id, original.id),
      'conflict',
      'Archived projects cannot remove recipes.',
    )

    const archivedRecipes = await repository.listProjectRecipes(project.id)
    expect(archivedRecipes).toHaveLength(1)
    expect(archivedRecipes[0]).toMatchObject({ recipe: { name: 'Trim names' } })

    await repository.restoreProject(project.id)
    const renamed = await repository.renameProjectRecipe(project.id, original.id, 'Renamed after restore')
    expect(renamed.recipe.name).toBe('Renamed after restore')
    expect(await repository.removeProjectRecipe(project.id, original.id)).toBe(true)
    expect(await repository.listProjectRecipes(project.id)).toHaveLength(0)
  })

  it('rejects invalid recipes before writing anything', async () => {
    const { repository } = createHarness()
    const project = await createProject(repository, 'Invalid recipes')

    const emptyOperations = { ...makeRecipe(1), operations: [] } as unknown as Recipe
    await expectRepositoryError(
      repository.saveProjectRecipe(project.id, emptyOperations),
      'invalid-record',
      'The recipe is invalid and was not saved.',
    )

    const blankName = { ...makeRecipe(2), name: '   ' } as unknown as Recipe
    await expectRepositoryError(
      repository.saveProjectRecipe(project.id, blankName),
      'invalid-record',
      'The recipe is invalid and was not saved.',
    )

    expect(await repository.listProjectRecipes(project.id)).toHaveLength(0)
  })

  it('rolls back an interrupted project deletion and then removes all recipe-linked records', async () => {
    const { repository, factory } = createHarness()
    const doomed = await createProject(repository, 'Recipes to delete')
    const kept = await createProject(repository, 'Recipes to keep')
    const imported = await repository.addImportedDataset({
      projectId: doomed.id,
      fileName: 'doomed.csv',
      bytes: new Blob(['id,name\n1,Ada\n'], { type: 'text/csv' }),
      detectedFormat: 'csv',
      importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
      rowCount: 1,
      columnCount: 2,
    })
    await repository.saveProjectRecipe(doomed.id, makeRecipe(1, { name: 'Doomed recipe' }))
    await repository.saveProjectRecipe(kept.id, makeRecipe(2, { name: 'Kept recipe' }))

    // Fail the final project delete after the recipe, dataset and source deletes are
    // queued. The repository must abort the whole transaction rather than leave orphans.
    const originalDelete = IDBObjectStore.prototype.delete
    let failures = 0
    IDBObjectStore.prototype.delete = function patchedDelete(this: IDBObjectStore, key: IDBValidKey) {
      if (this.name === 'projects' && this.transaction.mode === 'readwrite' && failures === 0) {
        failures += 1
        throw new Error('injected project deletion failure')
      }
      return originalDelete.call(this, key)
    }
    try {
      await expectRepositoryError(
        repository.deleteProject(doomed.id),
        'transaction-failed',
        'The project change could not be completed. No partial change was saved.',
      )
    } finally {
      IDBObjectStore.prototype.delete = originalDelete
    }

    expect(failures).toBe(1)
    expect(await repository.getProject(doomed.id)).not.toBeNull()
    expect(await repository.listDatasets(doomed.id)).toHaveLength(1)
    expect(await repository.getSourceFile(doomed.id, imported.sourceFile.id)).not.toBeNull()
    expect(await repository.listDatasetVersions(doomed.id, imported.dataset.id)).toHaveLength(1)
    expect(await repository.listProjectRecipes(doomed.id)).toHaveLength(1)

    expect(await repository.deleteProject(doomed.id)).toBe(true)
    expect(await repository.getProject(doomed.id)).toBeNull()
    expect(await repository.listDatasets(doomed.id)).toHaveLength(0)
    expect(await repository.getSourceFile(doomed.id, imported.sourceFile.id)).toBeNull()
    expect(await repository.listDatasetVersions(doomed.id, imported.dataset.id)).toHaveLength(0)
    expect(await repository.listProjectRecipes(doomed.id)).toHaveLength(0)
    expect(await repository.listActivity(doomed.id)).toHaveLength(0)

    expect(await repository.getProject(kept.id)).not.toBeNull()
    expect((await repository.listProjectRecipes(kept.id)).map((value) => value.recipe.name)).toEqual([
      'Kept recipe',
    ])
    expect(await repository.deleteProject('missing-project')).toBe(false)

    for (const storeName of [
      'datasets',
      'sourceFiles',
      'datasetVersions',
      'activity',
      'projectRecipes',
    ]) {
      const rows = await readRawRows(factory, storeName)
      expect(rows.filter((row) => row.projectId === doomed.id)).toEqual([])
    }
    const projects = await readRawRows(factory, 'projects')
    expect(projects.filter((row) => row.id === doomed.id)).toEqual([])
  })
})
