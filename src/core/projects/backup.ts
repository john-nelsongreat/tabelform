import { z } from 'zod'

import {
  projectActivitySchema,
  projectDatasetSchema,
  projectDatasetVersionSchema,
  projectRecipeSchema,
  projectSchema,
  projectSourceFileSchema,
  type Project,
  type ProjectActivity,
  type ProjectDataset,
  type ProjectDatasetVersion,
  type ProjectRecipe,
  type ProjectSourceFile,
} from './model'
import { MAX_RECIPE_BYTES, MAX_RECIPES } from '../recipes/store'
import { sha256Blob } from './hash'
import { projectExcelWorkbookSchema, type ProjectExcelWorkbook } from './excel-workbook'

const MAGIC_TEXT = 'TABEFORM-PROJECT-BACKUP\n'
const MAGIC = new TextEncoder().encode(MAGIC_TEXT)
const HEADER_BYTES = MAGIC.length + 4
const MAX_MANIFEST_BYTES = 5 * 1024 * 1024
export const MAX_PROJECT_BACKUP_BYTES = 250 * 1024 * 1024
const MAX_PROJECTS_RESOURCES = 5000

const sourceMetadataSchema = z.object({
  id: z.string().min(1).max(128),
  projectId: z.string().min(1).max(128),
  fileName: z.string().trim().min(1).max(255),
  mediaType: z.string().max(128),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: z.string().datetime({ offset: true }),
  detectedFormat: z.enum(['csv', 'xlsx']).optional(),
  hashAlgorithm: z.literal('SHA-256'),
  contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
}).strict()

function redactBackupOperationParameters(value: unknown, depth = 0): unknown {
  if (depth > 20) {
    throw new Error('Operation provenance is nested too deeply to store safely.')
  }
  if (Array.isArray(value)) return value.map((item) => redactBackupOperationParameters(item, depth + 1))
  if (typeof value === 'object' && value !== null) {
    const output = Object.create(null) as Record<string, unknown>
    for (const [key, item] of Object.entries(value)) {
      output[key] = /password|secret|token|api[-_]?key|authorization|credential|private[-_]?key/i.test(key)
        ? '[REDACTED]'
        : redactBackupOperationParameters(item, depth + 1)
    }
    return output
  }
  return value
}

function normalizeBackupOperationLog(entries: Array<{
  type: string
  parametersJson: string
  softwareVersion: string
  schemaVersion: number
}>): Array<{
  type: string
  parametersJson: string
  softwareVersion: string
  schemaVersion: number
}> {
  return entries.map((entry) => {
    let parameters: unknown
    try {
      parameters = JSON.parse(entry.parametersJson) as unknown
    } catch {
      throw new Error('Operation provenance must contain valid JSON parameters.')
    }
    const safeJson = JSON.stringify(redactBackupOperationParameters(parameters))
    if (safeJson === undefined || safeJson.length > 65536) {
      throw new Error('Operation provenance parameters exceed the 64 KiB limit.')
    }
    return { ...entry, parametersJson: safeJson }
  })
}

const versionMetadataSchema = z.object({
  id: z.string().min(1).max(128),
  projectId: z.string().min(1).max(128),
  datasetId: z.string().min(1).max(128),
  version: z.number().int().positive(),
  parentVersionId: z.string().min(1).max(128).nullable(),
  sourceFileId: z.string().min(1).max(128).nullable(),
  engine: z.enum(['csv', 'excel']),
  storageKind: z.enum(['source-reference', 'snapshot']),
  contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  importSettings: z.object({
    delimiter: z.enum([',', ';', '\t', '|']),
    encoding: z.enum(['utf-8', 'windows-1252', 'iso-8859-1']),
    headerRecordIndex: z.number().int().min(1).max(20),
  }).strict().nullable(),
  rowCount: z.number().int().nonnegative().nullable(),
  columnCount: z.number().int().nonnegative().nullable(),
  operationLog: z.array(z.object({
    type: z.string().trim().min(1).max(80),
    parametersJson: z.string().max(65536),
    softwareVersion: z.string().trim().min(1).max(64),
    schemaVersion: z.number().int().positive(),
  }).strict()).max(100).transform(normalizeBackupOperationLog),
  restoredFromVersionId: z.string().min(1).max(128).nullable(),
  createdAt: z.string().datetime({ offset: true }),
  payloadEntryId: z.string().min(1).max(160).nullable(),
}).strict()

