import { z } from 'zod'

import { recipeSchema } from '../schemas/recipe'

export const PROJECT_SCHEMA_VERSION = 1 as const
export const PROJECT_NAME_MAX_LENGTH = 80
export const PROJECT_DESCRIPTION_MAX_LENGTH = 500

const idSchema = z.string().min(1).max(128)
const isoDateSchema = z.string().datetime({ offset: true })

export const projectNameSchema = z.string().trim().min(1).max(PROJECT_NAME_MAX_LENGTH)
export const projectDescriptionSchema = z.string().max(PROJECT_DESCRIPTION_MAX_LENGTH)

export const projectSchema = z.object({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  id: idSchema,
  name: projectNameSchema,
  description: projectDescriptionSchema,
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
  archivedAt: isoDateSchema.nullable(),
  datasetIds: z.array(idSchema),
  sourceFileIds: z.array(idSchema),
}).strict()

export const projectDatasetSchema = z.object({
  id: idSchema,
  projectId: idSchema,
  name: z.string().trim().min(1).max(255),
  sourceFileId: idSchema.nullable(),
  parentDatasetId: idSchema.nullable(),
  version: z.number().int().positive(),
  currentVersionId: idSchema.optional(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
}).strict()

export const projectImportSettingsSchema = z.object({
  delimiter: z.enum([',', ';', '\t', '|']),
  encoding: z.enum(['utf-8', 'windows-1252', 'iso-8859-1']),
  headerRecordIndex: z.number().int().min(1).max(20),
}).strict()

export const projectDatasetVersionSchema = z.object({
  id: idSchema,
  projectId: idSchema,
  datasetId: idSchema,
  version: z.number().int().positive(),
  parentVersionId: idSchema.nullable(),
  sourceFileId: idSchema.nullable(),
  engine: z.enum(['csv', 'excel']),
  storageKind: z.enum(['source-reference', 'snapshot']),
  contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  payload: z.custom<Blob>((value) => typeof Blob !== 'undefined' && value instanceof Blob).nullable(),
  importSettings: projectImportSettingsSchema.nullable(),
  rowCount: z.number().int().nonnegative().nullable(),
  columnCount: z.number().int().nonnegative().nullable(),
  operationLog: z.array(z.object({
    type: z.string().trim().min(1).max(80),
    parametersJson: z.string().max(65536),
    softwareVersion: z.string().trim().min(1).max(64),
    schemaVersion: z.number().int().positive(),
  }).strict()).max(100),
  restoredFromVersionId: idSchema.nullable(),
  createdAt: isoDateSchema,
}).strict().superRefine((value, context) => {
  if (value.storageKind === 'source-reference' && (value.sourceFileId === null || value.payload !== null)) {
    context.addIssue({ code: 'custom', message: 'Source-reference versions require a source file and no snapshot payload.' })
  }
  if (value.storageKind === 'snapshot' && value.payload === null) {
    context.addIssue({ code: 'custom', message: 'Snapshot versions require a payload Blob.' })
  }
})

export const projectRecipeSchema = z.object({
  id: idSchema,
  projectId: idSchema,
  recipe: recipeSchema,
}).strict().superRefine((value, context) => {
  if (value.id !== value.recipe.id) {
    context.addIssue({ code: 'custom', message: 'A project recipe record must use its recipe id as its record id.' })
  }
})

export const projectActivityKindSchema = z.enum([
  'project-created',
  'project-renamed',
  'project-archived',
  'project-restored',
  'project-restored-from-backup',
  'source-imported',
  'dataset-created',
  'dataset-version-created',
  'dataset-removed',
  'dataset-version-restored',
  'operation-applied',
  'analysis-saved',
  'dashboard-updated',
  'report-created',
  'workflow-run',
])

export const projectActivitySchema = z.object({
  id: idSchema,
  projectId: idSchema,
  kind: projectActivityKindSchema,
  summary: z.string().trim().min(1).max(160),
  createdAt: isoDateSchema,
  sequence: z.number().int().nonnegative().default(0),
  datasetId: idSchema.nullable(),
}).strict()

export const projectSourceFileSchema = z.object({
  id: idSchema,
  projectId: idSchema,
  fileName: z.string().trim().min(1).max(255),
  mediaType: z.string().max(128),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: isoDateSchema,
  detectedFormat: z.enum(['csv', 'xlsx']).optional(),
  hashAlgorithm: z.literal('SHA-256').optional(),
  contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
  bytes: z.custom<Blob>((value) => typeof Blob !== 'undefined' && value instanceof Blob),
}).strict().superRefine((value, context) => {
  if ((value.hashAlgorithm === undefined) !== (value.contentHash === undefined)) {
    context.addIssue({ code: 'custom', message: 'Source hash algorithm and digest must be stored together.' })
  }
})

export type Project = z.infer<typeof projectSchema>
export type ProjectDataset = z.infer<typeof projectDatasetSchema>
export type ProjectDatasetVersion = z.infer<typeof projectDatasetVersionSchema>
export type ProjectImportSettings = z.infer<typeof projectImportSettingsSchema>
export type ProjectActivityKind = z.infer<typeof projectActivityKindSchema>
export type ProjectRecipe = z.infer<typeof projectRecipeSchema>
export type ProjectActivity = z.infer<typeof projectActivitySchema>

export interface ProjectSourceFile {
  id: string
  projectId: string
  fileName: string
  mediaType: string
  sizeBytes: number
  createdAt: string
  detectedFormat?: 'csv' | 'xlsx' | undefined
  hashAlgorithm?: 'SHA-256' | undefined
  contentHash?: string | undefined
  bytes: Blob
}

export interface CreateProjectInput {
  name: string
  description?: string
}

export interface ProjectModelOptions {
  id: () => string
  now: () => Date
}

const defaultOptions: ProjectModelOptions = {
  id: () => globalThis.crypto.randomUUID(),
  now: () => new Date(),
}

export function createProjectRecord(
  input: CreateProjectInput,
  options: ProjectModelOptions = defaultOptions,
): Project {
  const parsedName = projectNameSchema.parse(input.name)
  const parsedDescription = projectDescriptionSchema.parse(input.description ?? '')
  const timestamp = options.now().toISOString()
  return projectSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: options.id(),
    name: parsedName,
    description: parsedDescription,
    createdAt: timestamp,
    updatedAt: timestamp,
    archivedAt: null,
    datasetIds: [],
    sourceFileIds: [],
  })
}

export function validateProject(value: unknown): Project | null {
  const result = projectSchema.safeParse(value)
  return result.success ? result.data : null
}
