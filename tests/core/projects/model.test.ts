import { describe, expect, it } from 'vitest'

import {
  createProjectRecord,
  projectActivitySchema,
  projectDatasetSchema,
  projectSchema,
  projectSourceFileSchema,
  projectDatasetVersionSchema,
  projectRecipeSchema,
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

  it('validates project-scoped recipe envelopes without changing the recipe schema', () => {
    const recipe = {
      schemaVersion: 1 as const,
      id: 'recipe-0001',
      name: 'Trim names',
      importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
      operations: [{ type: 'trim' as const, scope: { kind: 'all' as const } }],
      sourceColumns: [],
      createdAt: '2026-12-10T12:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z',
    }
    expect(projectRecipeSchema.safeParse({ id: recipe.id, projectId: 'project-1', recipe }).success).toBe(true)
    expect(projectRecipeSchema.safeParse({ id: 'different-id', projectId: 'project-1', recipe }).success).toBe(false)
    expect(projectRecipeSchema.safeParse({ id: recipe.id, projectId: 'project-2', recipe, fileName: 'private.csv' }).success).toBe(false)
  })

  it('generates unique project identifiers by default', () => {
    const ids = new Set(
      Array.from({ length: 100 }, () => createProjectRecord({ name: 'Unique project' }).id),
    )
    expect(ids.size).toBe(100)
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


describe('immutable source-file metadata', () => {
  const base = {
    id: 'source-1',
    projectId: 'project-1',
    fileName: 'customers.csv',
    mediaType: 'text/csv',
    sizeBytes: 4,
    createdAt: '2026-12-10T12:00:00.000Z',
    bytes: new Blob(['name']),
  }

  it('accepts verified SHA-256 metadata for new source files', () => {
    expect(projectSourceFileSchema.safeParse({
      ...base,
      detectedFormat: 'csv',
      hashAlgorithm: 'SHA-256',
      contentHash: `sha256:${'a'.repeat(64)}`,
    }).success).toBe(true)
  })

  it('continues to read legacy source records without integrity metadata', () => {
    expect(projectSourceFileSchema.safeParse(base).success).toBe(true)
  })

  it('rejects malformed hashes and unsupported formats', () => {
    expect(projectSourceFileSchema.safeParse({ ...base, contentHash: 'sha256:not-a-digest' }).success).toBe(false)
    expect(projectSourceFileSchema.safeParse({ ...base, detectedFormat: 'xls' }).success).toBe(false)
  })
})


describe('dataset version model', () => {
  const sourceVersion = {
    id: 'version-1',
    projectId: 'project-1',
    datasetId: 'dataset-1',
    version: 1,
    parentVersionId: null,
    sourceFileId: 'source-1',
    engine: 'csv' as const,
    storageKind: 'source-reference' as const,
    contentHash: `sha256:${'b'.repeat(64)}`,
    payload: null,
    importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    rowCount: 12,
    columnCount: 3,
    operationLog: [],
    restoredFromVersionId: null,
    createdAt: '2026-12-10T12:00:00.000Z',
  }

  it('validates an immutable imported-source version with effective import settings', () => {
    expect(projectDatasetVersionSchema.safeParse(sourceVersion).success).toBe(true)
  })

  it('rejects source-reference versions without a source or with a payload', () => {
    expect(projectDatasetVersionSchema.safeParse({ ...sourceVersion, sourceFileId: null }).success).toBe(false)
    expect(projectDatasetVersionSchema.safeParse({ ...sourceVersion, payload: new Blob(['unexpected']) }).success).toBe(false)
  })

  it('accepts a snapshot version with a payload and parent lineage', () => {
    expect(projectDatasetVersionSchema.safeParse({
      ...sourceVersion,
      id: 'version-2',
      version: 2,
      parentVersionId: 'version-1',
      storageKind: 'snapshot',
      payload: new Blob(['snapshot']),
    }).success).toBe(true)
  })
})