const payloadDescriptorSchema = z.object({
  entryId: z.string().min(1).max(160),
  kind: z.enum(['source', 'snapshot']),
  offset: z.number().int().nonnegative(),
  length: z.number().int().nonnegative(),
  contentType: z.string().max(128),
  contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
}).strict()

const manifestSchema = z.object({
  format: z.literal('TABEFORM_PROJECT_BACKUP'),
  schemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  createdAt: z.string().datetime({ offset: true }),
  project: projectSchema,
  datasets: z.array(projectDatasetSchema).max(MAX_PROJECTS_RESOURCES),
  activity: z.array(projectActivitySchema).max(MAX_PROJECTS_RESOURCES),
  sources: z.array(sourceMetadataSchema).max(MAX_PROJECTS_RESOURCES),
  versions: z.array(versionMetadataSchema).max(MAX_PROJECTS_RESOURCES),
  recipes: z.array(projectRecipeSchema).max(MAX_PROJECTS_RESOURCES).optional(),
  excelWorkbooks: z.array(projectExcelWorkbookSchema).max(MAX_PROJECTS_RESOURCES).optional(),
  payloads: z.array(payloadDescriptorSchema).max(MAX_PROJECTS_RESOURCES * 2),
}).strict().superRefine((manifest, context) => {
  if (manifest.schemaVersion === 2 && manifest.recipes === undefined) {
    context.addIssue({ code: 'custom', message: 'Version 2 project backups must include the recipes collection.' })
  }
  if (manifest.schemaVersion === 1 && manifest.recipes !== undefined) {
    context.addIssue({ code: 'custom', message: 'Version 1 project backups cannot contain project recipes.' })
  }
  if (manifest.schemaVersion === 3 && (manifest.recipes === undefined || manifest.excelWorkbooks === undefined)) {
    context.addIssue({ code: 'custom', message: 'Version 3 project backups must include recipes and Excel workbook relationships.' })
  }
  if (manifest.schemaVersion !== 3 && manifest.excelWorkbooks !== undefined) {
    context.addIssue({ code: 'custom', message: 'Only version 3 project backups can contain Excel workbook relationships.' })
  }
})

type Manifest = z.infer<typeof manifestSchema>

export interface ProjectBackupData {
  project: Project
  datasets: ProjectDataset[]
  activity: ProjectActivity[]
  sources: ProjectSourceFile[]
  versions: ProjectDatasetVersion[]
  recipes?: ProjectRecipe[]
  excelWorkbooks?: ProjectExcelWorkbook[]
}

