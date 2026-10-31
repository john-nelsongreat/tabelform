import { z } from 'zod'

import { operationSchema } from './operations.ts'
import type { ColumnRef, Operation } from './operations.ts'

export const recipeDelimiterValues = ['auto', ',', ';', '\t', '|'] as const

const encodingValues = ['utf-8', 'windows-1252', 'iso-8859-1'] as const

export const recipeImportSettingsSchema = z.strictObject({
  delimiter: z.enum(recipeDelimiterValues),
  encoding: z.enum(encodingValues),
  headerRecordIndex: z.number().int().min(1).max(20),
})

export const recipeSourceColumnSchema = z.strictObject({
  name: z.string().min(1),
  occurrence: z.number().int().min(1),
})

export const recipeNameSchema = z.string().trim().min(1).max(80)

export const recipeSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: z
    .string()
    .min(8)
    .max(64)
    .regex(/^[A-Za-z0-9-]+$/),
  name: recipeNameSchema,
  importSettings: recipeImportSettingsSchema,
  operations: z.array(operationSchema).min(1).max(50),
  sourceColumns: z.array(recipeSourceColumnSchema).max(500),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
})

export type Recipe = z.infer<typeof recipeSchema>
export type RecipeImportSettings = z.infer<typeof recipeImportSettingsSchema>
export type RecipeSourceColumn = z.infer<typeof recipeSourceColumnSchema>
export type RecipeDelimiter = (typeof recipeDelimiterValues)[number]

export type RecipeParseErrorCode = 'invalid-recipe' | 'unsupported-schema-version'

export interface RecipeParseError {
  code: RecipeParseErrorCode
  path: string
  message: string
}

export type ParseRecipeResult =
  | { ok: true; recipe: Recipe }
  | { ok: false; errors: RecipeParseError[] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function unsupportedVersionError(input: Record<string, unknown>): RecipeParseError | null {
  if (!('schemaVersion' in input)) return null
  const version = input.schemaVersion
  if (version === 1) return null

  const shown = typeof version === 'string' ? `"${version}"` : String(version)
  return {
    code: 'unsupported-schema-version',
    path: 'schemaVersion',
    message:
      `Schema version ${shown} is not supported. ` +
      'This recipe may have been created by a newer version of CleanSheet; update the app to open it.',
  }
}

export function parseRecipe(input: unknown): ParseRecipeResult {
  if (!isRecord(input)) {
    return {
      ok: false,
      errors: [
        {
          code: 'invalid-recipe',
          path: '',
          message: 'A recipe must be a JSON object.',
        },
      ],
    }
  }

  const unsupported = unsupportedVersionError(input)
  if (unsupported !== null) return { ok: false, errors: [unsupported] }

  const parsed = recipeSchema.safeParse(input)
  if (parsed.success) return { ok: true, recipe: parsed.data }

  const errors = parsed.error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({
        code: 'invalid-recipe' as const,
        path: [...issue.path.map(String), key].join('.'),
        message: `Unknown field "${key}" is not allowed in a recipe.`,
      }))
    }
    return [
      {
        code: 'invalid-recipe' as const,
        path: issue.path.map(String).join('.'),
        message: issue.message,
      },
    ]
  })
  return { ok: false, errors }
}

/** Only version 1 exists; later versions need a real migration here. */
export function migrateRecipe(input: unknown): ParseRecipeResult {
  return parseRecipe(input)
}

export interface CreateRecipeInput {
  name: string
  importSettings: RecipeImportSettings
  operations: readonly Operation[]
  sourceColumns: readonly ColumnRef[]
}

export interface CreateRecipeDependencies {
  now: () => Date
  newId: () => string
}

export function createRecipe(
  input: CreateRecipeInput,
  dependencies: CreateRecipeDependencies,
): Recipe {
  const timestamp = dependencies.now().toISOString()
  return recipeSchema.parse({
    schemaVersion: 1,
    id: dependencies.newId(),
    name: input.name,
    importSettings: input.importSettings,
    operations: input.operations,
    sourceColumns: input.sourceColumns,
    createdAt: timestamp,
    updatedAt: timestamp,
  })
}

export interface RenameRecipeDependencies {
  now: () => Date
}

export function renameRecipe(
  recipe: Recipe,
  name: string,
  dependencies: RenameRecipeDependencies,
): Recipe {
  return recipeSchema.parse({
    ...recipe,
    name,
    updatedAt: dependencies.now().toISOString(),
  })
}
