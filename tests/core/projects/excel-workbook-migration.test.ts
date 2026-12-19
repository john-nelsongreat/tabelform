import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'

import {
  createProjectExcelPersistence,
  PROJECT_EXCEL_WORKBOOKS_STORE,
  PROJECT_EXCEL_DATABASE_VERSION,
} from '../../../src/core/projects/excel-workbook-store'
import {
  createProjectRepository,
  PROJECT_DATABASE_NAME,
  PROJECT_DATABASE_VERSION,
} from '../../../src/core/projects/repository'

describe('project Excel IndexedDB migration', () => {
  it.each([1, 2, 3])('upgrades an existing schema-v%s database without losing project records', async (oldVersion) => {
    const factory = new IDBFactory()
    const oldDatabase = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(PROJECT_DATABASE_NAME, oldVersion)
      request.onupgradeneeded = () => {
        const database = request.result
        database.createObjectStore('projects', { keyPath: 'id' })
        if (oldVersion >= 2) {
          const datasets = database.createObjectStore('datasets', { keyPath: 'id' })
          datasets.createIndex('projectId', 'projectId')
          const sources = database.createObjectStore('sourceFiles', { keyPath: 'id' })
          sources.createIndex('projectId', 'projectId')
        }
        if (oldVersion >= 3) {
          const versions = database.createObjectStore('datasetVersions', { keyPath: 'id' })
          versions.createIndex('projectId', 'projectId')
          versions.createIndex('datasetId', 'datasetId')
          versions.createIndex('projectDataset', ['projectId', 'datasetId'])
          const activity = database.createObjectStore('activity', { keyPath: 'id' })
          activity.createIndex('projectId', 'projectId')
          activity.createIndex('createdAt', 'createdAt')
          const recipes = database.createObjectStore('projectRecipes', { keyPath: 'id' })
          recipes.createIndex('projectId', 'projectId')
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const existingProject = {
      schemaVersion: 1,
      id: `existing-project-v${oldVersion}`,
      name: 'Existing project',
      description: '',
      createdAt: '2026-12-14T09:00:00.000Z',
      updatedAt: '2026-12-14T09:00:00.000Z',
      archivedAt: null,
      datasetIds: [],
      sourceFileIds: [],
    }
    await new Promise<void>((resolve, reject) => {
      const transaction = oldDatabase.transaction('projects', 'readwrite')
      transaction.objectStore('projects').add(existingProject)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
    oldDatabase.close()

    const persistence = createProjectExcelPersistence(factory)
    expect(await persistence.list(existingProject.id)).toEqual([])

    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(PROJECT_DATABASE_NAME)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      expect(upgraded.version).toBe(PROJECT_EXCEL_DATABASE_VERSION)
      expect(upgraded.objectStoreNames.contains(PROJECT_EXCEL_WORKBOOKS_STORE)).toBe(true)
      const stored = await new Promise<unknown>((resolve, reject) => {
        const transaction = upgraded.transaction('projects', 'readonly')
        const request = transaction.objectStore('projects').get(existingProject.id)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      expect(stored).toEqual(existingProject)
    } finally {
      upgraded.close()
    }

    expect(PROJECT_DATABASE_VERSION).toBe(PROJECT_EXCEL_DATABASE_VERSION)
    const repository = createProjectRepository(factory)
    expect(await repository.getProject(existingProject.id)).toMatchObject({ id: existingProject.id })
  })
})