function assertRelationships(manifest: Manifest): void {
  const projectId = manifest.project.id
  const datasetIds = new Set(manifest.datasets.map((item) => item.id))
  const sourceIds = new Set(manifest.sources.map((item) => item.id))
  const versionIds = new Set(manifest.versions.map((item) => item.id))
  const payloadIds = new Set(manifest.payloads.map((item) => item.entryId))
  const activityIds = new Set(manifest.activity.map((item) => item.id))
  const recipes = manifest.recipes ?? []
  const recipeIds = new Set(recipes.map((item) => item.id))
  const excelWorkbooks = manifest.excelWorkbooks ?? []
  const excelWorkbookIds = new Set(excelWorkbooks.map((item) => item.id))
  const excelSourceIds = new Set(excelWorkbooks.map((item) => item.sourceFileId))

  const projectDatasetIds = new Set(manifest.project.datasetIds)
  const projectSourceIds = new Set(manifest.project.sourceFileIds)
  if (
    datasetIds.size !== manifest.datasets.length
    || sourceIds.size !== manifest.sources.length
    || versionIds.size !== manifest.versions.length
    || payloadIds.size !== manifest.payloads.length
    || activityIds.size !== manifest.activity.length
    || recipeIds.size !== recipes.length
    || excelWorkbookIds.size !== excelWorkbooks.length
    || excelSourceIds.size !== excelWorkbooks.length
    || projectDatasetIds.size !== manifest.project.datasetIds.length
    || projectSourceIds.size !== manifest.project.sourceFileIds.length
  ) {
    throw new Error('The backup contains duplicate record identifiers.')
  }
  if (
    projectDatasetIds.size !== datasetIds.size
    || [...datasetIds].some((id) => !projectDatasetIds.has(id))
    || projectSourceIds.size !== sourceIds.size
    || [...sourceIds].some((id) => !projectSourceIds.has(id))
  ) {
    throw new Error('The backup project manifest references missing datasets or source files.')
  }
  const recipeNames = new Set(recipes.map((recipe) => recipe.recipe.name.toLowerCase()))
  if (
    recipes.length > MAX_RECIPES
    || recipeNames.size !== recipes.length
    || recipes.some((record) => new TextEncoder().encode(JSON.stringify(record.recipe)).byteLength > MAX_RECIPE_BYTES)
  ) {
    throw new Error('The backup contains too many project recipes, duplicate names or an oversized recipe.')
  }
  if (recipes.some((recipe) => recipe.projectId !== projectId)) {
    throw new Error('A project recipe in the backup references a different project.')
  }
  for (const workbook of excelWorkbooks) {
    if (
      workbook.projectId !== projectId
      || !sourceIds.has(workbook.sourceFileId)
      || workbook.worksheetDatasetLinks.some((link) => {
        const dataset = manifest.datasets.find((item) => item.id === link.datasetId)
        return dataset === undefined || dataset.projectId !== projectId || dataset.sourceFileId !== workbook.sourceFileId
      })
    ) {
      throw new Error('An Excel workbook in the backup has an invalid project, source or worksheet dataset relationship.')
    }
  }
  const datasetById = new Map(manifest.datasets.map((dataset) => [dataset.id, dataset]))
  const sourceById = new Map(manifest.sources.map((source) => [source.id, source]))
  const visitingDatasets = new Set<string>()
  const visitedDatasets = new Set<string>()
  const visitDataset = (datasetId: string): void => {
    if (visitingDatasets.has(datasetId)) {
      throw new Error('The backup contains cyclic dataset ancestry.')
    }
    if (visitedDatasets.has(datasetId)) return
    visitingDatasets.add(datasetId)
    const dataset = datasetById.get(datasetId)
    if (dataset?.parentDatasetId !== null && dataset?.parentDatasetId !== undefined) {
      if (!datasetById.has(dataset.parentDatasetId)) {
        throw new Error('A dataset in the backup references a missing parent dataset.')
      }
      visitDataset(dataset.parentDatasetId)
    }
    visitingDatasets.delete(datasetId)
    visitedDatasets.add(datasetId)
  }
  for (const dataset of manifest.datasets) visitDataset(dataset.id)

  const payloadById = new Map(manifest.payloads.map((payload) => [payload.entryId, payload]))
  for (const source of manifest.sources) {
    if (source.projectId !== projectId || payloadById.get(`source:${source.id}`)?.kind !== 'source') {
      throw new Error('A source file in the backup has an invalid project or payload reference.')
    }
  }
  const versionById = new Map(manifest.versions.map((version) => [version.id, version]))
  for (const workbook of excelWorkbooks) {
    const source = sourceById.get(workbook.sourceFileId)
    if (source?.detectedFormat !== 'xlsx' || source.fileName !== workbook.workbook.fileName) {
      throw new Error('An Excel workbook must reference an XLSX source file.')
    }
    for (const link of workbook.worksheetDatasetLinks) {
      const dataset = datasetById.get(link.datasetId)
      const currentVersion = dataset?.currentVersionId === undefined
        ? undefined
        : manifest.versions.find((version) => version.id === dataset.currentVersionId)
      if (
        dataset === undefined
        || dataset.sourceFileId !== workbook.sourceFileId
        || currentVersion?.datasetId !== dataset.id
        || currentVersion.engine !== 'excel'
        || currentVersion.sourceFileId !== workbook.sourceFileId
      ) {
        throw new Error('An Excel worksheet dataset must have a current Excel version referencing the workbook source.')
      }
    }
  }

  const highestVersionByDataset = new Map<string, number>()
  for (const version of manifest.versions) {
    highestVersionByDataset.set(
      version.datasetId,
      Math.max(highestVersionByDataset.get(version.datasetId) ?? 0, version.version),
    )
  }
  for (const dataset of manifest.datasets) {
    const currentVersion = dataset.currentVersionId === undefined
      ? undefined
      : versionById.get(dataset.currentVersionId)
    if (
      dataset.projectId !== projectId
      || (dataset.sourceFileId !== null && !sourceIds.has(dataset.sourceFileId))
      || (dataset.parentDatasetId !== null && !datasetIds.has(dataset.parentDatasetId))
      || (dataset.currentVersionId !== undefined && (
        currentVersion?.datasetId !== dataset.id
        || currentVersion.version !== dataset.version
        || highestVersionByDataset.get(dataset.id) !== dataset.version
      ))
    ) {
      throw new Error('A dataset in the backup has an invalid relationship.')
    }
  }
  const versionNumberKeys = new Set<string>()
  for (const version of manifest.versions) {
    const versionNumberKey = `${version.datasetId}:${version.version}`
    if (versionNumberKeys.has(versionNumberKey)) {
      throw new Error('The backup contains duplicate dataset version numbers.')
    }
    versionNumberKeys.add(versionNumberKey)
    const parentVersion = version.parentVersionId === null ? undefined : versionById.get(version.parentVersionId)
    const restoredFromVersion = version.restoredFromVersionId === null
      ? undefined
      : versionById.get(version.restoredFromVersionId)
    const owningDataset = datasetById.get(version.datasetId)
    const validLineageDataset = (relatedDatasetId: string | undefined): boolean => (
      relatedDatasetId === undefined
      || relatedDatasetId === version.datasetId
      || relatedDatasetId === owningDataset?.parentDatasetId
    )
    if (
      version.projectId !== projectId
      || !datasetIds.has(version.datasetId)
      || (version.sourceFileId !== null && !sourceIds.has(version.sourceFileId))
      || version.sourceFileId !== owningDataset?.sourceFileId
      || (version.parentVersionId !== null && (parentVersion === undefined || !validLineageDataset(parentVersion.datasetId)))
      || (version.restoredFromVersionId !== null && (restoredFromVersion === undefined || !validLineageDataset(restoredFromVersion.datasetId)))
    ) {
      throw new Error('A dataset version in the backup has an invalid lineage reference.')
    }
    if (version.storageKind === 'source-reference') {
      const source = version.sourceFileId === null ? undefined : sourceById.get(version.sourceFileId)
      if (version.sourceFileId === null || version.payloadEntryId !== null || source === undefined || source.contentHash !== version.contentHash) {
        throw new Error('A source-reference version has an invalid source or payload reference.')
      }
    } else if (
      version.payloadEntryId !== `version:${version.id}`
      || !payloadIds.has(version.payloadEntryId)
      || payloadById.get(version.payloadEntryId)?.contentHash !== version.contentHash
    ) {
      throw new Error('A snapshot version is missing its binary payload.')
    }
  }
  const visitingVersions = new Set<string>()
  const visitedVersions = new Set<string>()
  const visitVersion = (versionId: string): void => {
    if (visitingVersions.has(versionId)) {
      throw new Error('The backup contains cyclic dataset version lineage.')
    }
    if (visitedVersions.has(versionId)) return
    visitingVersions.add(versionId)
    const version = versionById.get(versionId)
    if (version?.parentVersionId !== null && version?.parentVersionId !== undefined) {
      visitVersion(version.parentVersionId)
    }
    if (version?.restoredFromVersionId !== null && version?.restoredFromVersionId !== undefined) {
      visitVersion(version.restoredFromVersionId)
    }
    visitingVersions.delete(versionId)
    visitedVersions.add(versionId)
  }
  for (const version of manifest.versions) visitVersion(version.id)

  const expectedPayloadIds = new Set([
    ...manifest.sources.map((source) => `source:${source.id}`),
    ...manifest.versions.filter((version) => version.storageKind === 'snapshot').map((version) => `version:${version.id}`),
  ])
  if (expectedPayloadIds.size !== payloadIds.size || [...payloadIds].some((id) => !expectedPayloadIds.has(id))) {
    throw new Error('The backup contains unreferenced binary payloads.')
  }
  if (manifest.activity.some((item) => (
    item.projectId !== projectId
    || (item.datasetId !== null && !datasetIds.has(item.datasetId))
  ))) {
    throw new Error('The backup activity contains an invalid project or dataset reference.')
  }
}

