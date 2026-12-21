import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'

import { cleaningOperationLog } from '../../../src/core/projects/cleaning-version'
import {
  createProjectRepository,
  ProjectRepositoryError,
} from '../../../src/core/projects/repository'

const TIMESTAMP = '2026-12-21T00:00:00.000Z'
const IMPORT_SETTINGS = { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 } as const
const OPERATIONS = [{ type: 'trim', scope: { kind: 'all' } }] as const

function item(name: string, csv: string) {
  return {
    name,
    payload: new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    importSettings: IMPORT_SETTINGS,
    rowCount: 1,
    columnCount: 2,
    operationLog: cleaningOperationLog([...OPERATIONS]),
  }
}

describe('atomic batch processed-dataset persistence', () => {
  it('saves all successful outputs as immutable project snapshots with recipe provenance', async () => {
    let id = 0
    const repository = createProjectRepository(new IDBFactory(), {
      now: () => new Date(TIMESTAMP),
      id: () => 'id-' + (++id),
    })
    const project = await repository.createProject({ name: 'Batch output project' })

    const result = await repository.addBatchProcessedDatasets({
      projectId: project.id,
      items: [
        item('first-cleaned.csv', 'id,name\n1,Ada\n'),
        item('second-cleaned.csv', 'id,name\n2,Bob\n'),
      ],
    })

    expect(result.datasets).toHaveLength(2)
    expect(result.versions).toHaveLength(2)
    expect(result.datasets.map(dataset => dataset.name)).toEqual(['first-cleaned.csv', 'second-cleaned.csv'])
    expect(result.datasets.every(dataset => dataset.sourceFileId === null)).toBe(true)
    expect(result.versions.every(version => version.storageKind === 'snapshot' && version.sourceFileId === null)).toBe(true)
    expect(result.versions[0]?.operationLog).toEqual(cleaningOperationLog([...OPERATIONS]))
    expect(await result.versions[0]?.payload?.text()).toBe('id,name\n1,Ada\n')

    const updatedProject = await repository.getProject(project.id)
    expect(updatedProject?.datasetIds).toEqual(result.datasets.map(dataset => dataset.id))
    expect(updatedProject?.sourceFileIds).toEqual([])
    expect(await repository.listDatasets(project.id)).toHaveLength(2)
    expect(await repository.listActivity(project.id)).toHaveLength(4)
  })

  it('rolls back every queued snapshot if any write in the batch transaction fails', async () => {
    const repository = createProjectRepository(new IDBFactory(), {
      now: () => new Date(TIMESTAMP),
      id: () => 'same-id',
    })
    const project = await repository.createProject({ name: 'Atomic rollback project' })

    let error: unknown
    try {
      await repository.addBatchProcessedDatasets({
        projectId: project.id,
        items: [
          item('first-cleaned.csv', 'id,name\n1,Ada\n'),
          item('second-cleaned.csv', 'id,name\n2,Bob\n'),
        ],
      })
    } catch (cause) {
      error = cause
    }

    expect(error).toBeInstanceOf(ProjectRepositoryError)
    expect(error).toMatchObject({ code: 'transaction-failed' })
    expect(await repository.listDatasets(project.id)).toEqual([])
    expect((await repository.getProject(project.id))?.datasetIds).toEqual([])
    expect(await repository.listActivity(project.id)).toHaveLength(1)
  })

  it('rejects empty and oversized batches before opening a transaction', async () => {
    const repository = createProjectRepository(new IDBFactory(), { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Batch input validation' })

    await expect(repository.addBatchProcessedDatasets({ projectId: project.id, items: [] }))
      .rejects.toMatchObject({ code: 'invalid-record' })
    await expect(repository.addBatchProcessedDatasets({
      projectId: project.id,
      items: Array.from({ length: 21 }, (_, index) => item('file-' + index + '.csv', 'id,name\n1,Ada\n')),
    })).rejects.toMatchObject({ code: 'invalid-record' })
    expect(await repository.listDatasets(project.id)).toEqual([])
  })
})
