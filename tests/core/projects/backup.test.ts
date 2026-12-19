import { describe, expect, it } from 'vitest'

import { createProjectBackup, MAX_PROJECT_BACKUP_BYTES, parseProjectBackup } from '../../../src/core/projects/backup'
import { sha256Blob } from '../../../src/core/projects/hash'
import type { ProjectBackupData } from '../../../src/core/projects/backup'

async function fixture(): Promise<ProjectBackupData> {
  const now = '2026-12-10T12:00:00.000Z'
  const bytes = new Blob(['name,age\\nAda,36\\n'], { type: 'text/csv' })
  const contentHash = await sha256Blob(bytes)
  const project = {
    schemaVersion: 1 as const,
    id: 'project-1',
    name: 'Customer analysis',
    description: 'Backup fixture',
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    datasetIds: ['dataset-1'],
    sourceFileIds: ['source-1'],
  }
  const source = {
    id: 'source-1',
    projectId: project.id,
    fileName: 'customers.csv',
    mediaType: 'text/csv',
    sizeBytes: bytes.size,
    createdAt: now,
    detectedFormat: 'csv' as const,
    hashAlgorithm: 'SHA-256' as const,
    contentHash,
    bytes,
  }
  const dataset = {
    id: 'dataset-1',
    projectId: project.id,
    name: 'customers.csv',
    sourceFileId: source.id,
    parentDatasetId: null,
    version: 2,
    currentVersionId: 'version-2',
    createdAt: now,
    updatedAt: now,
  }
  const version = {
    id: 'version-1',
    projectId: project.id,
    datasetId: dataset.id,
    version: 1,
    parentVersionId: null,
    sourceFileId: source.id,
    engine: 'csv' as const,
    storageKind: 'source-reference' as const,
    contentHash,
    payload: null,
    importSettings: { delimiter: ',' as const, encoding: 'utf-8' as const, headerRecordIndex: 1 },
    rowCount: 1,
    columnCount: 2,
    operationLog: [],
    restoredFromVersionId: null,
    createdAt: now,
  }
  const snapshot = new Blob(['derived snapshot'], { type: 'application/json' })
  const snapshotHash = await sha256Blob(snapshot)
  const snapshotVersion = {
    ...version,
    id: 'version-2',
    version: 2,
    parentVersionId: version.id,
    storageKind: 'snapshot' as const,
    contentHash: snapshotHash,
    payload: snapshot,
    operationLog: [{
      type: 'trim-whitespace',
      parametersJson: JSON.stringify({ column: 'name' }),
      softwareVersion: '0.0.0',
      schemaVersion: 1,
    }],
    restoredFromVersionId: null,
  }
  const recipe = {
    schemaVersion: 1 as const,
    id: 'recipe-0001',
    name: 'Trim names',
    importSettings: { delimiter: ',' as const, encoding: 'utf-8' as const, headerRecordIndex: 1 },
    operations: [{ type: 'trim' as const, scope: { kind: 'all' as const } }],
    sourceColumns: [{ name: 'name', occurrence: 1 }],
    createdAt: now,
    updatedAt: now,
  }
  return {
    project,
    recipes: [{ id: recipe.id, projectId: project.id, recipe }],
    datasets: [dataset],
    activity: [{
      id: 'activity-1',
      projectId: project.id,
      kind: 'project-created',
      summary: 'Project created',
      createdAt: now,
      sequence: 0,
      datasetId: null,
    }],
    sources: [source],
    versions: [version, snapshotVersion],
  }
}