export async function createProjectBackup(input: ProjectBackupData): Promise<Blob> {
  const project = projectSchema.parse(input.project)
  if (
    input.datasets.length > MAX_PROJECTS_RESOURCES
    || input.activity.length > MAX_PROJECTS_RESOURCES
    || input.sources.length > MAX_PROJECTS_RESOURCES
    || input.versions.length > MAX_PROJECTS_RESOURCES
    || (input.recipes?.length ?? 0) > MAX_PROJECTS_RESOURCES
    || (input.excelWorkbooks?.length ?? 0) > MAX_PROJECTS_RESOURCES
  ) {
    throw new Error('The project contains too many records to export safely.')
  }
  const payloadBytes = input.sources.reduce((total, source) => total + source.bytes.size, 0)
    + input.versions.reduce((total, version) => total + (version.storageKind === 'snapshot' ? version.payload?.size ?? 0 : 0), 0)
  if (payloadBytes > MAX_PROJECT_BACKUP_BYTES - HEADER_BYTES) {
    throw new Error('This project backup exceeds the 250 MiB safety limit. Export or delete some large project files first.')
  }
  const datasets = input.datasets.map((item) => projectDatasetSchema.parse(item))
  const datasetIds = new Set(datasets.map((item) => item.id))
  const activity = input.activity.map((item) => {
    const parsed = projectActivitySchema.parse(item)
    // Historical events may outlive the dataset they refer to; keep the event and clear only the stale link.
    return parsed.datasetId !== null && !datasetIds.has(parsed.datasetId)
      ? { ...parsed, datasetId: null }
      : parsed
  })
  const sources: Array<z.infer<typeof sourceMetadataSchema>> = []
  const versions: Array<z.infer<typeof versionMetadataSchema>> = []
  const recipes = (input.recipes ?? []).map((item) => projectRecipeSchema.parse(item))
  const excelWorkbooks = (input.excelWorkbooks ?? []).map((item) => projectExcelWorkbookSchema.parse(item))
  const payloads: Array<z.infer<typeof payloadDescriptorSchema>> = []
  const blobs: Blob[] = []
  let offset = 0

  for (const sourceInput of input.sources) {
    const source = projectSourceFileSchema.parse(sourceInput)
    const contentHash = source.contentHash ?? await sha256Blob(source.bytes)
    if (await sha256Blob(source.bytes) !== contentHash) {
      throw new Error(`The original source file "${source.fileName}" failed its integrity check; backup was not created.`)
    }
    if (source.bytes.size !== source.sizeBytes) {
      throw new Error(`The original source file "${source.fileName}" has an inconsistent recorded size.`)
    }
    sources.push({
      id: source.id,
      projectId: source.projectId,
      fileName: source.fileName,
      mediaType: source.mediaType,
      sizeBytes: source.sizeBytes,
      createdAt: source.createdAt,
      ...(source.detectedFormat === undefined ? {} : { detectedFormat: source.detectedFormat }),
      hashAlgorithm: 'SHA-256',
      contentHash,
    })
    payloads.push({
      entryId: `source:${source.id}`,
      kind: 'source',
      offset,
      length: source.bytes.size,
      contentType: source.bytes.type || source.mediaType,
      contentHash,
    })
    blobs.push(source.bytes)
    offset += source.bytes.size
  }

  for (const versionInput of input.versions) {
    const version = projectDatasetVersionSchema.parse(versionInput)
    let payloadEntryId: string | null = null
    if (version.storageKind === 'snapshot') {
      if (version.payload === null) throw new Error('A snapshot version is missing its payload.')
      if (await sha256Blob(version.payload) !== version.contentHash) {
        throw new Error('A dataset snapshot failed its integrity check; backup was not created.')
      }
      payloadEntryId = `version:${version.id}`
      payloads.push({
        entryId: payloadEntryId,
        kind: 'snapshot',
        offset,
        length: version.payload.size,
        contentType: version.payload.type || 'application/octet-stream',
        contentHash: version.contentHash,
      })
      blobs.push(version.payload)
      offset += version.payload.size
    }
    versions.push({
      id: version.id,
      projectId: version.projectId,
      datasetId: version.datasetId,
      version: version.version,
      parentVersionId: version.parentVersionId,
      sourceFileId: version.sourceFileId,
      engine: version.engine,
      storageKind: version.storageKind,
      contentHash: version.contentHash,
      importSettings: version.importSettings,
      rowCount: version.rowCount,
      columnCount: version.columnCount,
      operationLog: version.operationLog,
      restoredFromVersionId: version.restoredFromVersionId,
      createdAt: version.createdAt,
      payloadEntryId,
    })
  }

  const manifest = manifestSchema.parse({
    format: 'TABEFORM_PROJECT_BACKUP',
    schemaVersion: 3,
    createdAt: new Date().toISOString(),
    project,
    datasets,
    activity,
    sources,
    versions,
    recipes,
    excelWorkbooks,
    payloads,
  })
  assertRelationships(manifest)
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest))
  if (manifestBytes.byteLength > MAX_MANIFEST_BYTES) {
    throw new Error('The project backup manifest is too large to export safely.')
  }
  const totalSize = HEADER_BYTES + manifestBytes.byteLength + offset
  if (totalSize > MAX_PROJECT_BACKUP_BYTES) {
    throw new Error('This project backup exceeds the 250 MiB safety limit. Export or delete some large project files first.')
  }
  const lengthBytes = new Uint8Array(4)
  new DataView(lengthBytes.buffer).setUint32(0, manifestBytes.byteLength, false)
  return new Blob([MAGIC, lengthBytes, manifestBytes, ...blobs], { type: 'application/vnd.tabelform.project-backup' })
}

