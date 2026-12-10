import { describe, expect, it } from 'vitest'

import {
  createProjectRecord,
  projectActivitySchema,
  projectDatasetSchema,
  projectSchema,
  projectNameSchema,
  validateProject,
} from '../../../src/core/projects/model'

describe('project domain model', () => {
  it('creates a migration-ready project record without embedding datasets', () => {
    const project = createProjectRecord(
      { name: '  Sales review  ', description: 'Quarterly review' },
      { id: () => 'project-1', now: () => new Date('2026-12-10T12:00:00.000Z') },
    )

    expect(project).toEqual({
      schemaVersion: 1,
      id: 'project-1',
      name: 'Sales review',
      description: 'Quarterly review',
      createdAt: '2026-12-10T12:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z',
      archivedAt: null,
      datasetIds: [],
      sourceFileIds: [],
    })
    expect(project).not.toHaveProperty('rows')
    expect(projectSchema.safeParse(project).success).toBe(true)
  })

  it('accepts source filenames at the documented 255-character limit as dataset names', () => {
    const timestamp = '2026-12-10T12:00:00.000Z'
    const base = {
      id: 'dataset-1',
      projectId: 'project-1',
      name: 'x'.repeat(255),
      sourceFileId: null,
      parentDatasetId: null,
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    expect(projectDatasetSchema.safeParse(base).success).toBe(true)
    expect(projectDatasetSchema.safeParse({ ...base, name: 'x'.repeat(256) }).success).toBe(false)
  })

  it('defaults activity sequence for records written before ordered activity was added', () => {
    const activity = projectActivitySchema.parse({
      id: 'activity-1',
      projectId: 'project-1',
      kind: 'project-created',
      summary: 'Project created',
      createdAt: '2026-12-10T12:00:00.000Z',
      datasetId: null,
    })
    expect(activity.sequence).toBe(0)
  })

  it('rejects empty and overlong project names', () => {
    expect(projectNameSchema.safeParse('   ').success).toBe(false)
    expect(projectNameSchema.safeParse('x'.repeat(81)).success).toBe(false)
  })

  it('rejects malformed stored records and unsupported schema versions', () => {
    expect(validateProject({ id: 'broken', name: 'No version' })).toBeNull()
    expect(validateProject({
      schemaVersion: 99,
      id: 'future',
      name: 'Future',
      description: '',
      createdAt: '2026-12-10T12:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z',
      archivedAt: null,
      datasetIds: [],
      sourceFileIds: [],
    })).toBeNull()
  })

  it('rejects unknown fields so dataset contents cannot be embedded in project metadata', () => {
    const result = projectSchema.safeParse({
      schemaVersion: 1,
      id: 'project-1',
      name: 'Project',
      description: '',
      createdAt: '2026-12-10T12:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z',
      archivedAt: null,
      datasetIds: [],
      sourceFileIds: [],
      rows: [['must not be stored here']],
    })
    expect(result.success).toBe(false)
  })
})