describe('project backup archive', () => {
  it('rejects oversized payload totals before reading or hashing their Blobs', async () => {
    const input = await fixture()
    const oversized = new Blob([])
    Object.defineProperty(oversized, 'size', { value: MAX_PROJECT_BACKUP_BYTES })
    const source = { ...input.sources[0]!, bytes: oversized, sizeBytes: MAX_PROJECT_BACKUP_BYTES }

    await expect(createProjectBackup({
      ...input,
      sources: [source],
    })).rejects.toThrow('250 MiB safety limit')
  })

  it('round-trips project metadata, original bytes, version lineage and snapshot payloads', async () => {
    const input = await fixture()
    const backup = await createProjectBackup(input)
    const restored = await parseProjectBackup(backup)

    expect(restored.project).toEqual(input.project)
    expect(restored.datasets).toEqual(input.datasets)
    expect(restored.sources[0]?.contentHash).toBe(input.sources[0]?.contentHash)
    expect(await restored.sources[0]?.bytes.text()).toBe(await input.sources[0]?.bytes.text())
    expect(restored.recipes).toEqual(input.recipes)
    expect(restored.versions).toHaveLength(2)
    expect(restored.versions[0]?.storageKind).toBe('source-reference')
    expect(await restored.versions[1]?.payload?.text()).toBe('derived snapshot')
    expect(restored.versions[1]?.operationLog).toEqual([{
      type: 'trim-whitespace',
      parametersJson: JSON.stringify({ column: 'name' }),
      softwareVersion: '0.0.0',
      schemaVersion: 1,
    }])
  })

  it('round-trips selected Excel worksheet relationships without duplicating source payloads', async () => {
    const input = await fixture()
    const source = { ...input.sources[0]!, detectedFormat: 'xlsx' as const, fileName: 'sales.xlsx' }
    const dataset = { ...input.datasets[0]!, name: 'sales.xlsx — Sales', version: 1, currentVersionId: 'version-1' }
    const versions = [{ ...input.versions[0]!, engine: 'excel' as const, importSettings: null }]
    const workbookId = 'workbook-backup-1'
    const workbook = {
      schemaVersion: 1 as const,
      id: workbookId,
      projectId: input.project.id,
      sourceFileId: source.id,
      workbook: {
        schemaVersion: 1 as const,
        id: workbookId,
        sourceFileId: source.id,
        fileName: source.fileName,
        format: 'xlsx' as const,
        dateSystem: null,
        calculationMode: null,
        sheetIds: ['sheet-1'],
        definedNames: [],
        packageParts: [],
        fidelity: [],
      },
      worksheets: [{
        id: 'sheet-1',
        workbookId,
        name: 'Sales',
        index: 0,
        visibility: 'visible' as const,
        partPath: 'xl/worksheets/sheet1.xml',
        dimension: null,
        mergedRanges: [],
        tableNames: [],
        drawingPartPaths: [],
        rowCount: 2,
        columnCount: 2,
      }],
      selectedWorksheetIds: ['sheet-1'],
      worksheetHeaderRows: [{ worksheetId: 'sheet-1', headerRowIndex: 2 }],
      worksheetDatasetLinks: [{ worksheetId: 'sheet-1', datasetId: dataset.id }],
      createdAt: '2026-12-10T12:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z',
    }
    const backup = await createProjectBackup({
      ...input,
      sources: [source],
      datasets: [dataset],
      versions,
      excelWorkbooks: [workbook],
    })
    const restored = await parseProjectBackup(backup)

    expect(restored.excelWorkbooks).toHaveLength(1)
    expect(restored.excelWorkbooks?.[0]?.selectedWorksheetIds).toEqual(['sheet-1'])
    expect(restored.excelWorkbooks?.[0]?.worksheetHeaderRows).toEqual([
      { worksheetId: 'sheet-1', headerRowIndex: 2 },
    ])
    expect(restored.excelWorkbooks?.[0]?.worksheetDatasetLinks).toEqual([
      { worksheetId: 'sheet-1', datasetId: dataset.id },
    ])
    expect(restored.sources).toHaveLength(1)
    expect(restored.versions).toHaveLength(1)
    expect(restored.versions[0]?.storageKind).toBe('source-reference')
  })

  it('rejects files without the Tabelform backup signature', async () => {
    await expect(parseProjectBackup(new Blob(['not a backup']))).rejects.toThrow('not a Tabelform project backup')
  })

  it('rejects corrupted binary payloads by SHA-256', async () => {
    const backup = await createProjectBackup(await fixture())
    const corrupted = new Blob([backup.slice(0, backup.size - 1), new Uint8Array([0])], {
      type: backup.type,
    })
    await expect(parseProjectBackup(corrupted)).rejects.toThrow('SHA-256 integrity check')
  })

  it('rejects cross-project and missing lineage references before restoration', async () => {
    const input = await fixture()
    const invalid = {
      ...input,
      datasets: input.datasets.map((dataset) => ({ ...dataset, projectId: 'another-project' })),
    }
    await expect(createProjectBackup(invalid)).rejects.toThrow()
  })

  it('preserves a valid branch version reference to its parent dataset', async () => {
    const input = await fixture()
    const parentVersion = input.versions[0]
    if (parentVersion === undefined) throw new Error('Expected a source version')
    const branchDataset = {
      ...input.datasets[0]!,
      id: 'dataset-branch',
      name: 'customers branch',
      parentDatasetId: parentVersion.datasetId,
      version: 1,
      currentVersionId: 'branch-version-1',
    }
    const branchVersion = {
      ...parentVersion,
      id: 'branch-version-1',
      datasetId: branchDataset.id,
      version: 1,
      parentVersionId: parentVersion.id,
      restoredFromVersionId: null,
    }
    const backup = await createProjectBackup({
      ...input,
      project: { ...input.project, datasetIds: [...input.project.datasetIds, branchDataset.id] },
      datasets: [...input.datasets, branchDataset],
      versions: [...input.versions, branchVersion],
    })
    const restored = await parseProjectBackup(backup)
    expect(restored.datasets.find((item) => item.id === branchDataset.id)?.parentDatasetId).toBe(parentVersion.datasetId)
    expect(restored.versions.find((item) => item.id === branchVersion.id)?.parentVersionId).toBe(parentVersion.id)
    expect(restored.versions.find((item) => item.id === branchVersion.id)?.restoredFromVersionId).toBeNull()
  })

  it('rejects cyclic dataset ancestry before creating a backup', async () => {
    const input = await fixture()
    const invalid = {
      ...input,
      datasets: input.datasets.map((dataset) => ({ ...dataset, parentDatasetId: dataset.id })),
    }
    await expect(createProjectBackup(invalid)).rejects.toThrow('cyclic dataset ancestry')
  })

  it('rejects cyclic version lineage before creating a backup', async () => {
    const input = await fixture()
    const invalid = {
      ...input,
      versions: input.versions.map((version) => ({ ...version, parentVersionId: version.id })),
    }
    await expect(createProjectBackup(invalid)).rejects.toThrow('cyclic dataset version lineage')
  })

  it('rejects cross-dataset version lineage unless it follows the dataset parent', async () => {
    const input = await fixture()
    const parentVersion = input.versions[0]
    if (parentVersion === undefined) throw new Error('Expected a source version')
    const unrelatedDataset = {
      ...input.datasets[0]!,
      id: 'unrelated-dataset',
      name: 'unrelated dataset',
      parentDatasetId: null,
      version: 1,
      currentVersionId: 'unrelated-version',
    }
    const unrelatedVersion = {
      ...parentVersion,
      id: 'unrelated-version',
      datasetId: unrelatedDataset.id,
      version: 1,
      parentVersionId: parentVersion.id,
      restoredFromVersionId: null,
    }
    await expect(createProjectBackup({
      ...input,
      project: { ...input.project, datasetIds: [...input.project.datasetIds, unrelatedDataset.id] },
      datasets: [...input.datasets, unrelatedDataset],
      versions: [...input.versions, unrelatedVersion],
    })).rejects.toThrow('invalid lineage reference')
  })
  it('rejects duplicated project dataset indexes that omit a real dataset', async () => {
    const input = await fixture()
    const secondDataset = {
      ...input.datasets[0]!,
      id: 'dataset-2',
      name: 'other.csv',
      sourceFileId: null,
      currentVersionId: undefined,
    }
    await expect(createProjectBackup({
      ...input,
      project: { ...input.project, datasetIds: ['dataset-1', 'dataset-1'] },
      datasets: [...input.datasets, secondDataset],
    })).rejects.toThrow('duplicate record identifiers')
  })

  it('rejects duplicated project source indexes that omit a real source', async () => {
    const input = await fixture()
    const secondSource = { ...input.sources[0]!, id: 'source-2' }
    await expect(createProjectBackup({
      ...input,
      project: { ...input.project, sourceFileIds: ['source-1', 'source-1'] },
      sources: [...input.sources, secondSource],
    })).rejects.toThrow('duplicate record identifiers')
  })

  it('keeps historical activity when its dataset has been removed', async () => {
    const input = await fixture()
    const backup = await createProjectBackup({
      ...input,
      activity: input.activity.map((item) => ({ ...item, datasetId: 'removed-dataset' })),
    })
    const restored = await parseProjectBackup(backup)
    expect(restored.activity[0]?.datasetId).toBeNull()
  })

  it('rejects backup manifests with activity references outside the project', async () => {
    const backup = await createProjectBackup(await fixture())
    const magic = new TextEncoder().encode('TABEFORM-PROJECT-BACKUP\n')
    const headerBytes = magic.length + 4
    const lengthBytes = new Uint8Array(await backup.slice(magic.length, headerBytes).arrayBuffer())
    const manifestLength = new DataView(lengthBytes.buffer).getUint32(0, false)
    const manifest = JSON.parse(await backup.slice(headerBytes, headerBytes + manifestLength).text()) as {
      activity: Array<{ datasetId: string | null }>
    }
    manifest.activity[0]!.datasetId = 'foreign-dataset'
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest))
    const nextLength = new Uint8Array(4)
    new DataView(nextLength.buffer).setUint32(0, manifestBytes.byteLength, false)
    const payloads = backup.slice(headerBytes + manifestLength)
    const malformed = new Blob([magic, nextLength, manifestBytes, payloads], { type: backup.type })
    await expect(parseProjectBackup(malformed)).rejects.toThrow('invalid project or dataset reference')
  })

  it('rejects cycles that pass through restored-from version references', async () => {
    const input = await fixture()
    const [sourceVersion, snapshotVersion] = input.versions
    if (sourceVersion === undefined || snapshotVersion === undefined) {
      throw new Error('Expected source and snapshot versions')
    }
    await expect(createProjectBackup({
      ...input,
      versions: [
        { ...sourceVersion, restoredFromVersionId: snapshotVersion.id },
        snapshotVersion,
      ],
    })).rejects.toThrow('cyclic dataset version lineage')
  })

  it('rejects version source references that differ from the dataset source', async () => {
    const input = await fixture()
    const secondSource = { ...input.sources[0]!, id: 'source-2', fileName: 'duplicate.csv' }
    const firstVersion = { ...input.versions[0]!, sourceFileId: secondSource.id }
    await expect(createProjectBackup({
      ...input,
      project: { ...input.project, sourceFileIds: [...input.project.sourceFileIds, secondSource.id] },
      sources: [...input.sources, secondSource],
      versions: [firstVersion, input.versions[1]!],
    })).rejects.toThrow('invalid lineage reference')
  })

  it('rejects duplicate version numbers within one dataset', async () => {
    const input = await fixture()
    const [sourceVersion, snapshotVersion] = input.versions
    if (sourceVersion === undefined || snapshotVersion === undefined) {
      throw new Error('Expected source and snapshot versions')
    }
    await expect(createProjectBackup({
      ...input,
      datasets: input.datasets.map((dataset) => ({ ...dataset, version: 1, currentVersionId: sourceVersion.id })),
      versions: [sourceVersion, { ...snapshotVersion, version: sourceVersion.version }],
    })).rejects.toThrow('duplicate dataset version numbers')
  })

  it('requires the dataset current-version pointer and number to agree', async () => {
    const input = await fixture()
    await expect(createProjectBackup({
      ...input,
      datasets: input.datasets.map((dataset) => ({ ...dataset, version: dataset.version + 1 })),
    })).rejects.toThrow('invalid relationship')
  })

  it('rejects a current version pointer when a newer version exists', async () => {
    const input = await fixture()
    await expect(createProjectBackup({
      ...input,
      datasets: input.datasets.map((dataset) => ({ ...dataset, version: 1, currentVersionId: 'version-1' })),
    })).rejects.toThrow('invalid relationship')
  })

  it('redacts secret-bearing operation parameters on export and untrusted import', async () => {
    const input = await fixture()
    const [sourceVersion, snapshotVersion] = input.versions
    if (sourceVersion === undefined || snapshotVersion === undefined) {
      throw new Error('Expected source and snapshot versions')
    }
    const unsafeVersion = {
      ...snapshotVersion,
      operationLog: [{
        type: 'test-transform',
        parametersJson: JSON.stringify({
          column: 'name',
          apiToken: 'must-not-be-exported',
          nested: { password: 'also-secret' },
        }),
        softwareVersion: 'test-fixture',
        schemaVersion: 1,
      }],
    }
    const safeExport = await createProjectBackup({
      ...input,
      versions: [sourceVersion, unsafeVersion],
    })
    expect(await safeExport.text()).not.toContain('must-not-be-exported')
    const safeRoundTrip = await parseProjectBackup(safeExport)
    expect(JSON.parse(safeRoundTrip.versions[1]!.operationLog[0]!.parametersJson)).toEqual({
      column: 'name',
      apiToken: '[REDACTED]',
      nested: { password: '[REDACTED]' },
    })

    const ordinaryBackup = await createProjectBackup(input)
    const magic = new TextEncoder().encode('TABEFORM-PROJECT-BACKUP\n')
    const headerBytes = magic.length + 4
    const lengthBytes = new Uint8Array(await ordinaryBackup.slice(magic.length, headerBytes).arrayBuffer())
    const manifestLength = new DataView(lengthBytes.buffer).getUint32(0, false)
    const manifest = JSON.parse(await ordinaryBackup.slice(headerBytes, headerBytes + manifestLength).text()) as {
      versions: Array<{ id: string; operationLog: Array<{ type: string; parametersJson: string; softwareVersion: string; schemaVersion: number }> }>
    }
    manifest.versions.find((version) => version.id === snapshotVersion.id)!.operationLog = [{
      type: 'imported-transform',
      parametersJson: JSON.stringify({ accessToken: 'untrusted-secret', column: 'name' }),
      softwareVersion: 'untrusted-fixture',
      schemaVersion: 1,
    }]
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest))
    const nextLength = new Uint8Array(4)
    new DataView(nextLength.buffer).setUint32(0, manifestBytes.byteLength, false)
    const payloads = ordinaryBackup.slice(headerBytes + manifestLength)
    const untrustedBackup = new Blob([magic, nextLength, manifestBytes, payloads], { type: ordinaryBackup.type })
    const imported = await parseProjectBackup(untrustedBackup)
    expect(JSON.parse(imported.versions[1]!.operationLog[0]!.parametersJson)).toEqual({
      accessToken: '[REDACTED]',
      column: 'name',
    })
  })

  it('rejects duplicate activity identifiers before restore', async () => {
    const input = await fixture()
    const first = input.activity[0]!
    await expect(createProjectBackup({
      ...input,
      activity: [...input.activity, { ...first, sequence: first.sequence + 1 }],
    })).rejects.toThrow('duplicate record identifiers')
  })

  it('reads pre-recipe project backups without inventing or losing other records', async () => {
    const input = await fixture()
    const backup = await createProjectBackup(input)
    const magic = new TextEncoder().encode('TABEFORM-PROJECT-BACKUP\n')
    const headerBytes = magic.length + 4
    const lengthBytes = new Uint8Array(await backup.slice(magic.length, headerBytes).arrayBuffer())
    const manifestLength = new DataView(lengthBytes.buffer).getUint32(0, false)
    const manifest = JSON.parse(await backup.slice(headerBytes, headerBytes + manifestLength).text()) as Record<string, unknown>
    expect(manifest.schemaVersion).toBe(3)
    delete manifest.recipes
    delete manifest.excelWorkbooks
    manifest.schemaVersion = 1
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest))
    const nextLength = new Uint8Array(4)
    new DataView(nextLength.buffer).setUint32(0, manifestBytes.byteLength, false)
    const legacyBackup = new Blob([
      magic,
      nextLength,
      manifestBytes,
      backup.slice(headerBytes + manifestLength),
    ], { type: backup.type })

    const restored = await parseProjectBackup(legacyBackup)
    expect(restored.recipes).toEqual([])
    expect(restored.project).toEqual(input.project)
    expect(restored.versions).toHaveLength(2)
  })

  it('reads schema-v2 backups with recipes but without Excel workbook records', async () => {
    const backup = await createProjectBackup(await fixture())
    const magic = new TextEncoder().encode('TABEFORM-PROJECT-BACKUP\n')
    const headerBytes = magic.length + 4
    const lengthBytes = new Uint8Array(await backup.slice(magic.length, headerBytes).arrayBuffer())
    const manifestLength = new DataView(lengthBytes.buffer).getUint32(0, false)
    const manifest = JSON.parse(await backup.slice(headerBytes, headerBytes + manifestLength).text()) as Record<string, unknown>
    delete manifest.excelWorkbooks
    manifest.schemaVersion = 2
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest))
    const nextLength = new Uint8Array(4)
    new DataView(nextLength.buffer).setUint32(0, manifestBytes.byteLength, false)
    const legacyBackup = new Blob([
      magic,
      nextLength,
      manifestBytes,
      backup.slice(headerBytes + manifestLength),
    ], { type: backup.type })

    const restored = await parseProjectBackup(legacyBackup)
    expect(restored.recipes).toHaveLength(1)
    expect(restored.excelWorkbooks).toEqual([])
  })

  it('rejects project recipes that claim another project in a backup', async () => {
    const input = await fixture()
    const recipes = input.recipes ?? []
    await expect(createProjectBackup({
      ...input,
      recipes: recipes.map((record) => ({ ...record, projectId: 'another-project' })),
    })).rejects.toThrow('different project')
  })


})