export async function parseProjectBackup(file: Blob): Promise<ProjectBackupData> {
  if (!(file instanceof Blob) || file.size === 0) {
    throw new Error('The selected project backup is empty.')
  }
  if (file.size > MAX_PROJECT_BACKUP_BYTES) {
    throw new Error('The selected backup exceeds the 250 MiB safety limit.')
  }
  if (file.size < HEADER_BYTES) {
    throw new Error('This file is not a Tabelform project backup.')
  }
  const magic = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer())
  if (magic.length !== MAGIC.length || magic.some((byte, index) => byte !== MAGIC[index])) {
    throw new Error('This file is not a Tabelform project backup.')
  }
  const lengthBytes = new Uint8Array(await file.slice(MAGIC.length, HEADER_BYTES).arrayBuffer())
  const manifestLength = new DataView(lengthBytes.buffer).getUint32(0, false)
  if (manifestLength === 0 || manifestLength > MAX_MANIFEST_BYTES || HEADER_BYTES + manifestLength > file.size) {
    throw new Error('The backup manifest has an invalid length.')
  }
  let raw: unknown
  try {
    raw = JSON.parse(await file.slice(HEADER_BYTES, HEADER_BYTES + manifestLength).text())
  } catch {
    throw new Error('The backup manifest is not valid JSON.')
  }
  const manifest = manifestSchema.parse(raw)
  assertRelationships(manifest)
  const dataStart = HEADER_BYTES + manifestLength
  const dataLength = file.size - dataStart
  const sorted = [...manifest.payloads].sort((left, right) => left.offset - right.offset)
  let cursor = 0
  const payloadBlobs = new Map<string, Blob>()
  for (const descriptor of sorted) {
    if (descriptor.offset !== cursor || descriptor.offset + descriptor.length > dataLength) {
      throw new Error('The backup contains overlapping, missing or out-of-range binary payloads.')
    }
    const blob = file.slice(dataStart + descriptor.offset, dataStart + descriptor.offset + descriptor.length, descriptor.contentType)
    if (await sha256Blob(blob) !== descriptor.contentHash) {
      throw new Error('A backup payload failed its SHA-256 integrity check.')
    }
    payloadBlobs.set(descriptor.entryId, blob)
    cursor += descriptor.length
  }
  if (cursor !== dataLength) throw new Error('The backup contains unreferenced binary data.')

  const sources: ProjectSourceFile[] = manifest.sources.map((source) => {
    const bytes = payloadBlobs.get(`source:${source.id}`)
    const descriptor = manifest.payloads.find((item) => item.entryId === `source:${source.id}`)
    if (bytes === undefined || bytes.size !== source.sizeBytes || descriptor?.contentHash !== source.contentHash) {
      throw new Error('A source-file payload is missing or has an inconsistent size.')
    }
    return projectSourceFileSchema.parse({ ...source, bytes })
  })
  const versions: ProjectDatasetVersion[] = manifest.versions.map((version) => {
    const payload = version.payloadEntryId === null ? null : payloadBlobs.get(version.payloadEntryId) ?? null
    const descriptor = version.payloadEntryId === null ? undefined : manifest.payloads.find((item) => item.entryId === version.payloadEntryId)
    if (version.storageKind === 'snapshot' && (payload === null || descriptor?.contentHash !== version.contentHash)) {
      throw new Error('A dataset snapshot payload is missing.')
    }
    return projectDatasetVersionSchema.parse({
      id: version.id,
      projectId: version.projectId,
      datasetId: version.datasetId,
      version: version.version,
      parentVersionId: version.parentVersionId,
      sourceFileId: version.sourceFileId,
      engine: version.engine,
      storageKind: version.storageKind,
      contentHash: version.contentHash,
      importSettings: version.importSettings,
      rowCount: version.rowCount,
      columnCount: version.columnCount,
      operationLog: version.operationLog,
      restoredFromVersionId: version.restoredFromVersionId,
      createdAt: version.createdAt,
      payload,
    })
  })
  return {
    project: manifest.project,
    datasets: manifest.datasets,
    activity: manifest.activity,
    sources,
    versions,
    recipes: manifest.recipes ?? [],
    excelWorkbooks: manifest.excelWorkbooks ?? [],
  }
}
